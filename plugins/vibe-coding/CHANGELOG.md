## [2.0.1] - 2026-11-28

### Changed
- The plugin now lives in the `apisani1` marketplace (`apisani1/claude-marketplace`,
  under `plugins/vibe-coding/`). No behavior changes. If you installed from the old
  `apisani1-vibe-coding` marketplace, remove it and re-add:
  `/plugin marketplace add apisani1/claude-marketplace`, then
  `/plugin install vibe-coding@apisani1`.

## [2.0.0] - 2026-10-20

### Breaking Changes
- Run artifacts moved from `.claude/vibe-reports/<timestamp>/` (plus a `latest` pointer)
  to a visible, git-tracked `vibe/` folder in the target repo. Headless sessions cannot
  write under `.claude/`, so the old layout broke CI and non-interactive runs. There is
  no legacy fallback: re-create any project that used the old layout.
  - Current docs (`spec.md`, `design.md`, `decisions.md`, `plan.md`, `checklist.md`,
    `verification-plan.md`, `build-log.md`) live at stable paths directly under `vibe/`.
  - Each run keeps an immutable `vibe/runs/<UTC-ts>-<mode>[+<mode>]/` record
    (`summary.md`, `state.json`, mode reports, and `prior/` snapshots of replaced docs).
  - `vibe/STATUS.md` (human view) and `vibe/state.json` (machine view) replace the
    `latest` pointer and hold the build state.
  - Reports from `verify`, `review` and `env` stay only in the run folder.
  - The skill never edits `.gitignore`; if `vibe/` is ignored it says so in `STATUS.md`.
- Run-level `state.json` gains `docs_written`; `upstream_artifacts` now lists `vibe/`
  paths.

### Added
- `vibe/STATUS.md` and the project-level `vibe/state.json` schema.
- `new_run_dir.py --snapshot DOC...` copies docs about to be replaced into the run's
  `prior/` folder, and `--mode` is repeatable so a multi-mode session shares one run folder.
- Re-planning rule: finished checkpoints are carried forward ticked and the `build` object
  in `vibe/state.json` is preserved.
- Plugin eval suite (`evals/`, 16 cases) for `define`, `design` and `plan`, run with
  `claude plugin eval` against a no-plugin baseline. Cases that seed files need `--scaffold`.
- `fin` worked example (AI trading workstation) and a Claude PR Assistant workflow.

### Changed
- `define` quality gate: every acceptance criterion must be checkable by a test, command,
  exit code, log line or file comparison with a concrete threshold ("by review" alone no
  longer counts), and every Out-of-scope item needs its own one-line reason.
- Helper scripts must be run as their own Bash call, never chained. A denied command does
  not mean Bash is unavailable, so each script is still tried on its own.
- Preference-profile gating clarified: tool choices apply to bare greenfield only; assets
  may be seeded into any repo on explicit request, add-only.
- Profile-asset collisions are resolved (union files append-merge, structured files
  key-merge, existing values win) instead of being discarded.
- Run artifacts now reflect what actually happened.
- `plugin.json` version bumped to 2.0.0.

### Fixed
- If `new_run_dir.py` cannot run, no timestamp or run folder is invented, and an existing
  `vibe/` doc is never overwritten: the new version is written as `vibe/<doc>.draft.md`
  and the summary names it.

### Documentation
- README, `SKILL.md`, `modes.md`, `schemas.md`, `templates.md`, `ci-recipe.md` and
  `worked-example.md` updated for the `vibe/` layout; duplicated rules cut across docs and
  agents.

## [1.0.0] - 2026-07-28

First tagged release (`v1.0.0`, at `bb45a8f`). The `plugin.json` version itself was
bumped from 0.1.0 to 1.0.0 later, on 2026-08-01 (`e2e1c73`); the changes committed in
between are listed under 2.0.0.

