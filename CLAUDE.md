# CLAUDE.md — claude-marketplace

Repo-specific guidance for Claude Code working in this repository. This **overrides**
global defaults where they conflict (notably: no `make pre-commit` here).

## What this repo is

The **`apisani1` Claude Code plugin marketplace** (GitHub `apisani1/claude-marketplace`).
Each plugin lives in its own folder under `plugins/` and has its own `CLAUDE.md` with
plugin-specific rules — read it before editing that plugin.

| Plugin | Folder | What it is |
|---|---|---|
| `vibe-coding` | `plugins/vibe-coding/` | Full-lifecycle AI-agent software building (skill, `/vibe` command, 5 sub-agents) |
| `second-brain` | `plugins/second-brain/` | LLM-maintained Obsidian knowledge base (7 interoperating skills) |
| `impact-check` | `plugins/impact-check/` | Mod (hooks module): previews risky shell commands, one approval, secret-file block. Apache-2.0 |

## Layout

```
.claude-plugin/marketplace.json   # marketplace manifest: name "apisani1", one entry per plugin
plugins/<name>/
  .claude-plugin/plugin.json      # plugin manifest (name, version, description, …)
  skills/ agents/ commands/       # components, auto-discovered by Claude Code
  hooks/hooks.json                # a mod's hooks module (impact-check)
  README.md CHANGELOG.md CLAUDE.md
README.md                         # marketplace overview + install commands
notes/                            # private dev notes — gitignored
```

## Adding or changing a plugin

- New plugin: create `plugins/<name>/.claude-plugin/plugin.json` and add an entry to
  `.claude-plugin/marketplace.json` with `"source": "./plugins/<name>"`. Add a row to the
  table above and to `README.md`.
- Bump the plugin's `version` in its `plugin.json` for any user-visible change, and note
  it in the plugin's `CHANGELOG.md` when it has one.
- Validate: `python3 -m json.tool .claude-plugin/marketplace.json` and each
  `plugins/*/.claude-plugin/plugin.json`; every `source` directory must contain
  `.claude-plugin/plugin.json`.
- The owner also uses these skills directly: `~/.claude/{skills,agents,commands}` hold
  **symlinks into `plugins/`**. Renaming or moving a skill, agent or command breaks
  those links — repoint them (`ln -sfn`) in the same change.

## No build toolchain — pre-commit is NOT needed

This is a **documentation-and-config repo**: Markdown instructions, JSON manifests and a
few small standard-library-only scripts. There is no package, no dependencies, and no
lint/format/test toolchain.

- **Do not run `make pre-commit` / `make check`** — there is no Makefile.
- Keep commits atomic and use the emoji conventional-commit format, scoped to the plugin
  when it touches one (e.g. `✨ feat(second-brain): …`, `📝 docs(vibe-coding): …`).
- **Only commit or push when explicitly asked.** `main` is the working branch.

See @./notes for additional development ideas
