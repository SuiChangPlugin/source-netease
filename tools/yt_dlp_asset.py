#!/usr/bin/env python3
"""Acquire the exact yt-dlp zipimport release for the YouTube plugin. Never execute it."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import tempfile
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

DIRECTORY = Path(__file__).resolve().parents[1] / "sources" / "youtube"
NAME = "yt-dlp.pyz"
NOTICE = "yt-dlp-LICENSE.txt"
VERSION = "2026.12.12"
URL = f"https://github.com/yt-dlp/yt-dlp/releases/download/{VERSION}/yt-dlp"
LIMIT = 4 << 20
SIZE = 3080686
SHA256 = "64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf"
NOTICE_SHA256 = "9c99edd99250c4f85ebfac14c6186fb27ea752e865e0afc380d9a6297a91c63a"
HOSTS = {"github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}


def verify(raw: bytes) -> None:
    """Reject any bytes that the companion host would not recognize as the approved release."""
    if len(raw) != SIZE or len(raw) > LIMIT or hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError(f"Expected official yt-dlp {VERSION} zipimport asset ({SIZE} bytes, SHA-256 {SHA256})")


def verify_notice(raw: bytes) -> None:
    """Compare the notices after the same text normalization used by pack_plugin."""
    if hashlib.sha256(raw.replace(b"\r\n", b"\n")).hexdigest() != NOTICE_SHA256:
        raise ValueError("Missing or modified yt-dlp, yt-dlp-ejs, Meriyah or Astring notices")


class GitHubRedirect(HTTPRedirectHandler):
    """Only allow HTTPS redirects within GitHub's public release asset hosts."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if target.scheme != "https" or target.netloc not in HOSTS:
            raise ValueError("Refusing a non-GitHub release redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def acquire(local: Path | None) -> bytes:
    """Read a bounded offline copy or download the pinned upstream artifact and verify its digest."""
    if local is not None:
        if local.is_symlink() or not local.is_file():
            raise ValueError("Expected a regular yt-dlp zipimport release file")
        with local.open("rb") as stream:
            raw = stream.read(LIMIT + 1)
    else:
        with build_opener(GitHubRedirect()).open(URL, timeout=45) as response:
            raw = response.read(LIMIT + 1)
    verify(raw)
    return raw


def install(local: Path | None, download: bool) -> None:
    """Verify an existing copy or replace it atomically with an independently verified copy."""
    target = DIRECTORY / NAME
    notice = DIRECTORY / NOTICE
    if DIRECTORY.is_symlink() or target.is_symlink() or notice.is_symlink() or notice.stat().st_size > 65536:
        raise ValueError("Invalid YouTube source path or license file")
    verify_notice(notice.read_bytes())
    if local is None and not download and target.exists():
        acquire(target)
    else:
        raw = acquire(local)
        tmp = tempfile.NamedTemporaryFile(dir=DIRECTORY, prefix=".yt-release-", delete=False)
        try:
            with tmp:
                tmp.write(raw)
            temporary = Path(tmp.name)
            temporary.chmod(0o644)
            temporary.replace(target)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    print(f"{NAME} {VERSION} {SIZE} bytes SHA-256 {SHA256}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--from-file", type=Path, metavar="PATH", help="Copy an already-downloaded official release")
    group.add_argument("--download", action="store_true", help="Fetch the pinned GitHub release even if present")
    options = parser.parse_args()
    try:
        install(options.from_file, options.download)
    except (OSError, ValueError) as error:
        parser.error(str(error))