### Added
- User preference profile for bare-greenfield builds (`ea74574`): a user-scoped profile
  at `~/.claude/vibe-coding/profile/` supplies baseline tooling and style when there are
  no repo conventions to detect.
  - `read_profile.py` (standard library) reads frontmatter preferences, prose and
    verbatim assets; it reports `present: false` and exits 0 when no profile exists.
  - `assets/profile-example/`: a ready-to-copy example (uv, black-119, isort, pytest,
    mypy, plus `.vscode/`, `.editorconfig`, `.gitignore`, `.pre-commit-config.yaml`).
  - `define` folds the preferences into the spec's Constraints; build checkpoint 0 and
    `env` seed a bare repo (approval-gated, add-only), synthesizing `pyproject.toml`
    from the preferences.
  - A partial `pyproject.toml` in `assets/` is an authoritative base: only missing
    `[project]`/dependency fields are merged in, and hand-written `[tool.*]` sections
    are kept.
  - Applies to bare greenfield only; a repo-local `.local.md` overrides it, and
    scaffolded or existing repos ignore it. Two evals added.
- Worked example projects, each built through the full spec → design → plan → build →
  verify → review lifecycle with its run artifacts:
  - `mdtoc` and `shorturl`, plus `examples-prompts.md` with the prompts that drove each
    build (`f6057de`, tidied in `67e218c`).
  - `upsafe`, a secure file-upload service: type/size validation, path-traversal
    defense, token downloads and a security-focused test suite (`86dbe73`).
  - `rebackoff`, a dependency-free retry/backoff library with sync and async APIs over
    one validated `RetryPolicy` and injectable sleep/clock/RNG seams (`e9bccaf`).
- Repository `CLAUDE.md` with contributor guidance (`5e078be`).

### Changed
- `env` mode now covers dev-environment setup: it audits and seeds project tooling,
  editor and VCS assets from the preference profile, not just agent context files
  (`CLAUDE.md`/`AGENTS.md`) (`570f97e`).
- `/vibe` points to the mode runbook named by the skill instead of hardcoding
  `references/modes.md` (`570f97e`).

### Documentation
- Design guidance for libraries: the interface is the public API, so sketch the smallest
  caller usage example and treat already-exported names as a back-compat constraint
  (`design-principles.md` and the spec template's user stories) (`bb45a8f`).
- README gains a `/vibe env` example, an Acknowledgments section and a regenerated
  workflow diagram that includes `vibe-overseer`; the stale `HANDOFF.md` is removed
  (`5e078be`).

## [0.1.0] - 2026-07-12

Initial version (`a007aa5`), packaged as an installable plugin the same day (`a6edc0e`).

### Added
- The `vibe-coding` skill: a lifecycle orchestrator with eight modes (`ask`, `env`,
  `define`, `design`, `plan`, `build`, `verify`, `review`). It merges the ArjanCodes
  7-step design guide (what each mode thinks about), Karpathy's agentic-engineering loop
  (how each mode behaves) and Karpathy's LLM guidelines (rules during build).
  - Greenfield detection that tells bare, scaffolded and existing codebases apart.
  - Explicit approval gates before `build` or `env` change the repo, and checkpointed
    builds.
  - Run artifacts in timestamped `.claude/vibe-reports/<ts>/` folders with a `latest`
    pointer (`new_run_dir.py`), plus `findings.json` and `state.json` schemas.
  - References: `modes.md`, `design-principles.md`, `templates.md`, `schemas.md`,
    `python-stack.md` (config-based tool detection), `worked-example.md` and
    `ci-recipe.md` (headless `verify`/`review` with `--ci` and `--json`).
  - Eight trigger and behavior evals.
- Five read-only specialist sub-agents: `vibe-architect`, `vibe-test-designer`,
  `vibe-code-reviewer`, `vibe-security-auditor` and `vibe-overseer`. The overseer takes
  the approver's role at checkpoints during an opt-in `--auto` (autopilot) build.
- The `/vibe <mode> [target] [--ci] [--json] [--auto]` command.
- Plugin packaging (`a6edc0e`): `.claude-plugin/plugin.json` and a marketplace entry.
  `probe_subagents.py` detects a plugin install and reports a per-scope `invoke_name`
  (bare for user or project installs, `vibe-coding:<agent>` under the plugin), so
  sub-agents are dispatched correctly under both manual and plugin installs.
- MIT license.
