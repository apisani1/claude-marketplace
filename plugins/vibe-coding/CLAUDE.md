# CLAUDE.md — vibe-coding

Plugin-specific guidance for `plugins/vibe-coding/` in the `claude-marketplace` repo.
Repo-wide rules (no `make pre-commit`, commit conventions, branch) are in the root
`CLAUDE.md`. Paths below are relative to `plugins/vibe-coding/`.

## What this plugin is

The **`vibe-coding` Claude Code plugin** — a skill that manages the
full lifecycle of building software with AI agents (spec → design → plan → build →
verify → review, plus `ask` and `env`). It ships the skill, a `/vibe` command, and five
read-only specialist sub-agents. See `README.md` for install/usage and `SKILL.md` for
the orchestrator design.

Its only code is two small **standard-library-only** Python helper scripts
(`skills/vibe-coding/scripts/{new_run_dir,probe_subagents}.py`).

## Plugin layout

```
.claude-plugin/plugin.json   # plugin manifest (the marketplace manifest is at the repo root)
skills/vibe-coding/     # the skill: SKILL.md, references/, scripts/, evals/
agents/                # 5 vibe-* sub-agents (read-only tools, fenced-JSON contract)
commands/vibe.md       # /vibe <mode> [target] [--ci] [--json] [--auto]
README.md              # install + usage + acknowledgments
vibe-coding.png        # workflow diagram used in the README
evals/                 # `claude plugin eval` suite (16 cases); results/ is gitignored
examples/              # example target repo produced with the skill
skills/vibe-coding-workspace/   # eval/dev workspace — gitignored, not shipped
```

## Testing changes (no deps required)

- **Python scripts:** run with **`python3`** (bare `python` may be 2.7 on macOS and will
  fail). They take `--repo <path>`; no install step.
- **Probe dispatch naming** (`probe_subagents.py`): emits a per-agent `invoke_name` —
  bare for user/project installs, `vibe-coding:<agent>` under a plugin (detected via
  `.claude-plugin/plugin.json` beside the skill-adjacent `agents/` dir). When changing
  it, re-check: project scope → bare; skill-adjacent + manifest → namespaced;
  malformed/absent manifest → bare; absent agent → `invoke_name: null`.
- **JSON manifests:** `python3 -m json.tool .claude-plugin/plugin.json` (and the root
  `../../.claude-plugin/marketplace.json`) to validate.
- **Agents:** validate with plugin-dev's
  `skills/agent-development/scripts/validate-agent.sh <agent>.md`.
- **Consistency:** the skill dispatches sub-agents by the probe's `invoke_name` — never a
  hardcoded name. Keep `SKILL.md`, `references/schemas.md`, and `references/modes.md`
  aligned on that rule and on the findings.json category allow-list.

## Editing conventions

- Reference docs use progressive disclosure: keep `SKILL.md` lean and push detail into
  `references/*.md`. Match the existing terse, imperative style.
- Runtime artifacts the skill produces always live under the **target** repo's `vibe/`
  (current docs at stable paths + `vibe/runs/<UTC-ts>-<mode>/` history), never under
  `.claude/` (headless sessions can't write there), in this repo, or the user's home.

## Sources

Built on / inspired by Islem Maboud's Agentic Engineering Skills, Forrest Chang's LLM
behavioral skill (Karpathy's Claude Code guidelines), and Arjan Egges's 7-step Software
Design Guide. Full credits in `README.md`.