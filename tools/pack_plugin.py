#!/usr/bin/env python3
"""Package SDK 1 sources, styles and a reproducible online/offline market with the Python standard library."""
from __future__ import annotations

import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import tempfile
import zipfile

if __package__:
    from . import yt_dlp_asset
else:
    import yt_dlp_asset

ROOT = Path(__file__).resolve().parents[1]
LIMITS = {"manifest.json": 16384, "main.js": 1536 * 1024, "LICENSE.txt": 65536, "icon.png": 196608}
MAX_SOURCE = 6 << 20
MAX_STYLE = 6 << 20
MAX_CATALOG = 512 << 10
MAX_MARKET = 32 << 20
MAX_ENTRIES = 100
ID = re.compile(r"[a-z0-9][a-z0-9_-]{1,62}")
DEVICE = re.compile(r"con|prn|aux|nul|com[0-9]|lpt[0-9]")
UNSAFE = re.compile(r"[\x00-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2066-\u2069]")


def reject_constant(raw: str):
    raise ValueError(f"Invalid JSON value: {raw}")


def unique_fields(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def read_json(data: bytes) -> dict:
    """Reject ambiguous metadata before deriving filenames or publishing identifiers."""
    value = json.loads(data.decode("utf-8"), object_pairs_hook=unique_fields, parse_constant=reject_constant)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object")
    return value


def checked_text(value, field: str, maximum: int) -> str:
    # Match Kotlin String.length, including supplementary Unicode characters.
    if (not isinstance(value, str) or not value.strip() or UNSAFE.search(value)
            or len(value.encode("utf-16-le")) > maximum * 2):
        raise ValueError(f"Invalid {field}, expected 1..{maximum} printable characters")
    return value


def identity(info: dict) -> str:
    """Validate the identity before using it in any path. Return the exact package id."""
    if not isinstance(info, dict):
        raise ValueError("Missing package metadata")
    name = info.get("id")
    if not isinstance(name, str) or not ID.fullmatch(name) or DEVICE.fullmatch(name):
        raise ValueError(f"Invalid package id: {name!r}")
    version = info.get("version")
    if (type(info.get("sdk")) is not int or info["sdk"] != 1
            or type(version) is not int or not 1 <= version <= 2_147_483_647):
        raise ValueError(f"Unsupported SDK or version for {name}")
    checked_text(info.get("name"), f"{name}.name", 36)
    checked_text(info.get("author"), f"{name}.author", 60)
    return name


def read_input(path: Path, limit: int, *, binary: bool = False) -> bytes:
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
        raise ValueError(f"Invalid file or size: {path}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if not 0 < len(data) <= limit:
        raise ValueError(f"Invalid file or size: {path}")
    if not binary:
        data.decode("utf-8")
        data = data.replace(b"\r\n", b"\n")
    return data


def archive(files: dict[str, bytes], limit: int) -> bytes:
    """Make a flat STORED ZIP without timestamps from the filesystem, data descriptors or ZIP64."""
    size = 22 + sum(76 + 2 * len(name.encode("ascii")) + len(data) for name, data in files.items())
    if size > limit:
        raise ValueError(f"Archive exceeds {limit} bytes")
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_STORED, allowZip64=False) as output:
        for name, data in files.items():
            if not re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9]+", name):
                raise ValueError(f"Unsafe archive entry: {name!r}")
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.create_system = 0
            info.external_attr = 0x20
            info.compress_type = zipfile.ZIP_STORED
            info.extra = b""
            info.comment = b""
            output.writestr(info, data)
    packed = buffer.getvalue()
    if len(packed) != size:
        raise ValueError("Unexpected archive metadata or size")
    return packed


