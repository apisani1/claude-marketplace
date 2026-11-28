---
name: second-brain-rag
description: >
  Activate, refresh, or manage local semantic search (qmd) for a
  second-brain wiki. Use when the user says "enable RAG", "turn on
  semantic search", "activate qmd", "refresh the search index",
  "rag status", "rebuild the index", or "deactivate rag".
allowed-tools: Bash Read Write Edit Glob
---

# Second Brain — RAG

Manage on-device hybrid search (BM25 + vectors) for the wiki with `qmd`. Once activated, ingest, query and lint use it automatically.

## Activation model

RAG is per-vault and opt-in. The marker `.qmd-collection` at the vault root is the **single source of truth** other skills check (`[ -f .qmd-collection ]`):

    collection: <slugified-vault-name>
    activated: YYYY-MM-DD
    last_refreshed: YYYY-MM-DD
    qmd_version: <output of `qmd --version`>

The marker is tracked in git; qmd's index (`~/.cache/qmd/`) is machine-local. A clone sees the marker without the index — the **status** path offers to rebuild it.

## Running qmd

Run every `qmd` command as a **plain standalone Bash call, exactly as written** — no `cd`, pipe, `if`, `&&`, `$(…)` substitution or redirect. Sandbox exclusions match only bare `qmd …` commands, and the embedding model needs GPU access the sandbox blocks. Inline literal values (absolute paths, the collection name) instead of shell variables. Never run `qmd embed -f` unless the user explicitly asks for a full re-embed — it clears all vectors first.

## Settings used

- **Log:** add entries per `log_order` in `.second-brain.yml` (`newest-first` → right after the header block; missing or `oldest-first` → at the end). Never edit existing entries.
- **Commit:** per `auto_commit` (missing → `false`). `true` and inside a git repo → commit the listed files with the given message; otherwise report what changed and commit only when the user asks. Never push unless asked.

## Sub-actions

| Verb | When |
|---|---|
| **activate** | No marker, or "enable", "turn on", "activate" |
| **status** | Marker present, or "is RAG on", "rag status" |
| **refresh** | "refresh", "re-embed", "update index" |
| **deactivate** | "disable", "turn off", "deactivate", "remove" |

No clear verb → **activate** if there is no marker, otherwise **status**.

---

## Activate

1. **Check the environment:** `[ -d wiki ] && [ -d raw ]` (must be the vault root) and `command -v qmd`. If qmd is missing, get its install command with `bash scripts/check-tools.sh --tool qmd --install-command` (vault-local; fall back to `<skill-directory>/../second-brain/scripts/check-tools.sh`, or ask the user to re-run `/second-brain`), offer to run it, and stop if they decline. Never write install commands into prose.
2. **Collection name:** the vault folder name slugified (lowercase, hyphens for anything non-alphanumeric, no leading/trailing hyphens).
3. **Collision check:** run `qmd collection show <name>`. If it reports a `Path:` other than this vault's `wiki/`, ask the user for another name. Same path → re-activation (fine). Not found → proceed.
4. **Register** (absolute path inlined): `qmd collection add /abs/path/to/vault/wiki --name <name>` — indexes `**/*.md`; `raw/` is intentionally not indexed.
5. **Embed:** `qmd embed`. The first run on a machine downloads ~1.5 GB of models — warn the user. Expect ~1–10 s per 100 pages on Apple Silicon.
6. **Write the marker** with today's dates and `qmd --version`.
7. **Log:** `## [YYYY-MM-DD] rag | Activated qmd collection "<name>"` — "Registered wiki/ as qmd collection. Embedded N documents (M chunks)."
8. **Commit** `.qmd-collection wiki/log.md` — `🧠 rag: activate qmd collection "<name>"`.
9. **Report** collection name and doc/vector counts (`qmd status`); ingest, query and lint now use semantic search.

## Status

1. Read `collection:` and `last_refreshed:` from the marker (`grep '^collection:' .qmd-collection`).
2. Run `qmd status`, then `qmd collection show <collection>`.
3. **Collection missing locally** (typical for a clone): offer to rebuild — `qmd collection add /abs/path/to/vault/wiki --name <collection>`, then `qmd embed`. After success: set `last_refreshed:`, log `rag | Rebuilt qmd collection`, commit `.qmd-collection wiki/log.md` (`🧠 rag: rebuild qmd collection`).
4. **Stale pages:** `find wiki -name "*.md" -newer .qmd-collection | head -5`.
5. Report collection, activation date, last refresh, doc and vector counts, and suggest **refresh** if pages are stale.

## Refresh

1. `qmd update` (re-scan), then `qmd embed` (incremental) — two separate calls. They operate across all locally registered collections; mention it if they report work outside this vault.
2. Set `last_refreshed:` in the marker to today.
3. **Log:** `## [YYYY-MM-DD] rag | Refreshed qmd index` — "Updated N documents, embedded M new chunks."
4. **Commit** `.qmd-collection wiki/log.md` — `🧠 rag: refresh qmd index`.

## Deactivate

1. Read the collection name from the marker, then run `qmd collection remove <collection>` and delete `.qmd-collection`. The wiki is untouched.
2. **Log:** `## [YYYY-MM-DD] rag | Deactivated qmd collection "<collection>"` — "Removed from qmd index. Wiki content unchanged."
3. **Commit** with `git add -u .qmd-collection wiki/log.md` — `🧠 rag: deactivate qmd collection "<collection>"`.

Ingest, query and lint then fall back to `wiki/index.md` plus grep.

---

## qmd command reference

| Command | Purpose |
|---|---|
| `qmd collection add <path> --name <n>` | Register a folder as a collection |
| `qmd collection list` / `show <n>` / `remove <n>` | List, inspect, deregister |
| `qmd update` | Re-scan collections for file changes |
| `qmd embed` | Generate vectors for new/changed chunks (incremental) |
| `qmd embed -f` | **Destructive:** clears and re-embeds everything — only on explicit request |
| `qmd status` | Index health, doc/vector counts, GPU info |
| `qmd query "<q>" -c <coll> --files -n 10` | Hybrid search with expansion + rerank |
| `qmd search "<q>" -c <coll> --files -n 10` | BM25 only (faster) |

Fully local after the initial model download. On Apple Silicon qmd uses Metal automatically (`qmd status` shows `GPU: metal (offloading: yes)`).
