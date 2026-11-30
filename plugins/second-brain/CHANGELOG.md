# Changelog

Versions start at 1.0.0, when the skills became a plugin in this marketplace. The
skills were first developed, unversioned, in the owner's `~/.claude/skills` repository;
that history is summarised under [Before 1.0.0](#before-100), with commit hashes from
that repository.

## [1.0.1] - 2026-11-29

### Added
- An Acknowledgements section in the README crediting
  [NicholasSpisak/second-brain](https://github.com/NicholasSpisak/second-brain), the
  project this plugin is based on.

## [1.0.0] - 2026-11-28

The seven skills packaged as the `second-brain` plugin, imported from
`~/.claude/skills` at `a83720f`. This release includes the work done that day before
the import.

### Added
- **Vault settings:** `.second-brain.yml` (`auto_commit`, `log_order`,
  `artifact_name`), scaffolded by onboarding.
- **Current-state memory (optional):** a `memory/` layer with review timestamps, turned
  on with `--memory` and described in `references/memory-schema.md`.
- **Artifacts:** an `artifacts/` folder for documents written from the vault. The wiki
  schema also gains a trust hierarchy, user-reported facts and a skill routing table.
- **Critical alerts:** rules in the agent-config templates for things to flag whenever
  they come up. The onboarding wizard now asks about memory, alerts and git.
- **`second-brain-update`:** records changes the user reports (with no source document)
  in the wiki and memory together; `validate` marks memory as reviewed.
- **`second-brain-artifact`:** writes briefings, outcome records, plans and summaries to
  `artifacts/`. Artifacts are never overwritten and can be ingested later.

### Changed
- **Sandbox-safe qmd:** qmd runs as bare standalone calls, never with `-f` in routine
  flows.
- **Commits** follow the vault's `auto_commit` setting; the old amend logic is gone.
- **Ingest** scans `artifacts/`, discusses changes against the existing wiki, updates
  memory in the same pass, and handles missing binaries.
- **Query** reads memory first, flags unvalidated facts, and falls back to grep when
  qmd isn't set up.
- **Lint** adds memory checks (M1–M3), a frontmatter and `sources` check, and flags
  claims whose dates have passed.
- Log entries follow the vault's `log_order`, and all four skills were tightened.
- Onboarding gitignores all of `.obsidian/` and `notes/`.

### Fixed
Found in an end-to-end walkthrough:
- The memory-schema intro no longer contains the `## Memory` anchor used to insert
  `{{MEMORY_SCHEMA}}`.
- The unreviewed-memory check now reports `validated: never`, which used to sort after
  every timestamp.
- Memory timestamps include seconds, so an edit right after a validation still shows as
  unreviewed.
- An ingest commit stages the ingested source files (gitignored binaries excluded).
- Ingest's new-file detection looks only at ingest log entries, so logged artifacts can
  still be ingested.

## Before 1.0.0

Unversioned development in `~/.claude/skills`.

### 2026-05-21 — tool registry (`6a95d66`, `999acd9`)

#### Changed
- `scripts/check-tools.sh` is the single source of truth for tool install commands, with
  `--missing-json` and `--tool <name> --install-command` query modes. The docs explain
  when and why to use each tool and take install commands from the registry.
- Ingest's fallback, when the detector script is missing, treats every tool as missing
  and points to `/second-brain` setup.
- The wiki schema notes that `![[image.png]]` embeds need unique file names, with a
  note-relative Markdown fallback.

#### Fixed
- `check-tools.sh` rejects `--tool` without `--install-command`, and the reverse,
  instead of ignoring one of them.
- RAG documents what to do when `scripts/check-tools.sh` is absent.

### 2026-05-20 — cross-skill refinements (`2fd8f20`, `2065dc1`)

#### Changed
- Onboarding scaffolds a vault-local `scripts/check-tools.sh` that emits its JSON
  through python3, and ingest uses that copy.
- The wiki schema records `raw/` paths in `sources`, and wikilinks use kebab-case file
  names with Title-Case aliases (`[[entity-name|Entity Name]]`).
- Report-only lint audits no longer change `log.md`, `.qmd-collection` or git; changes
  happen only on an approved fix pass.
- RAG status detects a missing local collection on a cloned vault and offers to rebuild
  it from the git-tracked marker.

#### Fixed
- Ingest still works with plain-text sources when the tool detector is missing.
- Ingest can no longer amend an unrelated earlier commit.
- Source paths in YAML frontmatter are always quoted, so paths with spaces parse.
- Images use Obsidian's `![[image.png]]` embeds instead of depth-dependent relative
  paths.

### 2026-05-19 — document conversion (`18ea861`)

#### Added
- Ingest routes each file by type: native-text PDFs through Read, scanned PDFs through
  summarize, layout-heavy sources through marker, and EPUB, DOCX, ODT, RTF and HTML
  through pandoc. Every path degrades gracefully when a tool is missing.
- `scripts/check-tools.sh`, shared by onboarding and ingest for tool detection.

#### Fixed
- Tool detection no longer breaks on install commands that contain single quotes.

### 2026-05-18 — scanned PDFs and summarize (`613d292`, `7895c60`, `13e3d1d`)

#### Added
- Ingest detects image-only PDFs and OCRs them through the vault's summarize wrapper,
  marking the source page `ocr: true`.
- A per-vault `scripts/summarize.sh` wrapper that reads `OPENAI_API_KEY` from the vault's
  `.env`, which is gitignored. The skills never call summarize directly, so the key
  stays out of the shell environment.

#### Changed
- summarize is only recommended for OCR of scanned PDFs.
- For read-only web pages, `web_fetch` is the default, with agent-browser only when
  `web_fetch` fails or the page needs interaction.

### 2026-05-17 — first version (`c7a16f9`, `ba3e39c`, `79e0337`)

#### Added
- The `second-brain` onboarding wizard, with agent configs for Claude Code, Codex,
  Cursor and Gemini CLI, the wiki schema and the tooling reference.
- The `second-brain-ingest`, `second-brain-query` and `second-brain-lint` skills.
- `second-brain-rag`: local semantic search with qmd, turned on per vault by a
  `.qmd-collection` marker. Ingest, query and lint use it when it's on and fall back to
  grep and `index.md` when it's off.
- The tooling reference states when each tool is needed, with setup steps for the Web
  Clipper, summarize and qmd. qmd is only installed after the user confirms (it
  downloads about 1.5 GB).