def source_package(source: Path) -> tuple[dict, bytes]:
    """Pack only supported files and read the identity from the exact manifest in the archive."""
    if source.is_symlink() or not source.is_dir():
        raise ValueError(f"Invalid source directory: {source}")
    files = {}
    for name, limit in LIMITS.items():
        item = source / name
        if not item.exists() and name not in ("manifest.json", "main.js"):
            continue
        files[name] = read_input(item, limit, binary=name == "icon.png")
    if (source / "upstream.mjs").exists():
        if "LICENSE.txt" not in files:
            raise ValueError("Missing dependency notices, run npm run vendor")
        vendor = read_input(source / "vendor.js", LIMITS["main.js"], binary=False)
        files["main.js"] = vendor + files["main.js"]
        if len(files["main.js"]) > LIMITS["main.js"]:
            raise ValueError("Combined plugin entry exceeds SDK limit")
    info = read_json(files["manifest.json"])
    key = identity(info)
    # Keep the release linked to the corresponding source and third-party notices.
    notice = (f"SPDX-License-Identifier: GPL-3.0-only (original plugin code)\n"
              f"Source: https://github.com/SuiChangPlugin/source-netease/tree/v{info['version']}\n"
              "License: https://www.gnu.org/licenses/gpl-3.0.txt\n\n").encode()
    files["LICENSE.txt"] = notice + files.get("LICENSE.txt", b"")
    if len(files["LICENSE.txt"]) > LIMITS["LICENSE.txt"]:
        raise ValueError("Plugin license notices exceed SDK limit")
    engine = source / yt_dlp_asset.NAME
    if "extractorSession" in info:
        if (key != "youtube" or info["version"] < 3 or info["extractorSession"] != "youtube-web"
                or info.get("extractor") != "yt-dlp" or info.get("oauth") != "google-youtube-readonly"):
            raise ValueError("Only the pinned YouTube v3+ engine supports the dedicated web session")
        if any(info.get(name) for name in ("loginUrl", "loginPage", "loginDomains", "sessionDomains",
                                           "sessionKeys", "sessionExtras", "accountKeys", "hashKeys", "csrfKey")):
            raise ValueError("The YouTube plugin cannot handle web credentials")
    if "extractor" in info:
        if key != "youtube" or info["extractor"] != "yt-dlp" or info["version"] < 2:
            raise ValueError("Only the YouTube v2+ plugin may include the pinned yt-dlp engine")
        if "LICENSE.txt" not in files:
            raise ValueError("YouTube requires dependency notices")
        payload = read_input(engine, yt_dlp_asset.LIMIT, binary=True)
        yt_dlp_asset.verify(payload)
        notice = read_input(source / yt_dlp_asset.NOTICE, LIMITS["LICENSE.txt"])
        yt_dlp_asset.verify_notice(notice)
        files["LICENSE.txt"] = files["LICENSE.txt"].rstrip() + b"\n\n" + notice
        if len(files["LICENSE.txt"]) > LIMITS["LICENSE.txt"]:
            raise ValueError("Combined dependency notices exceed SDK limit")
        files[yt_dlp_asset.NAME] = payload
    elif engine.exists() or engine.is_symlink():
        raise ValueError("An engine asset must be declared by its plugin")
    return info, archive(files, MAX_SOURCE)


def write_file(output: Path, filename: str, data: bytes) -> Path:
    """Replace a generated artifact only after a complete write in the target directory."""
    output.mkdir(parents=True, exist_ok=True)
    path = output / filename
    temporary = tempfile.NamedTemporaryFile(dir=output, prefix=".market-", delete=False)
    try:
        with temporary:
            temporary.write(data)
        # Static HTTPS servers often run as a different account on Unix.
        Path(temporary.name).chmod(0o644)
        Path(temporary.name).replace(path)
    finally:
        Path(temporary.name).unlink(missing_ok=True)
    print(hashlib.sha256(data).hexdigest(), path.name, len(data), "bytes")
    return path


def pack(source: Path, output: Path) -> Path:
    """Build one source package only, retaining the original single-package interface."""
    info, data = source_package(source)
    return write_file(output, info["id"] + ".lvplugin", data)


