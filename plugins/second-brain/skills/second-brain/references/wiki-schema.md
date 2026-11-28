# Wiki Schema

Canonical rules for LLM-maintained knowledge base wikis. This is the single source of truth for the wiki — agent config templates pull from this document. The optional current-state layer has its own canonical file, `memory-schema.md`.

## Architecture

- **raw/** — immutable source documents. The LLM reads from here but NEVER modifies these files. Binaries (PDFs, images) are usually gitignored, so a fresh clone or cloud session has the wiki but not the binaries — say so and stop rather than guessing at their content.
- **wiki/** — the LLM's workspace. Create, update, and maintain all files here.
- **artifacts/** — documents the LLM writes for the user (briefings, preparation notes, decision records, plans, summaries for someone else). Point-in-time records: never overwrite one — write a new dated file. Artifacts are also valid sources for ingest.
- **memory/** *(optional — present only if the vault enabled it)* — short current-state snapshot. See the Memory section of this config.
- **output/** — lint reports and saved query results.

Wiki subdirectories:
- `wiki/sources/` — one summary page per ingested source
- `wiki/entities/` — pages for people, organizations, products, tools
- `wiki/concepts/` — pages for ideas, frameworks, theories, patterns
- `wiki/synthesis/` — comparisons, analyses, cross-cutting themes

Two special files:
- `wiki/index.md` — master catalog of every wiki page, organized by category. Update on every page create or delete.
- `wiki/log.md` — append-only chronological record. Never edit existing entries.

## Vault Settings

`.second-brain.yml` at the vault root holds per-vault settings as flat `key: value` lines. Missing file or key → the default applies.

| Key | Values | Default | Meaning |
|---|---|---|---|
| `auto_commit` | `true` / `false` | `false` | `true`: commit after each operation. `false`: report changes and commit only when the user asks. Never push unless asked. |
| `log_order` | `newest-first` / `oldest-first` | `oldest-first` | Where new `wiki/log.md` entries go: right after the header block, or at the end. |
| `artifact_name` | filename pattern | `YYMMDD_<Title_With_Underscores>` | Artifact filename pattern (`YYMMDD` = date written). |

## Which Skill to Use

| Task | Skill |
|---|---|
| A new or changed file in `raw/` or `artifacts/` | `/second-brain-ingest` |
| A question about what the vault knows, "what's my current…" | `/second-brain-query` |
| The user reports a change with no source document | `/second-brain-update` |
| The user has reviewed memory changes and confirms them (memory vaults) | `/second-brain-update validate` |
| A briefing, preparation note, decision record or summary to keep | `/second-brain-artifact` |
| Health check / consistency audit | `/second-brain-lint` |
| Enable, refresh or check semantic search | `/second-brain-rag` |

## Sources and Trust

- **Raw records** in `raw/` — the primary evidence.
- **User-reported facts** — things the user tells you that have no document. Label them in the page text as `user-reported YYYY-MM-DD` (the date they told you).
- **Artifacts** in `artifacts/` — reasoning and decisions at a point in time; may be superseded.

Trust hierarchy when they disagree: raw records > user-reported facts > artifacts. Note the disagreement and cite both sides.

If a raw filename starts with a `YYMMDD` date (e.g. `250204 …` = February 4, 2025), use it as the document date when the document itself does not state one.

## Page Format

Every wiki page MUST include YAML frontmatter:

    ---
    tags: [tag1, tag2]
    sources: ["raw/path/to/source-1.pdf", "artifacts/260428_Decision_Record.md"]
    created: YYYY-MM-DD
    updated: YYYY-MM-DD
    ---

`sources:` lists the files the page was built from (vault-root-relative paths: `raw/…`, `artifacts/…`, `memory/…`), not wiki source-page filenames. Always quote the paths — they may contain spaces (e.g. `"raw/Labs/250310 Blood.pdf"`), which break unquoted YAML flow sequences. User-reported facts have no path; they are labeled in the text instead.

Use `[[wikilink]]` syntax for all internal links. When you mention a concept, entity, or source that has its own page, link it. Because filenames are kebab-case, prefer Obsidian aliases for readable links: `[[entity-name|Entity Name]]`.

## Operations

### Ingest (processing a new source)

When the user adds a file to `raw/` (or an artifact is ready) and asks you to process it — full procedure in `/second-brain-ingest`:

1. Read the source completely
2. Discuss key takeaways with the user — including what changed against the existing wiki, and anything to correct
3. Create a source summary page in `wiki/sources/` with: title, source metadata, key claims, and a structured summary
4. Identify all entities and concepts mentioned. For each:
   - If a wiki page exists: update it with new information from this source, noting the source
   - If no wiki page exists: create one in the appropriate subdirectory
5. Add `[[wikilinks]]` between all related pages
6. Update `wiki/index.md` with any new pages
7. If the vault has `memory/`, update the affected memory files in the same pass
8. Add to `wiki/log.md`: `## [YYYY-MM-DD] ingest | Source Title`

A single source may touch 10-15 wiki pages. That is normal.

### Query (answering questions)

Full procedure in `/second-brain-query`:

1. For current-state questions in a memory vault, read the relevant `memory/` files first
2. Read `wiki/index.md` to find relevant pages
3. Read the relevant wiki pages
4. Synthesize an answer with `[[wikilink]]` citations to wiki pages
5. If the answer produces a valuable analysis, offer to save it as a page in `wiki/synthesis/` (update index and log) or as an artifact

### Update (user-reported changes)

When the user reports a change with no source document — full procedure in `/second-brain-update`: find every page (and memory file) it touches, edit them together, label the fact `user-reported YYYY-MM-DD`, mark superseded statements, and log `## [YYYY-MM-DD] update | Title`.

### Artifact (documents for the user)

Full procedure in `/second-brain-artifact`: build the document from memory and the wiki, save it to `artifacts/` with the vault's naming pattern, never overwrite an existing artifact, and offer to ingest it if it changes what is currently true.

### Lint (health check)

Full procedure in `/second-brain-lint`:

1. Scan for contradictions between pages (and between memory and the wiki, if memory exists)
2. Find stale claims that newer sources have superseded, and "upcoming" items whose dates have passed
3. Check frontmatter and that `sources:` paths exist
4. Identify orphan pages (no inbound links)
5. Find important concepts mentioned but lacking their own page
6. Check for missing cross-references
7. Suggest data gaps that could be filled with a web search
8. Report findings and offer to fix issues
9. Log a fix pass: `## [YYYY-MM-DD] lint | Summary of findings`

## Index Format

Each entry in `wiki/index.md` is one line:

    - [[page-name|Page Name]] — one-line summary

Organized under category headers: Sources, Entities, Concepts, Synthesis.

## Log Format

Each entry in `wiki/log.md`:

    ## [YYYY-MM-DD] operation | Title
    Brief description of what was done.

Operations: `setup`, `ingest`, `query`, `update`, `artifact`, `lint`, `rag`. Place new entries according to `log_order` in `.second-brain.yml`; never edit existing entries.

## Page Naming

Filenames use **kebab-case** with `.md` extension. Page titles inside the file use **Title Case**.

- Source pages: `wiki/sources/article-title-here.md` → `# Article Title Here`
- Entity pages: `wiki/entities/entity-name.md` → `# Entity Name`
- Concept pages: `wiki/concepts/concept-name.md` → `# Concept Name`
- Synthesis pages: `wiki/synthesis/comparison-topic.md` → `# Comparison Topic`

When creating `[[wikilinks]]`, point to the kebab-case filename and use the page title as an alias:
- Correct: `[[entity-name|Entity Name]]`
- Avoid: `[[Entity Name]]` when the actual file is `entity-name.md`

To slugify a title into a filename: lowercase, replace spaces with hyphens, remove special characters, trim to reasonable length.

## Image Handling

Web-clipped articles often include images. Handle them as follows:

1. **Download images locally.** In Obsidian Settings → Files and links, set "Attachment folder path" to `raw/assets/`. Then use "Download attachments for current file" (bind it to a hotkey like Ctrl+Shift+D) after clipping an article.
2. **Reference images from wiki pages** using Obsidian's native embed syntax: `![[image-name.png]]`. Obsidian resolves the attachment by filename anywhere in the vault. Keep attachment filenames unique; if duplicates exist, use a note-relative markdown path (e.g. `../../raw/assets/image-name.png` from `wiki/sources/`). Never copy images into `wiki/`.
3. **During ingestion**, if an image contains important information (diagrams, charts, data), describe its contents in the wiki page so the knowledge is captured in text form.

## Lint Frequency

- **After every 10 ingests** — catches cross-reference gaps while they're fresh
- **Monthly at minimum** — catches stale claims and orphan pages that accumulate over time
- **Before any major query or synthesis** — ensures the wiki is healthy before you rely on it

## Tools

- **summarize** — OCR + summarize scanned PDFs. **Always** invoke via `bash scripts/summarize.sh <pdf-path>` from the vault root — never call `summarize` directly. The wrapper sources `.env` so `OPENAI_API_KEY` never enters the shell environment. `summarize --help` and `summarize --version` are safe to run directly.
- **qmd** — local semantic search for the wiki (enabled when `.qmd-collection` exists). Run `qmd update`, `qmd embed` and `qmd query …` as plain standalone commands — no `cd`, pipe, `if`, `&&` or redirect — because sandbox exclusions match only bare commands and the embedding model needs GPU access. Never run `qmd embed -f` as routine maintenance; it clears all vectors first.
- **agent-browser** — browser automation CLI. **Prefer `web_fetch` for read-only URL retrieval.** Use `agent-browser` only when `web_fetch` fails (auth walls, dynamic JS, anti-bot, paywall) or DOM interaction is required.

Tool Registry Policy: install commands live in `scripts/check-tools.sh`. Agent configs and wiki instructions describe when and why to use tools, but retrieve install commands from the registry instead of duplicating them.

## Rules

1. Never modify files in `raw/`. They are immutable source material.
2. Change the wiki only when the user provides new information, asks for it, or approves it — do not ingest or lint on your own initiative, even when new files appear in `raw/`.
3. Always update `wiki/index.md` when you create or delete a page.
4. Always add to `wiki/log.md` when you perform an operation that changes the vault.
5. Use `[[wikilinks]]` for all internal references. Never use raw file paths in page content.
6. Every wiki page must have YAML frontmatter with tags, sources, created, and updated fields.
7. When new information contradicts existing wiki content, update the wiki page and note the contradiction with both sources cited.
8. Never leave two "current" claims: mark or replace the superseded statement.
9. Keep source summary pages factual. Save interpretation and synthesis for concept and synthesis pages.
10. When asked a question, search the wiki first. Only go to raw sources if the wiki doesn't have the answer.
11. Prefer updating existing pages over creating new ones. Only create a new page when the topic is distinct enough to warrant it.
12. Keep `wiki/index.md` concise — one line per page, under 120 characters per entry.
13. Git: follow `auto_commit` in `.second-brain.yml`. Never push unless the user asks.
14. If this config has a Critical Alerts section, flag every alert that applies whenever you ingest, answer or record something it touches.
15. Never invoke `summarize` directly. Always use `bash scripts/summarize.sh <args>` from the vault root (`--help` / `--version` excepted).
