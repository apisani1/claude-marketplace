# Memory Schema

Canonical rules for the optional current-state layer. Onboarding inserts everything from the Memory heading below onward into the agent config via the memory-schema placeholder — only when the vault enables memory. Skills check `[ -d memory ]` to decide whether these rules apply.

## Memory

`memory/` is the short, current-state view — what is true *now* — beside the wiki, which holds history, provenance and cross-links. Read the relevant memory files before answering a question about the current state; do not rely on conversation context alone.

### Files

- `memory/MEMORY.md` — index: one line per memory file (`- [Title](file.md) — what it holds`).
- One file per topic (e.g. current projects, active commitments, contacts, latest metrics). Keep each short: the latest value plus the trend, not the full history — the wiki keeps the history.

### Frontmatter

    ---
    name: topic-name
    description: one line saying what this file holds
    updated: YYYY-MM-DDTHH:MM:SS      # last content change (local time)
    validated: YYYY-MM-DDTHH:MM:SS    # last time the user reviewed and approved it (or: never)
    ---

- **If `updated` is later than `validated` (or `validated` is `never`), the file holds unreviewed changes.** Say so rather than presenting the content as confirmed.
- Set `updated:` on every content change, using `date +%Y-%m-%dT%H:%M:%S`.
- Change `validated:` **only** through `/second-brain-update validate`, after the user explicitly confirms they reviewed the file. Never as a side effect of ingest, update or lint — even when the user approved the change in the session.
- Both carry a local time to the second, so a change made right after a review still shows as unreviewed. Shorter values (date-only, or minutes only) still compare correctly: they sort before any later time with the same prefix.

### One system, two views

- **Every current-state change goes into `memory/` and `wiki/` in the same pass** (and the same commit).
- **User-reported facts** are labeled `user-reported YYYY-MM-DD` in both places.
- Mark superseded statements; never leave two "current" claims.
- **If memory and the wiki disagree, that is a bug.** Validated memory wins on current fact — tell the user and fix the stale side (`/second-brain-lint` finds these).
- `memory/` is not a source to ingest; it is written alongside the wiki. Wiki pages may still cite a memory file in `sources:` (`"memory/<file>.md"`).