def entry_for(info: dict, kind: str, data: bytes, presentation: dict) -> dict:
    """Merge display-only fields. The package owns its identity, version and content hash."""
    key = identity(info)
    if not isinstance(presentation, dict) or presentation.keys() - {"mark", "color", "tags", "changes", "description"}:
        raise ValueError(f"Invalid display fields for {key}")
    source = kind == "source"
    fallback = re.sub("[^A-Za-z]", "", key)[:3].upper() or "MV"
    mark = presentation.get("mark", fallback)
    color = presentation.get("color", "FF9D72" if source else info.get("accent", "80FFDF"))
    if not isinstance(mark, str) or not re.fullmatch(r"[A-Za-z\u4e00-\u9fff]{1,3}", mark):
        raise ValueError(f"Invalid mark for {key}")
    if not isinstance(color, str) or not re.fullmatch(r"[A-Fa-f0-9]{6}", color):
        raise ValueError(f"Invalid RGB color for {key}")
    tags = presentation.get("tags", ["音源" if source else "样式"])
    if not isinstance(tags, list) or len(tags) > 5:
        raise ValueError(f"Invalid tags for {key}")
    for tag in tags:
        checked_text(tag, f"{key}.tag", 12)
    if len(set(tags)) != len(tags):
        raise ValueError(f"Repeated tag for {key}")
    description = (info.get("description") or presentation.get("description")
                   or f"{info['name']} · 随唱{'音源' if source else '视频样式'}")
    changes = presentation.get("changes", f"发布第 {info['version']} 版。")
    return {
        "id": key, "name": info["name"], "author": info["author"], "version": info["version"],
        "kind": kind, "description": checked_text(description, f"{key}.description", 300),
        "file": key + (".lvplugin" if source else ".lvstyle"),
        "sha256": hashlib.sha256(data).hexdigest(), "size": len(data),
        "mark": mark, "color": color.upper(), "tags": tags,
        "changes": checked_text(changes, f"{key}.changes", 160),
    }


def release(root: Path, output: Path) -> None:
    """Build a full release in memory. Only the current source tree contributes files to the market."""
    settings = read_json(read_input(root / "tools" / "market.json", MAX_CATALOG))
    if set(settings) != {"name", "description", "packages"} or not isinstance(settings["packages"], dict):
        raise ValueError("Expected name, description and packages in tools/market.json")
    sources = sorted((root / "sources").glob("*/manifest.json"))
    styles = sorted((root / "styles").glob("*.lvstyle"))
    if not 1 <= len(sources) + len(styles) <= MAX_ENTRIES:
        raise ValueError(f"A market must contain 1..{MAX_ENTRIES} entries")
    entries = {}
    files = {}
    total = 0

    def add(info: dict, kind: str, data: bytes) -> None:
        nonlocal total
        key = identity(info)
        if key in entries:
            raise ValueError(f"Duplicate package id: {key}")
        total += len(data)
        if total > MAX_MARKET:
            raise ValueError("The market exceeds 32 MiB")
        entry = entry_for(info, kind, data, settings["packages"].get(key, {}))
        entries[key] = entry
        files[entry["file"]] = data

    for path in sources:
        info, data = source_package(path.parent)
        add(info, "source", data)
    for path in styles:
        data = read_input(path, MAX_STYLE)
        add(read_json(data).get("style"), "style", data)
    ordered = sorted(entries.values(), key=lambda entry: (entry["kind"], entry["id"]))
    catalog = {
        "sdk": 1,
        "name": checked_text(settings["name"], "market.name", 60),
        "description": checked_text(settings["description"], "market.description", 300),
        "entries": ordered,
    }
    payload = (json.dumps(catalog, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
    if len(payload) > MAX_CATALOG:
        raise ValueError("catalog.json exceeds 512 KiB")
    packages = {entry["file"]: files[entry["file"]] for entry in ordered}
    offline = archive({"catalog.json": payload, **packages}, MAX_MARKET)
    for filename, data in packages.items():
        write_file(output, filename, data)
    write_file(output, "suichang.lvmarket", offline)
    write_file(output, "catalog.json", payload)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?", help="单个音源目录，省略时生成完整市场")
    parser.add_argument("output", type=Path, default=Path("dist"), nargs="?", help="输出目录，默认 dist")
    args = parser.parse_args()
    try:
        if args.source:
            pack(args.source, args.output)
        else:
            release(ROOT, args.output)
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
