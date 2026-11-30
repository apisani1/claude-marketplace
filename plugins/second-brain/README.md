# second-brain

Seven Claude Code skills that implement the **LLM Wiki / Second Brain** pattern. Claude acts as librarian: it reads immutable sources in `raw/`, compiles them into a structured, interlinked Obsidian wiki in `wiki/`, and keeps that wiki healthy over time.

## Skills

| Skill | What it does |
|---|---|
| `second-brain` | Onboarding wizard: scaffolds a vault (folders, `wiki/index.md`, `wiki/log.md`, `.second-brain.yml`), writes agent configs for Claude Code, Codex, Cursor or Gemini CLI, and installs optional tools |
| `second-brain-ingest` | Turns files in `raw/` and `artifacts/` into source, entity and concept pages, and updates memory in the same pass |
| `second-brain-query` | Answers questions from memory and the wiki, citing pages; offers to save good answers |
| `second-brain-update` | Records changes you report that have no source document; `validate` marks memory as reviewed |
| `second-brain-artifact` | Writes briefings, outcome records, plans and summaries to `artifacts/` |
| `second-brain-lint` | Health check: memory/wiki drift, unreviewed memory, broken links, frontmatter, orphans, contradictions, stale claims |
| `second-brain-rag` | Enables, refreshes or removes local semantic search with [qmd](https://github.com/tobi/qmd) |

## Vault features

- **Settings** in `.second-brain.yml`: `auto_commit` (default `false`, so Claude commits only when you ask), `log_order`, `artifact_name`.
- **Optional current-state memory** (`memory/`): a short "what is true now" view beside the wiki's full history. Each file carries `updated` and `validated` timestamps, so unreviewed changes are always flagged.
- **Critical Alerts**: rules that must always be flagged in your domain, set during onboarding.
- **Optional tools**: pandoc, marker and summarize for PDF/EPUB/DOCX/OCR ingestion, qmd for semantic search, agent-browser for web research. Install commands live in one registry, `scripts/check-tools.sh`.

## Install

```
/plugin marketplace add apisani1/claude-marketplace
/plugin install second-brain@apisani1
```

Under a plugin install the skills are namespaced: `/second-brain:second-brain`, `/second-brain:second-brain-ingest`, and so on. Natural-language triggers ("ingest this article", "health check my wiki") work either way.

**Manual install:** copy or symlink each folder under `plugins/second-brain/skills/` into `~/.claude/skills/`. The skills are then invoked bare, e.g. `/second-brain-ingest`.

## Getting started

1. Run `/second-brain` (or say "set up a second brain") and answer the wizard.
2. Open the vault in Obsidian and clip an article into `raw/` with the Obsidian Web Clipper.
3. Run `/second-brain-ingest`, then ask questions with `/second-brain-query`.

## License

MIT — see [LICENSE](../../LICENSE).

## Acknowledgements

This plugin is based on [NicholasSpisak/second-brain](https://github.com/NicholasSpisak/second-brain).
