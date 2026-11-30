#!/usr/bin/env python3
"""Require a version bump and a CHANGELOG entry for every plugin a change touches.

For each plugin with files changed between BASE and HEAD (other than the exempt ones
below), its plugin.json version must be higher at HEAD than at BASE, and when the
plugin has a CHANGELOG.md, that file must have a heading for the new version
(`## [1.2.3] - date` or `## 1.2.3 — date`). A plugin new at HEAD needs no bump.

Run from the repository root: python3 .github/scripts/check_versions.py BASE HEAD
"""
import json
import re
import subprocess
import sys

# Paths inside a plugin that don't change what users get, so they need no bump.
EXEMPT = (
    re.compile(r"^CHANGELOG\.md$"),
    re.compile(r"^CLAUDE\.md$"),
    re.compile(r"^tests/"),
    re.compile(r"^evals/"),
)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def file_at(rev, path):
    run = subprocess.run(["git", "show", f"{rev}:{path}"], capture_output=True, text=True)
    return run.stdout if run.returncode == 0 else None


def version_at(rev, plugin):
    text = file_at(rev, f"plugins/{plugin}/.claude-plugin/plugin.json")
    if text is None:
        return None
    try:
        return json.loads(text).get("version")
    except ValueError:
        return None


def as_tuple(version):
    try:
        return tuple(int(part) for part in str(version).split("."))
    except ValueError:
        return None


def has_changelog_entry(text, version):
    heading = re.compile(rf"^##\s+\[?{re.escape(version)}\]?(\s|$)", re.MULTILINE)
    return bool(heading.search(text))


def main(base, head):
    changed = [line for line in git("diff", "--name-only", f"{base}..{head}").splitlines() if line]
    touched = {}
    for path in changed:
        m = re.match(r"^plugins/([^/]+)/(.+)$", path)
        if m and not any(rx.search(m.group(2)) for rx in EXEMPT):
            touched.setdefault(m.group(1), []).append(m.group(2))

    errors = []
    for plugin, files in sorted(touched.items()):
        new = version_at(head, plugin)
        if new is None:
            continue  # the plugin was removed, or its manifest is broken (check_manifests reports that)
        old = version_at(base, plugin)
        if old is None:
            print(f"{plugin}: new plugin at {new}")
            continue
        sample = ", ".join(files[:3]) + (f" and {len(files) - 3} more" if len(files) > 3 else "")
        if as_tuple(new) is None or as_tuple(old) is None or as_tuple(new) <= as_tuple(old):
            errors.append(f"{plugin}: {sample} changed, but the version went from {old} to {new}; it must go up. Bump .claude-plugin/plugin.json.")
            continue
        changelog = file_at(head, f"plugins/{plugin}/CHANGELOG.md")
        if changelog is not None and not has_changelog_entry(changelog, new):
            errors.append(f"{plugin}: version {new} has no entry in CHANGELOG.md (a '## [{new}] - date' heading).")
            continue
        print(f"{plugin}: {old} -> {new}")

    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1
    if not touched:
        print("No plugin changes that need a version bump.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
