"""Build the installable package and its matching catalog in dist/ without network access."""
import json
from pathlib import Path

from pack_plugin import entry_for, source_package

ROOT = Path(__file__).resolve().parents[1]
info, payload = source_package(ROOT / "sources" / "netease")
entry = entry_for(info, "source", payload, {})
if info["id"] != "netease" or type(info["version"]) is not int or not 1 <= info["version"] <= 2147483647:
    raise ValueError("Invalid plugin id or version")
if not 1 <= len(info["name"].strip()) <= 36 or not 1 <= len(info["author"].strip()) <= 60:
    raise ValueError("Invalid name or author")

catalog = {"sdk": 1, "name": info["name"], "description": entry["description"], "entries": [entry]}
out = ROOT / "dist"
out.mkdir(exist_ok=True)
(out / entry["file"]).write_bytes(payload)
(out / "catalog.json").write_bytes((json.dumps(catalog, ensure_ascii=False, indent=2) + "\n").encode())
