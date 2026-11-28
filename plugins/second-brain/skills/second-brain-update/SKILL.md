---
name: second-brain-update
description: >
  Record a change the user reports that has no source document — something
  started, stopped, moved or was decided, a new date, a correction, a
  verbal instruction — in the wiki and the current-state memory together.
  Also marks memory files as reviewed ("validate") once the user confirms.
  Use when the user says "I started/stopped…", "X changed to Y", "that
  moved to…", "record this", "update my wiki/memory", "correct this",
  "mark it validated", or "/second-brain-update validate".
allowed-tools: Bash Read Write Edit Glob Grep
---

# Second Brain — Update (user-reported changes) and Validate

Two operations. Read the vault's agent config first if it is not in context (schema, settings, **Critical Alerts**). A change that arrives as a document belongs to `/second-brain-ingest` instead.

## A. Record a user-reported change

1. **Understand it.** Restate the change and fill the gaps that matter (what, how much, since when, who decided, why). Record approximate dates as approximate (`~2026-10-15`). Ask only what you can't infer.
2. **Find every place it touches.** Read `wiki/index.md` (and `memory/MEMORY.md` if `[ -d memory ]`), then search:
   ```bash
   grep -rn -i "<key term>" wiki memory --include='*.md' 2>/dev/null | grep -v '^wiki/log.md'
   ```
   Typical targets: the memory file for the topic, the entity and concept pages involved, synthesis pages that state the old value.
3. **Check knock-on effects** and mention them: dependent items, dates or plans the change invalidates, and any **Critical Alert** it triggers.
4. **Edit wiki and memory together:**
   - label the fact **`user-reported YYYY-MM-DD`** (today) in both places;
   - replace or strike superseded "current" statements — never leave two current claims;
   - wiki: bump `updated:` on every page edited; create a page only for a genuinely new topic (then add its index line);
   - memory: set `updated:` to `date +%Y-%m-%dT%H:%M:%S`; **never touch `validated:`**; refresh the `MEMORY.md` line if the summary changed.
5. **Log** per `log_order` in `.second-brain.yml` (`newest-first` → right after the header block; missing or `oldest-first` → at the end):

       ## [YYYY-MM-DD] update | <short title>
       User-reported: <the change>. Pages: [[page-a|Page A]], [[page-b|Page B]]. Memory: <files, or none>.

6. **Report** what changed and where. If memory changed, remind the user those files are unreviewed until they validate them.
7. **Commit** per `auto_commit` (`grep -s '^auto_commit:' .second-brain.yml`; missing → `false`): `true` and inside a git repo → `git add wiki/` (plus `memory/` if present) and `git commit -m "🔧 update: <title>"`; otherwise commit only when the user asks. Never push unless asked.

## B. Validate (`/second-brain-update validate [files]`) — memory vaults only

Only after the user explicitly says they have reviewed the changes. No `memory/` directory → explain there is nothing to validate.

1. Show the unreviewed files:
   ```bash
   for f in memory/*.md; do u=$(grep -m1 '^updated:' "$f" | awk '{print $2}'); v=$(grep -m1 '^validated:' "$f" | awk '{print $2}'); [[ -n "$u" && ( "$v" == never || "$u" > "$v" ) ]] && echo "$f  updated $u  validated $v"; done
   ```
2. If the user named files, validate those; otherwise confirm the list with them.
3. Validate only content the user has actually seen — if a file changed after they reviewed it, show them the change first.
4. Set `validated:` to `date +%Y-%m-%dT%H:%M:%S` on those files. Nothing else changes.
5. Commit per `auto_commit`: `🩺 memory: validate <files>`.
