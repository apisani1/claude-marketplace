---
name: second-brain
description: >
  Set up a new Obsidian knowledge base with the LLM Wiki pattern. Use when
  the user wants to create a second brain, initialize a vault, set up a
  personal knowledge base, or says "onboard". Guides through an interactive
  wizard to configure vault name, location, domain, current-state memory,
  critical alerts, agent support, git behavior, and tooling.
allowed-tools: Bash Read Write Glob Grep
---

# Second Brain — Onboarding Wizard

Set up a new Obsidian knowledge base using the LLM Wiki pattern. The LLM acts as librarian — reading raw sources, compiling them into a structured interlinked wiki, and maintaining it over time.

## Wizard Flow

Ask ONE question at a time. Each has a default the user can accept.

1. **Vault name** — "What would you like to name your knowledge base? This will be the folder name." Default: `vault`.
2. **Location** — "Where should I create it?" Default: `~/Documents/Claude/second-brain`. Resolve `~`; the vault path is `{location}/{vault-name}/`.
3. **Domain** — "What's this knowledge base about?" (e.g. "AI research", "competitive intelligence on fintech startups", "personal health and fitness"). Use it for a one-line domain description and 5-8 suggested tags.
4. **Current-state memory** — "Do facts in this domain change over time, so you'd want a short 'what is true now' view beside the full history? (e.g. health, active projects, finances, a job search)" Default: no. If yes, suggest 3-6 starter topic files for the domain (names + one-line descriptions) and let the user adjust.
5. **Critical alerts** — "Is there anything that must always be flagged whenever it comes up? (e.g. an allergy, a compliance constraint, a hard deadline)" Default: none. Rephrase each as "Whenever X comes up, flag Y".
6. **Agent config** — auto-detect the running agent and say: "I'm running in **[Agent]**, so I'll generate **[config file]**." Then ask: "Any other agents you'd like config files for? Claude Code, Codex, Cursor, Gemini CLI — or skip." Detection: Skill tool / `CLAUDE.md` convention → Claude Code; Codex environment → Codex; `.cursor/` exists → Cursor; `GEMINI.md` convention → Gemini CLI; unsure → ask.
7. **Git behavior** — "Should I commit automatically after each operation (ingest, update, lint…), or only when you ask?" Default: only when asked.
8. **Optional CLI tools** — "These extend what the LLM can do with your vault. All optional:"
   1. **summarize** — OCR + summarize scanned PDFs
   2. **qmd** — local semantic search for the wiki (helpful as it grows)
   3. **agent-browser** — browser automation for web research (skip if `web_fetch` is enough)
   4. **pandoc** — fast EPUB/DOCX/ODT/RTF/HTML → markdown converter (tiny install)
   5. **marker-pdf[full]** — high-fidelity converter for layout-heavy PDFs, EPUB, DOCX, PPTX, XLSX (~2 GB models on first run)

   "Install all, pick specific ones (e.g. '1, 4, 5'), or skip?"

## Post-Wizard: Scaffold the Vault

### 1. Create directory structure

```bash
bash <skill-directory>/scripts/onboarding.sh <vault-path>            # no memory
bash <skill-directory>/scripts/onboarding.sh <vault-path> --memory   # memory enabled
```

This creates `raw/`, `wiki/` (with `index.md` and `log.md`), `artifacts/`, `output/`, `scripts/check-tools.sh`, `.second-brain.yml`, and — with `--memory` — `memory/MEMORY.md`. It prints JSON including a `tools[]` status array.

### 2. Vault settings

Edit `<vault>/.second-brain.yml`: set `auto_commit: true` if the user chose automatic commits in step 7 (leave `false` otherwise). Keep `log_order: newest-first`.

### 3. Memory starter files (if enabled)

For each starter topic agreed in step 4, create `memory/<topic>.md`:

    ---
    name: <topic>
    description: <one line>
    updated: <date +%Y-%m-%dT%H:%M:%S>
    validated: never
    ---

    (empty — filled by ingest and update)

Add one line per file to `memory/MEMORY.md`: `- [Title](<topic>.md) — <description>`.

### 4. Generate agent config file(s)

