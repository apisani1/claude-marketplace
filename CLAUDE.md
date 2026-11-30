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
.github/workflows/                # ci.yml, release.yml, claude.yml (@claude on issues/PRs)
.github/scripts/                  # the CI checks, standard-library Python
notes/                            # private dev notes — gitignored
```

## Adding or changing a plugin

- New plugin: create `plugins/<name>/.claude-plugin/plugin.json` and add an entry to
  `.claude-plugin/marketplace.json` with `"source": "./plugins/<name>"`. Add a row to the
  table above and to `README.md`.
- Bump the plugin's `version` in its `plugin.json` for any user-visible change, and note
  it in the plugin's `CHANGELOG.md` when it has one.
- Validate before committing (CI runs the same checks on every push to `main`):
  ```bash
  python3 .github/scripts/check_manifests.py      # JSON, sources, names, x.y.z versions
  python3 .github/scripts/check_syntax.py         # bash -n / ast.parse on every script; runs none
  python3 .github/scripts/check_versions.py origin/main HEAD   # bump + CHANGELOG entry
  claude plugin validate .
  ```
  `check_versions.py` exempts `CHANGELOG.md`, `CLAUDE.md`, `tests/` and `evals/` inside a
  plugin; any other change (README and examples included) needs a higher version and,
  when the plugin has a CHANGELOG, a `## [x.y.z] - date` (or `## x.y.z — date`) heading.
- Releases are automatic: after CI passes on `main`, `release.yml` creates a GitHub
  Release tagged `<plugin>-v<version>` for each plugin version with no tag yet, with that
  version's CHANGELOG section as notes. Don't create these tags by hand. The old
  `v1.0.0`/`v2.0.0` tags are vibe-coding's from before the marketplace.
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
