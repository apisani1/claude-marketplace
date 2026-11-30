#!/usr/bin/env python3
"""Check the marketplace manifest and every plugin manifest.

- .claude-plugin/marketplace.json and each plugins/*/.claude-plugin/plugin.json parse as JSON.
- Every marketplace entry has a name and a source, and its source folder holds a plugin.json
  whose name matches the entry.
- Every plugin folder is listed in the marketplace, and every version is x.y.z.

Run from the repository root: python3 .github/scripts/check_manifests.py
"""
import json
import re
import sys
from pathlib import Path

SEMVER = re.compile(r"^\d+\.\d+\.\d+$")


_loaded = {}


def load(path, errors):
    """Parse a JSON file once; a broken one is reported once, however often it's read."""
    key = path.resolve()
    if key not in _loaded:
        try:
            _loaded[key] = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            errors.append(f"{path}: not valid JSON ({exc})")
            _loaded[key] = None
    return _loaded[key]


def main():
    errors = []
    marketplace = load(Path(".claude-plugin/marketplace.json"), errors)
    listed = set()
    if marketplace is not None:
        for entry in marketplace.get("plugins", []):
            name, source = entry.get("name"), entry.get("source")
            if not name or not source:
                errors.append(f"marketplace.json: an entry lacks a name or source: {entry}")
                continue
            if not isinstance(source, str):
                continue  # a remote source (github, url): nothing local to check
            folder = Path(source).resolve()
            listed.add(folder)
            manifest = folder / ".claude-plugin" / "plugin.json"
            if not manifest.is_file():
                errors.append(f"marketplace.json: {name}: {source} has no .claude-plugin/plugin.json")
                continue
            plugin = load(manifest, errors)
            if plugin is not None and plugin.get("name") != name:
                errors.append(f"{manifest}: name {plugin.get('name')!r} doesn't match the marketplace entry {name!r}")

    for manifest in sorted(Path("plugins").glob("*/.claude-plugin/plugin.json")):
        plugin = load(manifest, errors)
        if plugin is None:
            continue
        version = plugin.get("version")
        if version is None or not SEMVER.match(str(version)):
            errors.append(f"{manifest}: version {version!r} isn't x.y.z")
        if manifest.parent.parent.resolve() not in listed:
            errors.append(f"{manifest}: this plugin isn't listed in .claude-plugin/marketplace.json")

    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1
    print(f"Manifests OK: {len(listed)} plugins.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
