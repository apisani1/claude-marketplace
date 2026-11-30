#!/usr/bin/env python3
"""List the plugin versions that need a GitHub Release, and print release notes.

  python3 .github/scripts/release_notes.py pending
      One line per plugin whose current version has no tag yet: "<name> <version> <tag>".
      The tag is <name>-v<version>, e.g. impact-check-v0.1.5.

  python3 .github/scripts/release_notes.py notes <plugin> <version>
      That version's section of plugins/<plugin>/CHANGELOG.md, without its heading.
      Falls back to a one-line note when there is no CHANGELOG or no section.
"""
import json
import re
import subprocess
import sys
from pathlib import Path


def tag_exists(tag):
    run = subprocess.run(["git", "rev-parse", "-q", "--verify", f"refs/tags/{tag}"], capture_output=True)
    return run.returncode == 0


def pending():
    for manifest in sorted(Path("plugins").glob("*/.claude-plugin/plugin.json")):
        data = json.loads(manifest.read_text(encoding="utf-8"))
        name, version = data["name"], data["version"]
        tag = f"{name}-v{version}"
        if not tag_exists(tag):
            print(name, version, tag)


def notes(plugin, version):
    path = Path("plugins") / plugin / "CHANGELOG.md"
    fallback = f"{plugin} {version}. See the commit history for details."
    if not path.is_file():
        print(fallback)
        return
    lines = path.read_text(encoding="utf-8").splitlines()
    heading = re.compile(rf"^##\s+\[?{re.escape(version)}\]?(\s|$)")
    start = next((i for i, line in enumerate(lines) if heading.match(line)), None)
    if start is None:
        print(fallback)
        return
    end = next((i for i in range(start + 1, len(lines)) if re.match(r"^##\s", lines[i])), len(lines))
    body = "\n".join(lines[start + 1:end]).strip()
    print(body or fallback)


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "pending":
        pending()
    elif len(sys.argv) == 4 and sys.argv[1] == "notes":
        notes(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)
        sys.exit(2)
