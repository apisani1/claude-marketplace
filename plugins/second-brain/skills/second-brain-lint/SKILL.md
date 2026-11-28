---
name: second-brain-lint
description: >
  Health-check the wiki (and the current-state memory, if the vault has one)
  for contradictions, memory/wiki drift, unreviewed memory, stale claims,
  broken wikilinks, bad frontmatter, orphan pages, index gaps and missing
  cross-references. Use when the user says "audit", "health check", "lint",
  "check consistency", "find problems", or wants to improve wiki quality.
allowed-tools: Bash Read Write Edit Glob Grep
---

# Second Brain — Lint

Report first; fix only what the user approves. Read the vault's agent config if it is not in context, then `wiki/index.md`.

## 0. Refresh semantic search (if RAG is activated)

Check once: `[ -f .qmd-collection ] && command -v qmd`. If both pass, run these as **two separate Bash calls, each exactly as written** — no `cd`, pipe, `if`, `&&` or redirect (sandbox exclusions match only bare `qmd` commands):

```bash
qmd update
```
```bash
qmd embed
```

Never `qmd embed -f`. This only touches qmd's machine-local cache, so it is safe on a report-only run. Update `last_refreshed:` in `.qmd-collection` only on an approved fix pass. Not activated → skip.

## Memory checks (only if `[ -d memory ]` — run these first)

**M1. Memory vs wiki contradictions — error.** Compare each memory file's current-state facts with the wiki pages on the same topics (statuses, latest values, dates, active items). For each mismatch give both values with file:line, and which side looks newer (frontmatter `updated:`, log entries).

**M2. Unreviewed memory — warning.**
```bash
for f in memory/*.md; do u=$(grep -m1 '^updated:' "$f" | awk '{print $2}'); v=$(grep -m1 '^validated:' "$f" | awk '{print $2}'); [[ -n "$u" && ( "$v" == never || "$u" > "$v" ) ]] && echo "$f  updated $u > validated $v"; done
```

**M3. Stale memory — warning.** A memory file whose `updated:` is older than the newest ingest or update log entry on its topic, or "current" statements whose dates have passed.

## Wiki checks

1. **Broken wikilinks — error.** `grep -roh --exclude-dir=dataview '\[\[[^]]*\]\]' wiki/ | sort -u`; resolve each target (the part before `|`) against the files in `wiki/`. Ignore `wiki/log.md` — it is append-only history and may reference renamed pages.
2. **Index consistency — error.** Every page in `wiki/{sources,entities,concepts,synthesis}/` has exactly one index line under the right header; no index line points to a missing page.
3. **Contradictions between pages — error.** Pages sharing an entity or concept with conflicting dates, figures or statuses.
4. **Frontmatter — error.** Every page has `tags`, `sources`, `created`, `updated`; every `sources:` path exists. Binaries are gitignored, so if `raw/` binaries are absent (a clone or cloud session), skip existence checks for them and say so.
5. **Orphans — warning.** Pages with no inbound `[[wikilinks]]` from other pages.
6. **Stale claims — warning.** Concept or entity pages citing only old sources when newer sources cover the topic; "upcoming" or "current" statements whose dates have passed; two "current" claims on one page.
7. **Missing pages — warning.** Wikilinks to pages that don't exist, or topics mentioned often without a page.
8. **Missing cross-references — info.** Related pages that don't link each other. With RAG: for each frequent topic, `qmd query "<topic>" -c <collection> --files -n 20` (bare command, collection name inlined) and compare against the topic page's outbound links.
9. **Data gaps — info.** Questions the vault can't answer well; topics worth a web search or a follow-up with the user.

## Report

Group as **Errors / Warnings / Info**; for each: **What**, **Where** (file:line), **Fix**. Then ask:

> "Found N errors, N warnings, N info items. Want me to fix any of these?"

## Fix pass (only if approved)

- Fix memory and wiki together. Memory edits set `updated:` to `date +%Y-%m-%dT%H:%M:%S` but **never touch `validated:`** — even when the user confirms a fix in the session; validating is `/second-brain-update validate`.
- Log the pass per `log_order` in `.second-brain.yml` (missing → append at the end); report-only runs do not touch the log:

      ## [YYYY-MM-DD] lint | Health check
      Found N errors, N warnings, N info items. Fixed: <list>.

- If qmd was refreshed, set `last_refreshed:` in `.qmd-collection`.
- Commit per `auto_commit` (`grep -s '^auto_commit:' .second-brain.yml`; missing → `false`): `true` and inside a git repo → `git add wiki/` (plus `memory/` and `.qmd-collection` when present) and `git commit -m "🔍 lint: health check — N fixes applied"`; otherwise commit only when the user asks. Never push unless asked.

## When to lint

After every ~10 ingests, monthly at minimum, and before a major query or synthesis.
