# Changelog

## 0.1.0 — 2026-11-29

First release. Derived from Anthropic's Blast Radius 0.1.0 playground mod.

### Added
- Several risks per command line, shown together in one pane.
- New measured kinds: overwrites by `>`/`2>`/`&>`/`>|`, `mv` and `cp`; `sed -i` as a
  dry-run diff; `chmod` with current and new modes.
- No pane when the dry run shows nothing would change.
- The pane's Proceed is the permission approval (a `tool.check` hook), so ask-listed
  commands need one approval; denied commands get no pane.
- Auto-mode setting (`always` / `irreversible` / `defer`) via `/impact-check auto`.
- Secret-file block for Read, Grep and Glob, plus sandbox `denyRead`/`allowRead`
  entries added through a `settings.read` hook; `/impact-check secrets add|remove|off|on`.
- Here-document bodies are no longer read as commands.

### Security
- The `sed -i` dry run, which runs before approval, uses GNU sed's `--sandbox` where
  available and always runs from an empty temp folder, on top of refusing `w`/`W`/`e`.
- The secret-file check follows symlinks: the written path and the real path must
  both be clear.
