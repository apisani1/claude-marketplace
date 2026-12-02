# Changelog

## 0.1.10 — 2026-12-01

### Changed
- `/impact-check auto irreversible` now also holds `git checkout .`/`git restore .` and
  overwrites (`>` redirects, `cp` and `mv` onto existing files) in auto mode. Like `rm`
  and `git reset --hard`, they destroy data with no undo; before, the setting let them
  through to the classifier.

## 0.1.9 — 2026-12-01

### Fixed
- Sandboxed Bash could still read `.env` files in your projects. `settings.json` reads
  a relative path from its own folder, so the `**/.env`, `**/.env.*` and `**/.env.example`
  style entries 0.1.8 wrote only covered files under `~/.claude`. On macOS they are now
  written as `/**/.env` and so on, and `/impact-check secrets sandbox apply` replaces the
  old entries. On Linux, where the sandbox expands a glob by walking every folder under
  it, the `.env` patterns are left out of the sandbox and the command says so.

## 0.1.8 — 2026-12-01

### Fixed
- Sandboxed Bash could still read the secret paths (`ls ~/.ssh` ran). The
  `settings.read` hook that was meant to add them to the sandbox had no effect: Claude
  Code builds the sandbox from each settings file on its own, which the hook doesn't
  reach. The hook is removed.

### Added
- `/impact-check secrets sandbox` shows which secret paths your user `settings.json`
  is missing from `sandbox.filesystem.denyRead` (and exemptions from `allowRead`);
  `/impact-check secrets sandbox apply` adds them, leaving the rest of the file as it
  was, and writes nothing if the file changed while it was being read.
- `/impact-check` says whether your `settings.json` covers every secret path for
  sandboxed Bash.

## 0.1.7 — 2026-12-01

### Fixed
- The pane's `Paths:` line (and the summary of an unmeasured `sed -i`) quotes a path
  with a space or shell character in it: `'tests/Frank Edwards.doc'` no longer reads
  as two paths.

## 0.1.6 — 2026-12-01

### Security
- Paths are read the way the shell reads them: a backslash-escaped space
  (`Resume\ AP.doc`) and quotes inside a word (`tests/"Resume AP".doc`) no longer
  split one path into two that don't exist. Before, the dry run missed that file, so
  the pane listed fewer files than `rm`, `chmod`, `cp`/`mv` or a `>` redirect would
  touch — or opened no pane at all — while Proceed still counted as the approval.

## 0.1.5 — 2026-11-29

### Security
- Brace expansion is detected with quoted parts inside (`{a,"b"}` expands too), and
  every `~` form the dry run doesn't expand (`~+`, `~-`, `~1`, `~user`) keeps the
  normal prompt, not only `~user`.

## 0.1.4 — 2026-11-29

### Security
- Proceed no longer stands in for the permission prompt when the command uses a
  `$` expansion (outside single quotes), a `{a,b}` or `{1..3}` brace expansion, or a
  `~user` path. The dry run measures those literally, so `rm -rf build $TARGET` could
  delete more than the pane showed on one click. The normal prompt now follows.

## 0.1.3 — 2026-11-29

### Security
- Filter overrides go through `GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` instead of
  `-c`, and the config is read with `-z`: a filter named `x=y` (which `-c` splits on)
  or with spaces is defused too. Reproduced with a real repository.
- `git status` and `git diff` run with `--ignore-submodules=all`, so a submodule's
  own config isn't reached.
- The Grep secret-file lookup no longer skips `node_modules`, and refuses the
  caller's filter when `find` fails or finds more than 500 secret-named files.

## 0.1.2 — 2026-11-29

### Security
- Git measuring replaces every filter driver the repository defines with `cat`, and
  runs without global config or system attributes (`GIT_CONFIG_GLOBAL=/dev/null`,
  `GIT_ATTR_NOSYSTEM=1`, `core.attributesFile=/dev/null`, `log.showSignature=false`).
  0.1.1 still let a `.gitattributes` clean filter run during `git diff`.
- Grep: the search folder is also checked after resolving symlinks; wildcard secret
  patterns are placed by their fixed folder; a caller's file filter must be a plain
  name glob that matches none of the secret files found under the folder (0.1.1 tried
  a few sample names, which `*.staging` slipped past, and skipped `!` filters).
- Proceed stands in for the permission prompt only when the command has nothing the
  splitter could misread: substitutions, `<( )`, here-documents, a background `&`,
  `|&`, separators inside quotes or after a backslash. A `cd` is skipped only with a
  plain path.

## 0.1.1 — 2026-11-29

### Security
- `sed -i` dry runs use an allowlist parser: only `s///` with safe flags, `y///`, `d`
  and `p` run before approval. The previous blocklist missed writes like
  `s/a/b/w/abs/path` on BSD sed.
- Migration status tools (`manage.py`, `bin/rails`, `prisma`) only run when the
  rules already allow the migrate command; otherwise "not measured".
- Every git call runs with `core.fsmonitor`, `core.hooksPath`, `core.pager` and
  `diff.external` defused, `--no-optional-locks`, `GIT_CONFIG_NOSYSTEM=1`, and
  `--no-ext-diff --no-textconv` for `git diff`.
- Force-push measurement refuses refs that could read as options and puts
  `--end-of-options` before revisions.
- The pane shows the whole command, wrapped. Proceed only replaces the permission
  prompt when every part the pane doesn't show is allowed on its own and no shown
  part has a command substitution.
- Grep is refused above secret folders or with a filter that selects secret names,
  and otherwise excludes them.

### Changed
- A bare `migrate` counts only as the subcommand (`make migrate`, `npm run migrate`).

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
