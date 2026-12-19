"""Fetch only the audited files of the pinned npm releases. No upstream installers run."""
import base64
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import tarfile
from urllib.parse import urlsplit
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".upstream"
MAX_ARCHIVE = 16 * 1024 * 1024


def integrity(raw: bytes) -> str:
    return "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode("ascii")


def prepare(name: str, spec: dict) -> None:
    """Verify the tarball digest before reading any JS. Never expand arbitrary archive paths."""
    url = urlsplit(spec["url"])
    if url.scheme != "https" or url.netloc != "registry.npmjs.org" or name not in {"netease", "qq", "bili", "youtube"}:
        raise ValueError("Expected a pinned public npm artifact")
    directory = CACHE / name
    directory.mkdir(parents=True, exist_ok=True)
    archive = directory / "package.tgz"
    raw = archive.read_bytes() if archive.is_file() else b""
    if integrity(raw) != spec["integrity"]:
        with urlopen(url.geturl(), timeout=45) as response:
            raw = response.read(MAX_ARCHIVE + 1)
        if len(raw) > MAX_ARCHIVE or integrity(raw) != spec["integrity"]:
            raise ValueError("Unverified npm archive for " + name)
        archive.write_bytes(raw)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as package:
        for item in spec["files"]:
            relative = PurePosixPath(item)
            target = directory / relative
            if (relative.is_absolute() or ".." in relative.parts or "\\" in item
                    or not target.resolve().is_relative_to(directory.resolve())):
                raise ValueError("Invalid upstream file")
            entry = package.getmember("package/" + item)
            if not entry.isfile() or not 0 < entry.size <= 1024 * 1024:
                raise ValueError("Unexpected npm file size or type")
            target.parent.mkdir(parents=True, exist_ok=True)
            with package.extractfile(entry) as stream:
                target.write_bytes(stream.read())
    print(name, url.path.split("/")[-1], len(spec["files"]), "files verified")


if __name__ == "__main__":
    manifest = json.loads((ROOT / "tools/upstream.lock.json").read_text(encoding="utf-8"))
    for source, dependency in manifest.items():
        prepare(source, dependency)
