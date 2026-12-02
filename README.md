# claude-marketplace

Antonio Pisani's [Claude Code](https://claude.com/claude-code) plugins, published as the **`apisani1`** plugin marketplace.

## Quick start

Add the marketplace once, then install the plugins you want:

```
/plugin marketplace add apisani1/claude-marketplace
/plugin install vibe-coding@apisani1
/plugin install second-brain@apisani1
/plugin install impact-check@apisani1
```

Run `/plugin marketplace update apisani1` later to pick up new versions.

## Plugins

| Plugin | Version | Contents | What it does |
|---|---|---|---|
| [vibe-coding](plugins/vibe-coding/) | 2.0.1 | 1 skill, `/vibe` command, 5 sub-agents | Full-lifecycle AI-agent software building |
| [second-brain](plugins/second-brain/) | 1.0.1 | 7 skills | LLM-maintained Obsidian knowledge base |
| [impact-check](plugins/impact-check/) | 0.1.8 | 1 hooks module (mod), `/impact-check` command | Previews risky shell commands before they run; blocks secret-file reads |

### vibe-coding

Manages building software with AI agents from idea to review. The pipeline is `define → design → plan → build → verify → review`, with `ask` (read-only investigation) and `env` (persist project commands) available at any point.

- **Checkpointed builds:** each scope needs explicit approval. An opt-in autopilot (`--auto`) has the `vibe-overseer` agent approve checkpoints instead.
- **Specialist sub-agents** (all read-only): architect, test designer, code reviewer, security auditor and overseer.
- **Committed artifacts:** spec, design, plan and reports live in the target repo's `vibe/` folder.
- **Headless review:** `/vibe review --ci --json` for CI.

Commands are namespaced under the plugin: `/vibe-coding:vibe <mode>`. See the [plugin README](plugins/vibe-coding/README.md).

### second-brain

Implements the LLM Wiki pattern. Claude acts as librarian: it turns immutable sources in `raw/` into an interlinked Obsidian wiki and keeps it healthy.

| Skill | Role |
|---|---|
| `second-brain` | Onboarding wizard: scaffolds the vault, agent configs (Claude Code, Codex, Cursor, Gemini CLI) and optional tools |
| `second-brain-ingest` | Turns articles, PDFs, EPUB, DOCX and more into source, entity and concept pages |
| `second-brain-query` | Answers questions from the wiki, citing its pages |
| `second-brain-update` | Records changes you report that have no document; `validate` marks memory as reviewed |
| `second-brain-artifact` | Writes briefings, outcome records and plans that can be ingested later |
| `second-brain-lint` | Health check: broken links, contradictions, stale claims, orphans, memory drift |
| `second-brain-rag` | Optional local semantic search with [qmd](https://github.com/tobi/qmd) |

Optional features:

- **Current-state memory:** a short "what is true now" view with review timestamps.
- **Critical alerts:** rules to flag whenever they come up.
- **Commit setting:** commits only when you ask unless the vault sets `auto_commit: true`.

Under a plugin install the skills are `/second-brain:second-brain-ingest` and so on. See the [plugin README](plugins/second-brain/README.md).

### impact-check

A mod (a plugin with a hooks module) that holds a risky shell command, works out what it would change, and asks you to **Proceed** or **Cancel**.

- **Covered:** `rm -r/-f`, `git reset --hard`, `git checkout .`/`restore .`, `git clean`, force pushes, migrations, overwrites by `>`/`mv`/`cp`, `sed -i` (as a dry-run diff) and `chmod`. No pane when the dry run shows nothing would change.
- **One approval:** for commands your permission rules would ask about, Proceed is the approval. Allowed-but-risky commands are still held; denied ones get no pane.
- **Auto mode:** `/impact-check auto always|irreversible|defer`.
- **Secret files:** Read, Grep and Glob can't read `~/.ssh`, cloud credentials, `.env` files or token stores; `/impact-check secrets sandbox apply` adds the same paths to your `settings.json` sandbox limits so sandboxed Bash can't either; `/impact-check secrets add|remove|off`.

Derived from Anthropic's Blast Radius mod, Apache-2.0. See the [plugin README](plugins/impact-check/README.md).

## Using the skills without the plugin system

Every plugin also works as a manual install. Copy or symlink its components into `~/.claude/`: `skills/<name>/` to `~/.claude/skills/`, `agents/*.md` to `~/.claude/agents/`, and `commands/*.md` to `~/.claude/commands/`. Symlinks into a clone of this repo keep you current with `git pull`. Manual installs are invoked without the plugin prefix (`/vibe`, `/second-brain-ingest`). Each plugin README lists exactly what to link. impact-check is a mod, so it has no skills to link: install it as a plugin, or load the folder with `claude --plugin-dir plugins/impact-check`.

## Repository layout

```
.claude-plugin/marketplace.json   # marketplace manifest ("apisani1"), one entry per plugin
plugins/
  vibe-coding/                    # .claude-plugin/plugin.json, skills/, agents/, commands/, evals/, examples/
  second-brain/                   # .claude-plugin/plugin.json, skills/
  impact-check/                   # .claude-plugin/plugin.json, hooks/ (mod), tests/
```

Each plugin keeps its own README, version and (where present) CHANGELOG. To add a plugin, create `plugins/<name>/.claude-plugin/plugin.json` and add an entry with `"source": "./plugins/<name>"` to `marketplace.json`. Then check it with `claude plugin validate .`.

### CI and releases

Every push to `main` and every pull request runs [CI](.github/workflows/ci.yml):

- **Manifests:** `marketplace.json` and every `plugin.json` parse, every source has a manifest whose name matches, and every plugin is listed.
- **Script syntax:** every tracked shell script (`bash -n`) and Python file (`ast.parse`) is syntax-checked. Nothing is run.
- **`claude plugin validate .`**
- **Version bumps:** a plugin whose files changed must have a higher `version` and, if it has a CHANGELOG, an entry for it. `CHANGELOG.md`, `CLAUDE.md`, `tests/` and `evals/` don't count as changes.

When CI passes on `main`, [Release](.github/workflows/release.yml) creates a GitHub Release for each new plugin version, tagged `<plugin>-v<version>` (for example `impact-check-v0.1.5`), with that version's CHANGELOG section as its notes. Releases are for people reading the history: Claude Code installs and updates plugins from the git repository, not from releases.

## Upgrading from `apisani1/vibe-coding`

This repo was previously `apisani1/vibe-coding`, a single-plugin marketplace named `apisani1-vibe-coding`. If you added that marketplace, remove it and add this one:

```
/plugin marketplace remove apisani1-vibe-coding
/plugin marketplace add apisani1/claude-marketplace
/plugin install vibe-coding@apisani1
```

## License

MIT — see [LICENSE](LICENSE), except impact-check, which is Apache-2.0 (see its [LICENSE](plugins/impact-check/LICENSE) and [NOTICE](plugins/impact-check/NOTICE)).
