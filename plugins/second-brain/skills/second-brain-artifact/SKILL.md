---
name: second-brain-artifact
description: >
  Write a document for the user from their knowledge base — a briefing or
  preparation note for a meeting, call or decision; an outcome or decision
  record afterwards; a plan; or a summary for someone else — saved to
  artifacts/ with the vault's naming pattern. Use when the user says
  "prepare me for…", "brief me on…", "write up the outcome of…", "make a
  summary for X", "draft a plan for…", or "save this as an artifact".
allowed-tools: Bash Read Write Edit Glob Grep
---

# Second Brain — Artifact

Artifacts are point-in-time documents built from memory and the wiki. They live in `artifacts/` (not `raw/`, not `output/`), are never overwritten, and can later be ingested as wiki sources. Read the vault's agent config first if it is not in context (schema, settings, **Critical Alerts**). Older vaults without `artifacts/`: create it.

## 1. Gather

1. If `[ -d memory ]`, read `memory/MEMORY.md` and the memory files for the topic.
2. Read `wiki/index.md`, then the relevant entity, concept and synthesis pages, and the newest source pages on the topic (with RAG, search as `/second-brain-query` does).
3. Note anything unvalidated (memory `updated:` later than `validated:`) or user-reported, and say so in the document where it matters.

## 2. Write

- **Format:** markdown by default. Use another format only when the content needs it (charts, trends) — never just to look fancier.
- **Filename:** the `artifact_name` pattern from `.second-brain.yml` (missing → `YYMMDD_<Title_With_Underscores>`), where `YYMMDD` is today — the date the document is written, not the date of the event. Put the event date in the title when there is one, e.g. `260428_Preparation_for_Board_Meeting_on_May_2_2026.md`. If the agent config defines domain-specific naming, follow it.
- **Never overwrite** an existing artifact — write a new dated file instead.

Shapes by type:

| Type | Contents |
|---|---|
| **Briefing / preparation** | purpose; what changed since last time (with values and dates); open questions, prioritized; what to bring or decide; applicable Critical Alerts |
| **Outcome / decision record** | written from the user's account — decisions, changes (with dates), actions and owners, next steps, open questions; marked as user-reported |
| **Plan** | goal, steps with dates, dependencies, risks |
| **Summary for someone else** | the essentials the reader needs, in the order they need them; sources cited |

Cite the wiki pages the document draws on.

## 3. Follow through

- An **outcome or decision record** usually changes what is currently true: offer `/second-brain-ingest` on it, which updates the wiki (and memory) together.
- A **briefing or plan** normally changes nothing; if writing it surfaced new facts, offer `/second-brain-update`.
- Log per `log_order` in `.second-brain.yml` (`newest-first` → right after the header block; missing or `oldest-first` → at the end): `## [YYYY-MM-DD] artifact | <title>` — one line naming the file.
- Commit per `auto_commit` (missing → `false`): `true` and inside a git repo → `git add artifacts/ wiki/log.md` and `git commit -m "📝 artifact: <title>"`; otherwise commit only when the user asks. Never push unless asked.
