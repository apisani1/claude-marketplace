# vibe-coding

A Claude Code skill that manages the **full lifecycle of building software with AI
agents** — research, spec definition, design, planning, checkpointed implementation
(including approved autonomous "autopilot" runs), verification, and review.

It ships as one skill (`vibe-coding`), a `/vibe` slash command, and five read-only
specialist sub-agents (`vibe-architect`, `vibe-test-designer`, `vibe-code-reviewer`,
`vibe-security-auditor`, `vibe-overseer`) that the skill dispatches when installed.

![vibe-coding workflow: ask and env feed into the define → design → plan → approval → build → verify → review pipeline, with read-only specialist sub-agents](vibe-coding.png)

## Pipeline

```
define → design → plan → build → verify → review
```

`ask` (read-only investigation) and `env` (persist project commands into CLAUDE.md) are
available at any point. Modes are a soft pipeline: each names the next mode; you can
enter at any stage.

All runtime artifacts live in **the target repo's** `vibe/` folder, never in your home
directory — they belong next to the code they describe, and are meant to be committed:

```
vibe/
  STATUS.md        # where the project stands and what comes next
  state.json       # the same, machine-readable (incl. build progress)
  spec.md  design.md  decisions.md  plan.md  checklist.md  verification-plan.md  build-log.md
  runs/<UTC-timestamp>-<mode>/   # one per run: reports, findings.json, summary,
                                 # and prior/ snapshots of any doc the run replaced
```

The current spec, design, and plan are always at the same path; every revision and
every verify/review report stays in `runs/`. The skill never adds `vibe/` to your
`.gitignore` (or edits it for this) — if your ignore rules exclude it, `STATUS.md` says so.

## Install

### Option A — as a plugin (recommended)

```
/plugin marketplace add apisani1/claude-marketplace
/plugin install vibe-coding@apisani1
```

The plugin bundles the skill, command, and all five agents together, namespaced under
`vibe-coding`. Invoke the command as `/vibe-coding:vibe <mode>` (natural-language
triggering — "vibe code this", "write a spec first", "review what we built" — works
the same as with a manual install).

### Option B — manual install

Copy (or symlink) the three component groups from `plugins/vibe-coding/` in this repo into your Claude Code config. Use `~/.claude/` for a
user-global install (available in every project) or `<project>/.claude/` to scope it to
one project.

| Component | Copy to |
|---|---|
| `skills/vibe-coding/` | `~/.claude/skills/vibe-coding/` |
| `agents/*.md` | `~/.claude/agents/` |
| `commands/vibe.md` | `~/.claude/commands/vibe.md` |

Install all three together — the skill dispatches the agents by name and `/vibe` is the
command entrypoint; copying only the skill degrades sub-agent orchestration to the
inline fallback. With a manual install the command is the bare `/vibe <mode>`.

> The skill discovers its agents at runtime and dispatches each by the correct
> registered name automatically — bare (`vibe-architect`) for a manual install,
> namespaced (`vibe-coding:vibe-architect`) under a plugin — so the same files work
> both ways with no edits.

## Usage

```
/vibe define              # interview + write spec.md for a new or existing target
/vibe design              # architecture from the spec, critiqued by vibe-architect
/vibe plan ~/code/myproj  # risk-ordered checkpoint plan + verification plan
/vibe build               # checkpointed implementation (explicit approval per scope)
/vibe build --auto        # autopilot: vibe-overseer approves each checkpoint (opt-in)
/vibe verify              # run the verification plan, write verify-report.md
/vibe review --ci --json  # headless review: findings.json to stdout, CI exit codes
/vibe ask "why …?"        # read-only investigation, writes nothing
/vibe env                 # persist this repo's build/test/lint commands into CLAUDE.md
```

Per-agent model overrides can be set in the target repo's
`.claude/vibe-coding.local.md` (YAML frontmatter `models:` map plus
`auto_max_checkpoints`). For example:

```
---
models:
  vibe-architect: opus
  vibe-test-designer: haiku
auto_max_checkpoints: 10
---
```

### Preference profile

When you start a **bare** greenfield project (an empty directory), there are no repo
conventions for the skill to detect, so it consults a **user-scoped preference profile** —
set up once, never copied per repo:

```
~/.claude/vibe-coding/profile/
├── preferences.md   # frontmatter (uv, black/119, isort, pytest, mypy, …) + style prose
└── assets/          # .editorconfig, .gitignore, .pre-commit-config.yaml, .vscode/…
```

Bootstrap it by copying the shipped example:

```
cp -r plugins/vibe-coding/skills/vibe-coding/assets/profile-example ~/.claude/vibe-coding/profile
```

It is applied two ways, both approval-gated: automatically as `build`'s first checkpoint,
or on demand via `/vibe env`. Project files like `pyproject.toml` are synthesized from
your preferences — or, if you add a partial `pyproject.toml` of your own to `assets/`,
your hand-written `[tool.*]` sections are kept as the base and only the missing
`[project]` metadata is filled in around them.

**Your files are never overwritten.** Where a profile asset collides with a file you
already have, it merges rather than clobbering: `.gitignore` gains only the patterns it
lacks, under a marker comment; JSON/YAML/INI configs gain only the keys they lack and
**your existing values always win**; anything that can't be merged safely is shown to you
instead of being dropped. Editor/OS cruft that drifts into `assets/` (`.DS_Store`, …) is
skipped, not copied.

**Bare vs. scaffolded/existing.** The two halves of the profile are gated differently.
Tool choices are bare-greenfield-only — a scaffolded repo's generator config *is* the
detected tooling and the profile never overrides it, so a repo pinning `line-length = 88`
keeps 88 even though your profile says 119. Assets are more permissive: ask via
`/vibe env` and it will seed the *missing* ones into any repo, filling gaps only, never
restyling what the repo already has.

## Acknowledgments

This project was inspired by:

- **Islem Maboud's** [Agentic Engineering Skills](https://github.com/ipenywis/skills) for
  building better and faster with coding agents, inspired by the workflow Andrej Karpathy
  uses to build quality software faster and more reliably with AI agents.
- **Forrest Chang's** [LLM behavioral skill](https://github.com/multica-ai/andrej-karpathy-skills),
  inspired by Andrej Karpathy's Claude Code programming guidelines.
- **Arjan Egges's** [7-step Software Design Guide](https://www.arjancodes.com/designguide/).

We thank the original authors for their contributions and ideas.

## License

MIT — see [LICENSE](../../LICENSE).
