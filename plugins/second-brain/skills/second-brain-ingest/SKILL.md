---
name: second-brain-ingest
description: >
  Process source documents into wiki pages (and update the current-state
  memory if the vault has one). Use when the user adds files to raw/ or
  artifacts/ and wants them ingested, says "ingest", "process this source",
  "ingest this article", "process new sources", "I added something to raw/",
  or wants to incorporate new material into their knowledge base.
allowed-tools: Bash Read Write Edit Glob Grep
---

# Second Brain — Ingest

Turn source documents into structured, interlinked wiki pages — and, if the vault has `memory/`, bring memory up to date in the same pass so the two never drift.

## 0. Preconditions

- Read the vault's agent config (`CLAUDE.md` / `AGENTS.md` / `GEMINI.md`) if it is not already in context — it defines the schema, settings and any **Critical Alerts** this skill relies on.
- If the vault is a git repo with a remote, run `git status` and `git pull` first so you build on the latest wiki (another machine or a cloud session may have committed).
- Read `wiki/index.md`.

## 1. Find what needs ingesting

If the user names files, use those. Otherwise list candidates (follows symlinks — never use the Glob tool here, it does not):

```bash
find -L raw artifacts -type f -not -path "raw/assets/*" -not -name ".DS_Store" 2>/dev/null
```

- Extract previously ingested paths and dates from `wiki/log.md` (`## [YYYY-MM-DD] ingest | …` entries and the paths in their bodies).
- **New:** a file not mentioned in any `ingest` entry (other entries, e.g. `artifact`, may name a file that was never ingested).
- **Changed:** a logged file modified after its ingest date (`stat -f "%Sm" -t "%Y-%m-%d" <file>` on macOS, `date -r <file> +%Y-%m-%d` on Linux).
- `memory/` is never a source to ingest — it is written alongside the wiki.

Report new and changed files separately and ask which to process. None found → say so and stop.

**Missing binaries:** if a requested file does not exist on disk (binaries are gitignored, so a fresh clone or cloud session has the wiki but not the PDFs), say *"this checkout doesn't have the binary sources — ingest that file on the machine that has them"* and skip it. Markdown sources (including `artifacts/`) still ingest anywhere.

## 2. Read each source completely

Run the tool detector **once per ingest run**:

```bash
bash scripts/check-tools.sh
```

It prints a short JSON array (`name`, `status`, `install`); note which tools are `installed`. If `scripts/check-tools.sh` is absent (a vault created before scaffolding existed), treat every optional tool as missing — plain-text formats still work via Read — and tell the user to re-run `/second-brain` setup to restore detection. Fallback list for that case:

<!-- KEEP IN SYNC: the tool names below mirror emit_registry() in
     second-brain/scripts/check-tools.sh — add/remove tools in both places together.
     Install commands stay centralized in check-tools.sh (Tool Registry Policy). -->
```json
[{"name":"summarize","status":"missing","install":""},
 {"name":"uv","status":"missing","install":""},
 {"name":"qmd","status":"missing","install":""},
 {"name":"agent-browser","status":"missing","install":""},
 {"name":"pandoc","status":"missing","install":""},
 {"name":"marker","status":"missing","install":""}]
```

| Format | Primary | Fallback |
|---|---|---|
| `.pdf` with a text layer (Read returns ≥200 chars of clean prose) | `Read` (use `pages` for >10 pages) | — |
| `.pdf`, layout-heavy (tables, equations, columns) | `marker_single` | `Read`, warning that structure may be lost |
| `.pdf`, scanned / image-only (Read returns almost no text) | `bash scripts/summarize.sh "<path>" --length xxl` | none — stop and report |
| `.epub`, `.docx`, `.odt`, `.rtf`, `.html` | `pandoc` | `marker_single`; stop if neither |
| `.pptx`, `.xlsx` | `marker_single` | stop and report |
| `.md`, `.txt` | `Read` | — |

Try `Read` first for PDFs — it is free. Escalate to marker if the user reports a garbled source page (or asks for `--use-marker`).

```bash
TMP=$(mktemp "${TMPDIR:-/tmp}/pandoc-XXXXXX.md"); pandoc -t markdown "<path>" -o "$TMP"        # then Read "$TMP"
TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/marker-XXXXXX"); marker_single "<path>" --output_dir "$TMP_DIR"  # result: $TMP_DIR/<base>/<base>.md
```

Add `ocr: true` to the source page frontmatter only when the summarize/OCR path was used, and double-check numbers, dates and IDs.

**Missing tool:** stop that file, name the missing tool, quote its `install` command from the detector JSON (or tell the user to re-run `/second-brain` if detection is unavailable), and continue with the others. Never silently fall back to a path that loses information.

If the source contains important images, read them too.

## 3. Discuss before writing

