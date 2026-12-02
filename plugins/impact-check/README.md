# impact-check

A Claude Code **mod** (a plugin with a hooks module) with two jobs:

1. **Impact preview.** When Claude runs a risky shell command, impact-check holds it,
   works out what it would change, and opens a pane with **Proceed** and **Cancel**.
   Proceed also counts as the permission approval, so you're asked once, not twice.
2. **Secret-file block.** Claude's file tools can't read SSH keys, cloud credentials,
   `.env` files or token stores, and `/impact-check secrets sandbox apply` keeps
   sandboxed Bash out of them too.

Derived from Anthropic's *Blast Radius* 0.1.0 playground mod (Apache-2.0); see
[NOTICE](NOTICE).

## Install

```
/plugin marketplace add apisani1/claude-marketplace
/plugin install impact-check@apisani1
```

If you also have Blast Radius installed, keep it disabled: both would hold the same
commands.

## 1. Impact preview

| Command | What the pane shows |
|---|---|
| `rm -r`, `rm -f`, `rm -rf` | The files it would delete, with count and total size. Globs and `~` are expanded. |
| `git reset --hard` | Files with uncommitted changes, and `git diff --shortstat`. |
| `git checkout .`, `git restore .` | Files with unstaged changes. |
| `git clean …` | Untracked paths it would remove, from `git clean -n` with the same flags. |
| `git push --force` / `-f` / `--force-with-lease` / `+ref` | Commits on the remote branch your HEAD doesn't have. |
| `manage.py migrate`, `db:migrate`, `alembic upgrade`, `prisma migrate` (also via `uv run …`), `make migrate`, `npm run migrate` | Pending migrations, from the tool's own status command — only when your rules already allow the command, since listing them runs the project's code. Otherwise "not measured". |
| `> file`, `2> file`, `&> file`, `>\| file` | The existing files that would be replaced, with sizes. |
| `mv`, `cp` onto existing files (not `-n`) | The existing destinations that would be replaced. |
| `sed -i` | A diff from a dry run of the same `sed` without `-i`. Only plain scripts are dry-run: `s///` (flags `g p i I m M` and digits), `y///`, `d` and `p`, with addresses. Anything else (`w`, `e`, `r`, a script file, …) is "not measured". The dry run runs from an empty temp folder, with `--sandbox` on GNU sed. |
| `chmod` | Current mode → new mode for each path (`-R` included). |

- **Nothing to change, no pane.** If the dry run shows nothing would change (no file
  matches the `rm`, a `>` creates a new file, `sed` changes nothing, `chmod` already
  matches), the command goes to your normal rules as if impact-check weren't there.
  Creating new files is never held.
- **Several risks on one line** (`echo x > a && rm -rf b`) are shown together.
- `cd dir &&`, `pushd`/`popd` and `git -C dir` are followed, and here-document bodies
  aren't read as commands.
- The pane shows the **whole command**, wrapped (past 4000 characters it says how much
  more there is).
- **Measuring runs nothing from the project before you approve**, except as noted for
  migrations. Git runs without system or global config, with the repository's
  fsmonitor, hooks, pager and external diff turned off, every filter driver it
  defines replaced by `cat`, and submodules left alone; force-push refs that could read
  as options aren't measured.

### How it works with your permission rules

impact-check asks Claude Code for its real verdict on the command (`$.tool.check`,
which applies all your settings files, rule precedence and wildcards) before it opens
the pane:

| Verdict | What happens |
|---|---|
| **ask** | The pane opens. **Proceed is the approval**, and the normal prompt is skipped, when every part of the command the pane doesn't show is allowed by your rules on its own, and the line has nothing the simple splitter could misread: no `$( )`, backticks, `<( )`/`>( )`, here-document, background `&`, `\|&`, separator inside quotes or after a backslash, and nothing the shell would expand that the dry run measured literally (`$VARIABLES`, `{a,b}` braces even with quotes inside, `~user`, `~+`, `~-`, `~1`). Otherwise the pane says so and the normal prompt follows Proceed. |
| **allow** | Still held when it's a covered kind, e.g. `git checkout .` or `uv run … migrate`. |
| **deny** | Refused by Claude Code; no pane. |
| ask, but not a covered kind (`curl`, `brew`, …) | The normal permission prompt. |

Cancel is focused when the pane opens, so Enter refuses. An error while holding, an
interrupt, or 10 minutes without an answer also refuses.

### Auto mode

`/impact-check auto <setting>` decides what happens in **auto mode** (other modes always
hold). Remembered across sessions.

