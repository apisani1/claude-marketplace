# CLAUDE.md — impact-check

A Claude Code mod: one hooks module, `hooks/impact-check.mjs` (plain JS, no imports).

- The engine reads `on(...)` and `$.noun.method(...)` from source: keep them spelled
  literally, and keep helpers that take `$` as top-level functions.
- Pure logic is exported for tests. After any change run:
  - `node --test plugins/impact-check/tests/*.node-test.mjs`
  - `claude plugin test plugins/impact-check`
  - `claude plugin validate plugins/impact-check`
- Dry-run scripts get paths as bash arguments, never as source. Relative paths get
  `./` in front (find actions, BSD sed has no `--`). Keep it that way.
- Guards (`tool.call` hooks that can refuse) have a `.catch` that refuses; the
  `tool.check` approval hook's `.catch` passes through (worst case: a second prompt).
- Apache-2.0, derived from Blast Radius: keep both copyright lines and the NOTICE.
- Bump `version` in `.claude-plugin/plugin.json` and add a CHANGELOG entry for any
  user-visible change.
