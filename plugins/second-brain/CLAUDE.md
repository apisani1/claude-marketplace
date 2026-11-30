# CLAUDE.md — second-brain plugin

Plugin-specific guidance for `plugins/second-brain/` in the `claude-marketplace` repo. Repo-wide rules (commit conventions, no pre-commit) are in the root `CLAUDE.md`. Paths below are relative to `plugins/second-brain/`.

The owner uses these skills directly: each `~/.claude/skills/second-brain*` is a symlink into `skills/` here. Edit the skills **here**, never through `~/.claude/skills`.

## The skill cluster (read all seven before editing any one)

The seven skills **interoperate** — changing one almost always has implications for the others. Read all seven `SKILL.md` files before substantive edits.

- `skills/second-brain/` — onboarding wizard. Scaffolds a new vault (`onboarding.sh [--memory]`), writes per-agent config files (Claude Code / Codex / Cursor / Gemini) and `.second-brain.yml`, and copies `scripts/check-tools.sh` into the vault.
- `skills/second-brain-ingest/` — turns files in `raw/` and `artifacts/` into pages in `wiki/sources|entities|concepts/`, and updates `memory/` in the same pass. Routes by file format through pandoc → marker → summarize (OCR).
- `skills/second-brain-query/` — answers from `memory/` (current state) and `wiki/`, optionally via `qmd` semantic search if RAG is activated.
- `skills/second-brain-update/` — records user-reported changes (no source document) in wiki and memory together; `validate` sets memory `validated:` timestamps.
- `skills/second-brain-artifact/` — writes point-in-time documents (briefings, outcome records, plans) to `artifacts/`; they can be ingested later.
- `skills/second-brain-lint/` — health-checks memory↔wiki drift, unreviewed memory, broken wikilinks, frontmatter, orphans, contradictions and missing cross-refs. Report-only by default; fixes need user approval.
- `skills/second-brain-rag/` — manages the optional `qmd` collection.

**Vault feature switches** — each has one source of truth that the skills check:
- RAG: the `.qmd-collection` marker (`[ -f .qmd-collection ]`).
- Current-state memory: the `memory/` directory (`[ -d memory ]`). Every memory step in every skill is guarded by this check, so vaults without memory behave as before.
- Settings: `.second-brain.yml` (`auto_commit`, `log_order`, `artifact_name`), read with `grep -s '^key:'`. A missing file or key means the default: `auto_commit: false`, `log_order: oldest-first` (vaults made before this setting existed), `artifact_name: YYMMDD_<Title_With_Underscores>`. New vaults get `log_order: newest-first`.

## Architectural invariants

These rules are load-bearing — violating them silently breaks interop between skills.

1. **Schema lives in two canonical files.** `skills/second-brain/references/wiki-schema.md` is the wiki schema (layout, frontmatter, links, settings, skill routing); `skills/second-brain/references/memory-schema.md` holds the optional memory rules. The four agent-config templates in `skills/second-brain/references/agent-configs/` import them via `{{WIKI_SCHEMA}}` and `{{MEMORY_SCHEMA}}` (the latter only when memory is enabled). `{{CRITICAL_ALERTS}}` carries the vault's domain-specific always-flag rules, so the skills stay domain-neutral. When schema rules change, update only these files — never duplicate rules into agent configs or other SKILL.md files. Don't put the literal insertion anchors (`## Architecture`, `## Memory`) in the intro text of those files.
2. **Tool install commands live in one file.** `skills/second-brain/scripts/check-tools.sh` is the registry. The Tool Registry Policy forbids duplicating `brew install …` / `npm i -g …` strings in skill prose. Onboarding copies it to `<vault>/scripts/check-tools.sh`; once a vault exists, skills call the **vault-local** copy.
3. **The tool list is mirrored in one place outside the registry.** `skills/second-brain-ingest/SKILL.md` has a fallback JSON tool list for vaults without `scripts/check-tools.sh`. Its tool names must match `emit_registry()` in `check-tools.sh`; both carry `KEEP IN SYNC` comments.
4. **`raw/` is immutable**, artifacts are never overwritten, `wiki/log.md` is append-only (existing entries never edited; new ones placed per `log_order`), and `wiki/index.md` is updated on every page create/delete. Memory `validated:` is set only by `/second-brain-update validate`. The unreviewed check must treat `validated: never` as unreviewed; timestamps are `date +%Y-%m-%dT%H:%M:%S`.
5. **Wikilinks use kebab-case filenames with Obsidian aliases:** `[[entity-name|Entity Name]]`, never `[[Entity Name]]` when the file is `entity-name.md`. Quote source paths in YAML (`sources: ["raw/Labs/250310 Blood.pdf"]`) — unquoted paths with spaces break Dataview.
6. **Git operations are defensive and setting-gated.** Skills commit only when `auto_commit: true` (otherwise only when the user asks), guard with `git rev-parse --is-inside-work-tree` and skip silently when it fails, make one commit per operation (including `.qmd-collection` and ingested non-ignored source files — no `--amend`), and never push unless asked. Onboarding's initial `✨ init` commit is the one exception.
7. **qmd runs as bare commands.** Every `qmd` invocation in skill prose is a standalone call — no `cd`, pipe, `if`, `&&`, `$(…)` or redirect — so a sandbox `excludedCommands: ["qmd *"]` rule matches it. `qmd embed -f` is never part of a routine flow.

## When editing skills

- **Frontmatter `description:` is the trigger** that makes a skill discoverable. Be specific about user-facing phrases ("ingest this article", "rag status").
- **`allowed-tools:` is a hard whitelist.** If a skill needs `Edit` or `Write` and the frontmatter doesn't list them, the model fails mid-flow.
- **Cross-skill references must resolve.** If you rename a skill or an action verb, grep the other SKILL.md files for stale references — and repoint the owner's `~/.claude/skills` symlinks.
- **No code outside `skills/second-brain/scripts/`.** The only executable code is `onboarding.sh`, `check-tools.sh` and `summarize-wrapper.sh`.
- Bump `version` in `.claude-plugin/plugin.json` for user-visible changes, and add an entry to `CHANGELOG.md`.

## Testing

```bash
bash -n skills/second-brain/scripts/onboarding.sh
bash -n skills/second-brain/scripts/check-tools.sh
bash -n skills/second-brain/scripts/summarize-wrapper.sh
bash skills/second-brain/scripts/check-tools.sh --verbose
bash skills/second-brain/scripts/onboarding.sh "$TMPDIR/sb-test" --memory   # heredocs fail inside the Bash sandbox: run it unsandboxed
```

The Health vault (`~/Documents/Claude/Projects/Health/.claude/skills/health-*`) is a domain-specific fork of this cluster and the main source of field-tested improvements. Keep these skills free of domain content.