| Setting | In auto mode |
|---|---|
| `always` (default) | Hold every covered command. |
| `irreversible` | Hold only what can't be undone: `rm`, `git clean`, `git reset --hard`, force pushes, `git checkout .`/`git restore .`, and overwrites (`>` redirects, `cp`, `mv`). The classifier decides the rest (`sed -i`, `chmod`, migrations). |
| `defer` | Hold nothing; the classifier decides. |

The mode is read from Claude Code's hook events, so after you switch modes it applies
from your next prompt.

## 2. Secret-file block

Blocked by default:

- `~/.ssh`
- `~/.aws`, `~/.config/gcloud`, `~/.azure`
- `**/.env`, `**/.env.*`
- `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`

Always readable: `.env.example`, `.env.sample`, `.env.template`,
`~/.config/gh/hosts.yml` (so `gh` keeps working).

Two layers:

- **Claude's file tools** (Read, Grep, Glob) are refused on those paths, as written or
  through a symlink. Grep is also refused when its search folder (as written or
  resolved) contains or sits inside a secret folder (`~`, `/`, `~/.config`, `~/.ssh/x`).
  With no file filter it runs with the secret names excluded (`!{.env,.env.*}`). With a
  file filter, the filter must be a plain name glob (no `!`, `[ ]`, `/` or `**`) that
  matches none of the secret-named files actually under the folder. Immediate.
- **Sandboxed Bash**: Claude Code builds the sandbox from each settings file on its
  own, so a mod can't add read limits on the fly: the paths have to be in a settings
  file. `/impact-check secrets sandbox` shows which secret paths are missing from
  `sandbox.filesystem.denyRead` (and which exemptions from `allowRead`) in your user
  `settings.json` (`~/.claude/settings.json`, or under `CLAUDE_CONFIG_DIR`);
  `/impact-check secrets sandbox apply` adds them. Nothing else in the file changes,
  and to undo you delete the entries. A relative path in `settings.json` is read from
  `~/.claude`, so the `**/` globs (`**/.env`, …) are written as `/**/.env` to match in
  every folder. That spelling is used on macOS only: on Linux the sandbox expands a glob
  by walking every folder under it, so there the `.env` patterns are left out of the
  sandbox (Claude's file tools still refuse them). `apply` also replaces the relative
  `**/` entries 0.1.8 wrote, which only covered files under `~/.claude`. A path you add or remove later with the commands
  below changes only the file-tool layer until you run `sandbox apply` again or edit
  the file. To check: `ls ~/.ssh` in a new session fails with "Operation not
  permitted".

| Command | Effect |
|---|---|
| `/impact-check secrets` | Show the lists. |
| `/impact-check secrets add <path>` | Add a path or glob (remembered across sessions). Relative paths are made absolute. |
| `/impact-check secrets remove <path>` | Remove a path you added (defaults can't be removed). |
| `/impact-check secrets off` / `on` | Turn the file-tool block off or on **for this session**. A new session (or a reload of the mod) turns it back on. Sandbox entries in `settings.json` stay in force. |
| `/impact-check secrets sandbox` | Show the sandbox entries your `settings.json` is missing. |
| `/impact-check secrets sandbox apply` | Add them to your user `settings.json`. |

`/impact-check` alone shows all settings, including whether your `settings.json`
already keeps sandboxed Bash away from every secret path.

## Limits

- **A safety net, not a permission system.** If the mod is disabled or fails to load,
  both the preview and the secret block are gone. Use permission rules for hard limits.
- Commands are read from their text. A command built in a variable, a script, or
  `python -c "…"` isn't recognised. Splitting on `&&`, `;` and `|` ignores quoting.
- The sandbox layer only covers sandboxed Bash: commands in `sandbox.excludedCommands`
  or run with the sandbox turned off aren't limited. With the sandbox disabled, only the
  file-tool layer applies (`/impact-check` says so).
- Grep inside a project skips secret names by an exclude filter, which also skips
  `.env.example` (Read still opens it). Glob only lists names, so it's checked on its
  search root alone.
- Git measuring defuses the config keys and filter drivers known to run programs
  (tested with a real repository). Git has many settings; treat measuring a repository
  you don't trust as reduced risk, not none.
- A Grep file filter is checked against the secret files present when it runs.
- In auto mode, Proceed approves the call directly; the classifier isn't asked.

## Development

```bash
node --test plugins/impact-check/tests/*.node-test.mjs   # parsing, matching, dry-run scripts
claude plugin test plugins/impact-check                  # engine-level hooks
claude plugin validate plugins/impact-check
```