Share the 3–6 most important findings, including:
- what is **new or changed** against the existing wiki (check the relevant concept and entity pages — trends, superseded values, contradictions);
- anything that conflicts with `memory/` (if present);
- any **Critical Alert** from the agent config that applies.

Ask what to emphasize, skip, or **correct** (e.g. an outdated entry in the source). Facts the user adds that have no document are labeled `user-reported YYYY-MM-DD`. Wait for the answer.

## 4. Write the wiki

1. **Source page** `wiki/sources/<slug>.md` — factual only:

       ---
       tags: [relevant, tags]
       sources: ["raw/path/to/original-source.pdf"]
       created: YYYY-MM-DD
       updated: YYYY-MM-DD
       ---

       # Source Title

       **Source:** raw/path/to/original-source.pdf
       **Date ingested:** YYYY-MM-DD
       **Type:** article | paper | transcript | notes | artifact | …

       ## Summary
       ## Key Claims
       ## Entities Mentioned
       - [[entity-name|Entity Name]] — brief context
       ## Concepts Covered
       - [[concept-name|Concept Name]] — brief context

   Keep the original path and extension, quoted (`"raw/Labs/250310 Blood.pdf"`, `"artifacts/260428_Decision_Record.md"`). Use the source's own date, or its `YYMMDD` filename prefix when it states none.
2. **Entity and concept pages** — prefer updating: add the new information, add the source to `sources:`, bump `updated:`, note contradictions citing both sources, and mark superseded "current" statements. Create a page (`wiki/entities/` for people, organizations, products, tools; `wiki/concepts/` for ideas, frameworks, patterns) only for a distinct new topic.
3. **Wikilinks** — link every mention of a page that exists, as `[[kebab-name|Title]]`.
4. **`wiki/index.md`** — one line per new page under its category (`- [[page-name|Page Name]] — summary`, under 120 chars); refresh summary lines that changed.
5. **Re-processing a changed file** — read the existing source page, update only what changed, and say what was revised.

A single source typically touches 10–15 pages. That is normal.

## 5. Update memory in the same pass (only if `[ -d memory ]`)

For every current-state fact the source changes, update the matching `memory/` file:
- the latest value plus the trend — not the full table (the wiki keeps history);
- mark superseded statements rather than leaving two "current" claims;
- set `updated:` to `date +%Y-%m-%dT%H:%M:%S`; **never change `validated:`**;
- refresh the file's line in `memory/MEMORY.md` if its summary changed.

Then list the memory files you changed so the user can review them, and mention that `/second-brain-update validate` marks them reviewed.

## 6. Log

Read `log_order` (`grep -s '^log_order:' .second-brain.yml`; missing → `oldest-first`). `newest-first` → insert right after the header block at the top of `wiki/log.md`; `oldest-first` → append at the end. Never edit existing entries.

    ## [YYYY-MM-DD] ingest | Source Title
    Processed raw/path/to/source.pdf. Created N pages, updated M. New entities: [[entity-1|Entity 1]]. Memory: <files changed, or none>.

## 7. Refresh semantic search (if RAG is activated)

Check once: `[ -f .qmd-collection ] && command -v qmd`. If both pass, run these as **two separate Bash calls, each exactly as written** — no `cd`, pipe, `if`, `&&` or redirect (sandbox exclusions match only bare `qmd` commands, and the embedding model needs GPU access):

```bash
qmd update
```
```bash
qmd embed
```

Never use `qmd embed -f` (it clears all vectors first). On success, set `last_refreshed:` in `.qmd-collection` to today. On failure, report it and continue — the user can run `/second-brain-rag refresh` later. Not activated → skip silently.

## 8. Report, then commit per vault setting

Report: pages created (with links), pages updated (what changed), memory files changed, contradictions found.

Read `auto_commit` (`grep -s '^auto_commit:' .second-brain.yml`; missing → `false`):
- `true` and `git rev-parse --is-inside-work-tree` succeeds → one commit for everything this run changed:
  ```bash
  git add wiki/
  [ -d memory ] && git add memory/
  [ -f .qmd-collection ] && git add .qmd-collection
  git check-ignore -q "<source path>" || git add -- "<source path>"   # each ingested source; gitignored binaries stay out
  git commit -m "📚 ingest: <source title(s)> — N pages created, M updated"
  ```
- otherwise → tell the user what changed and commit (same message) only when they ask. Not a git repo → skip silently.

Never push unless the user asks.

## Conventions

- Source pages are **factual only**; interpretation goes in concept and synthesis pages.
- Never modify `raw/`. Never overwrite an artifact.
- Use `[[wikilinks]]` for internal references, never raw file paths in page content.
- Next: `/second-brain-query` to explore, `/second-brain-lint` after every ~10 ingests.
