---
name: second-brain-query
description: >
  Answer questions against the knowledge base — the current-state memory
  (if the vault has one) and the wiki. Use when the user asks a question
  about their collected knowledge, "what do I know about X", "what's my
  current …", "what did X say about Y", wants to explore connections
  between topics, or wants to search their wiki.
allowed-tools: Bash Read Write Edit Glob Grep
---

# Second Brain — Query

Answer from the vault's own records, not from general knowledge alone. Read-only unless the user asks to save the answer. Read the vault's agent config first if it is not in context (schema, settings, **Critical Alerts**).

## 1. Current state first — `memory/` (only if `[ -d memory ]`)

For anything about *now* (current status, latest values, active items, upcoming dates), read the relevant memory files first (`memory/MEMORY.md` is the index).

- If a file's `updated:` is later than its `validated:` (or `validated: never`), say its content **has not been reviewed yet**.
- Validated memory wins on current fact. If the wiki says something different, answer from memory, point out the discrepancy, and suggest `/second-brain-lint`.

## 2. History and detail — the wiki

1. Read `wiki/index.md` to find relevant pages (it gives structure; search gives content).
2. **If RAG is activated** — check once with `[ -f .qmd-collection ] && command -v qmd`, and read the collection name with `grep '^collection:' .qmd-collection`. Then search with the name inlined, as a plain command on its own (no `cd`, pipe, `if`, variable substitution or redirect — sandbox exclusions match only bare `qmd` commands):
   ```bash
   qmd query "<question>" -c <collection> --files -n 10
   ```
   | Need | Command |
   |---|---|
   | Paraphrased question, unknown vocabulary | `qmd query "…" -c <collection> --files -n 10` (hybrid + rerank — the default) |
   | Exact names or terms | `qmd search "…" -c <collection> --files -n 10` (BM25, faster) |
   | Scores / full content | replace `--files` with `--json`, or add `--full` |
3. **Without qmd** — use the index plus grep:
   ```bash
   grep -ril "<term>" wiki memory 2>/dev/null
   ```
   If the wiki has grown past ~50 pages and the user queries often, suggest `/second-brain-rag`.
4. Read the pages found and follow `[[wikilinks]]` for context — entities, concepts, synthesis pages. Don't read the whole wiki.
5. Source pages in `wiki/sources/` hold the detail. Open files in `raw/` only as a last resort, and only if they are present (clones and cloud sessions lack the binaries).

## 3. Answer

- Lead with the answer; match the format to the question: fact → direct answer; comparison or trend → table; exploration → narrative with linked concepts; list → bullets.
- Cite wiki pages with `[[page-name|Page Name]]` and memory files by name.
- Label **user-reported** and **unvalidated** facts as such.
- Flag every **Critical Alert** from the agent config that the question touches.

## 4. Offer to keep valuable answers

If the answer is a reusable comparison, analysis or new connection, offer either:
- a **synthesis page** — `wiki/synthesis/<slug>.md` with frontmatter, an index line under Synthesis, and a log entry `## [YYYY-MM-DD] query | <summary>` placed per `log_order` in `.second-brain.yml` (missing → append at the end); or
- an **artifact** for a specific purpose (`/second-brain-artifact`).

If the question reveals new facts (something changed, a new date, a decision), offer `/second-brain-update` to record them. Commit only per `auto_commit` in `.second-brain.yml` (missing → only when the user asks); never push unless asked.

## Conventions

- Search memory and the wiki first; raw sources last.
- Every factual claim cites the page it came from.
- Use `[[wikilinks]]` for internal references, never raw file paths.