| Agent       | Template         | Output File        | Output Location          |
| ----------- | ---------------- | ------------------ | ------------------------ |
| Claude Code | `claude-code.md` | `CLAUDE.md`        | Vault root               |
| Codex       | `codex.md`       | `AGENTS.md`        | Vault root               |
| Cursor      | `cursor.md`      | `second-brain.mdc` | `<vault>/.cursor/rules/` |
| Gemini CLI  | `gemini.md`      | `GEMINI.md`        | Vault root               |

Read each template from `<skill-directory>/references/agent-configs/` and replace:

- `{{VAULT_NAME}}`, `{{DOMAIN_DESCRIPTION}}`, `{{DOMAIN_TAGS}}` — from steps 1 and 3
- `{{CRITICAL_ALERTS}}` — `## Critical Alerts` plus one bullet per alert from step 5; remove the line if none
- `{{WIKI_SCHEMA}}` — `<skill-directory>/references/wiki-schema.md` from `## Architecture` onward
- `{{MEMORY_SCHEMA}}` — `<skill-directory>/references/memory-schema.md` from `## Memory` onward if memory is enabled; remove the line otherwise

Never copy schema rules anywhere else — the reference files are the single source of truth.

### 5. Log the setup

Add to `wiki/log.md` (right after the header — new vaults are newest-first):

```
## [YYYY-MM-DD] setup | Vault initialized
Created vault "<name>" for <domain description>. Memory: <enabled|off>. Agent configs: <files>.
```

### 6. Install CLI tools (if selected)

For each selected tool, check its `tools[]` entry from the onboarding JSON: `installed` → skip with a note; `missing` → run that entry's `install` command, then verify with `<tool> --version`.

**Tool Registry Policy:** install commands live only in `scripts/check-tools.sh` (the skill-bundle copy is the template; onboarding copies it to `<vault>/scripts/`). Never duplicate package-manager commands in skill prose.

- **marker** — verify with `marker_single --help`; warn that the first conversion downloads ~2 GB of models into `~/.cache/huggingface/`.
- **summarize** — also needs `uv`, then (skip any target that exists):
  - Copy `<skill-directory>/scripts/summarize-wrapper.sh` to `<vault>/scripts/summarize.sh` and `chmod +x` it
  - Create `<vault>/.env.example` and `<vault>/.env` containing `OPENAI_API_KEY=sk-...` (never overwrite an existing `.env`)
  - Tell the user to put their key in `.env`, and that OCR runs as `bash scripts/summarize.sh <pdf-path>` from the vault root.

### 7. Initialize git

```bash
git init
```

Create `.gitignore`:

```
# macOS
.DS_Store
**/.DS_Store

# Secrets (vault-local .env loaded by scripts/summarize.sh)
.env

# Binaries — kept on disk, not in git (clones and cloud sessions won't have them)
*.pdf
raw/assets/

# Obsidian workspace and config (machine-specific)
.obsidian/

# Private notes — never committed
notes/
```

Then make the initial commit (always — the user just created this repo, whatever `auto_commit` says):

```bash
git add .
git commit -m "✨ init: initialize <vault-name> vault"
```

If `git init` or `git commit` fail, report the error but continue.

### 8. Print summary

1. **What was created** — directory tree, config files, settings (`auto_commit`, memory on/off)
2. **Recommended** — install the Obsidian Web Clipper: https://chromewebstore.google.com/detail/obsidian-web-clipper/cnjifjpddelmedmihgijeibhnjfabmlf
3. **How to start** — open the vault in Obsidian, clip an article to `raw/`, then run `/second-brain-ingest`

## Skill Map

- `/second-brain` — initializes the vault, agent configs, settings, scripts and tooling
- `/second-brain-ingest` — turns files in `raw/` and `artifacts/` into wiki pages (and updates memory)
- `/second-brain-query` — answers questions from memory and the wiki
- `/second-brain-update` — records user-reported changes; `validate` marks memory as reviewed
- `/second-brain-artifact` — writes briefings, preparation notes and decision records to `artifacts/`
- `/second-brain-lint` — audits wiki (and memory) health; fixes only after approval
- `/second-brain-rag` — manages the optional qmd semantic-search index

## Reference Files

In `<skill-directory>/references/`:

- `wiki-schema.md` — canonical wiki rules (single source of truth for all agent configs)
- `memory-schema.md` — canonical rules for the optional `memory/` layer
- `tooling.md` — CLI tool details, registry policy, verification steps
- `agent-configs/{claude-code,codex,cursor,gemini}.md` — agent config templates
