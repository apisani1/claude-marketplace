// Copyright 2026 Anthropic PBC
// Copyright 2026 Antonio Pisani
// SPDX-License-Identifier: Apache-2.0
//
// impact-check: shows what a risky shell command would change before it runs,
// and blocks reads of secret files.
//
// Derived from Anthropic's "Blast Radius" 0.1.0 playground mod. Changes from it:
// several risks per command line; new measured kinds (overwrites by redirect,
// mv and cp; sed -i as a diff; chmod); a pass when the dry run shows nothing
// would change; the pane's Proceed doubling as the permission approval; an
// auto-mode setting; a secret-file read block; and the /impact-check command.
//
// tool.call (Bash): classify the command; if anything is risky, ask the engine's
//   permission verdict ($.tool.check), measure, open a pane with Proceed and
//   Cancel, and hold the call until one is pressed.
// tool.check (Bash): a call the person approved in the pane is allowed, so an
//   ask rule doesn't prompt a second time.
// tool.call (Read, Grep, Glob): refuse paths on the secret list.
// /impact-check secrets sandbox [apply]: add the secret list to
//   sandbox.filesystem.denyRead (and the exemptions to allowRead) in the user's
//   settings.json, so sandboxed Bash can't read them either. Claude Code builds
//   the sandbox from each settings file on its own, which a settings.read hook
//   doesn't reach, so the entries have to be in the file.
// classic.UserPromptSubmit / classic.PreToolUse: remember the permission mode.
//
// Holding: a hook has 10 s of its own time, but time spent inside a `$` call is
// free. So the hold loop waits on a short `$.process.run(["sleep", ...])` until
// a button's onPress sets the decision.
//
// The host reads `on(...)` and `$.noun.method(...)` from source, so they are
// spelled literally, and helpers that take `$` are top-level functions.

const PLUGIN = "impact-check";
const PANE_ID = "impact-check";
const POLL_SECONDS = "0.25";
const HOLD_LIMIT_MS = 10 * 60 * 1000;
const LIST_MAX = 10;
const DIFF_MAX = 24;

export const AUTO_SETTINGS = ["always", "irreversible", "defer"];
// What "irreversible" still holds in auto mode.
export const IRREVERSIBLE = new Set(["rm", "git-clean", "git-reset", "git-push-force", "git-checkout", "overwrite"]);

export const DEFAULT_SECRET_PATHS = [
  "~/.ssh",
  "~/.aws",
  "~/.config/gcloud",
  "~/.azure",
  "~/.netrc",
  "~/.npmrc",
  "~/.pypirc",
  "~/.docker/config.json",
  "**/.env",
  "**/.env.*",
];
export const SECRET_EXEMPTIONS = ["**/.env.example", "**/.env.sample", "**/.env.template", "~/.config/gh/hosts.yml"];

// ---- Module state (starts over on a reload) ---------------------------------

// The call being held, or null. One at a time: Bash calls in a turn run in order.
let held = null;
// tool_use_ids the person approved in the pane, waiting for their permission check.
const approved = new Set();
// The permission mode last reported by a classic hook; null until one fires.
let lastMode = null;
// Settings, loaded from $.store at session start.
let autoSetting = "always";
let extraSecretPaths = [];
// Session-only switch: a reload or a new session turns the block back on.
let secretsOff = false;

export function register(on) {
  on("session.start", async ($, e, next) => {
    try {
      const stored = await $.store.get("autoSetting");
      if (AUTO_SETTINGS.includes(stored)) {
        autoSetting = stored;
      }
      const extra = await $.store.get("extraSecretPaths");
      if (Array.isArray(extra)) {
        extraSecretPaths = extra.filter((p) => typeof p === "string" && p !== "");
      }
    } catch {
      // keep the defaults
    }
    await $.command.register({
      name: "impact-check",
      description: "impact-check settings: auto <always|irreversible|defer> · secrets <list|add|remove|off|on|sandbox> <path>",
    });
    return next(e);
  });

  on("command.run", { command: "impact-check" }, async ($, e) => {
    return { text: await runCommand($, String(e.args ?? "")) };
  });

  // The permission mode, for the auto-mode setting. PreToolUse runs beneath
  // tool.call, so a call sees the mode as of the prompt or the previous call.
  on("classic.UserPromptSubmit", ($, e, next) => {
    if (typeof e.permission_mode === "string") {
      lastMode = e.permission_mode;
    }
    return next(e);
  }).catch(($, e, next) => next(e)); // only observes: a failure changes nothing
  on("classic.PreToolUse", ($, e, next) => {
    if (typeof e.permission_mode === "string") {
      lastMode = e.permission_mode;
    }
    return next(e);
  }).catch(($, e, next) => next(e));

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const command = String(e.command ?? "");
    let risks;
    try {
      risks = classify(command);
    } catch {
      risks = []; // a command it can't parse is one it can't measure: leave it to the rules
    }
    risks = filterForMode(risks, lastMode, autoSetting);
    if (risks.length === 0) {
      return next(e);
    }

    // The session's own verdict for this command, before anything runs.
    let verdict = "ask";
    try {
      const check = await $.tool.check({ tool: "Bash", input: { command } });
      verdict = check?.decision ?? "ask";
    } catch {
      // unknown: treat it as an ask
    }
    if (verdict === "deny" || (verdict !== "allow" && lastMode === "dontAsk")) {
      return next(e); // core refuses it; no pane for a command that won't run
    }

    // One hold at a time. If another risky call is already held (a subagent's,
    // say), wait until it is answered. `held` is claimed with no await between
    // the check and the claim, so two waiting calls can't both get through.
    while (held !== null) {
      if (next.signal.aborted) {
        return { deny: `${PLUGIN} held this command and did not run it: the turn was interrupted. Do not retry it unless the user asks you to.` };
      }
      await $.process.run(["sleep", POLL_SECONDS], { timeoutMs: 5000 });
    }
    const mine = { command, risks, report: null, decision: null, where: "pane", verdict, covers: false };
    held = mine;

    let opened = { isPlaced: false };
    let decision;
    let summary = risks.map((r) => r.label).join("; ");
    try {
      const sessionCwd = await $.session.cwd();
      const sections = [];
      for (const risk of risks.slice(0, 4)) {
        risk.verdict = verdict;
        const cwd = risk.dir ? await resolveDir($, sessionCwd, risk.dir) : sessionCwd;
        const section = cwd === null
          ? { label: risk.label, summary: `${risk.label} in ${risk.dir}`, lines: [], note: `Couldn't find the folder ${risk.dir}, so I couldn't measure what this would change.` }
          : { label: risk.label, ...(await measure($, risk, cwd)) };
        section.segment = risk.segment;
        if (!section.skip) {
          sections.push(section);
        }
      }
      if (sections.length === 0) {
        decision = "nothing"; // the dry runs show nothing would change
      } else {
        mine.report = { sections };
        summary = sections.map((s) => s.summary).join("; ");
        // Proceed stands in for the permission prompt only when the pane shows
        // everything the prompt would be about: every part it doesn't show must be
        // allowed on its own, and no shown part may hide a command substitution.
        mine.covers = verdict !== "allow"
          && coverageBlocker(command) === null
          && (await otherPartsAllowed($, command, new Set(sections.map((s) => s.segment))));
        opened = await $.ui.open({ id: PANE_ID, title: "Impact check", focus: true, rows: paneRows(mine.report, command) });
        if (!opened.isPlaced) {
          mine.where = "band";
        }
        $.ui.invalidate("ui.render");

        const startedAt = await $.clock.now();
        while (mine.decision === null) {
          if (next.signal.aborted) {
            mine.decision = "interrupted";
            break;
          }
          if ((await $.clock.now()) - startedAt > HOLD_LIMIT_MS) {
            mine.decision = "timeout";
            break;
          }
          await $.process.run(["sleep", POLL_SECONDS], { timeoutMs: 5000 });
        }
      }
    } catch {
      mine.decision = "error"; // anything unexpected refuses the command
    } finally {
      decision = decision ?? mine.decision;
      // Close this call's pane before releasing the hold, so the next call's
      // pane can't be the one that gets closed.
      try {
        if (opened.isPlaced) {
          await $.ui.close({ id: PANE_ID });
        }
      } catch {
        // the pane is already gone
      }
      if (held === mine) {
        held = null;
      }
      $.ui.invalidate("ui.render");
    }

    if (decision === "nothing") {
      return next(e); // the normal rules decide, as for any other command
    }
    if (decision === "proceed") {
      const id = mine.covers ? e.tool_use_id : undefined;
      if (id) {
        approved.add(id); // tool.check below turns the rules' ask into an allow
      }
      $.ui.toast(`${PLUGIN}: running it`);
      try {
        return await next(e);
      } finally {
        if (id) {
          approved.delete(id);
        }
      }
    }
    const why = {
      cancel: "the user pressed Cancel",
      timeout: "no answer within 10 minutes",
      interrupted: "the turn was interrupted",
      error: `${PLUGIN} hit an error while holding it`,
    }[decision] ?? "no answer was recorded";
    return {
      deny: `${PLUGIN} held this command and did not run it: ${why}. It would have: ${summary}. Do not retry it unless the user asks you to.`,
    };
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${PLUGIN}: its check failed, so the command was not run.` }));

  // The pane's Proceed is the approval: an ask from the rules becomes an allow
  // for that one call. A deny stays a deny. If this hook fails, the normal
  // prompt shows (a second approval, never a skipped one).
  on("tool.check", { tool: "Bash" }, async ($, e, next) => {
    const verdict = await next(e);
    if (e.tool_use_id && approved.has(e.tool_use_id) && verdict?.decision === "ask") {
      return { decision: "allow", reason: `Approved in the ${PLUGIN} pane` };
    }
    return verdict;
  }).catch(($, e, next) => next(e));

  // Secret files: refuse Claude's own file tools on them.
  on("tool.call", { tool: "Read" }, ($, e, next) => guardSecret($, e, next, e.file_path))
    .catch(($, e, next) => (next.called ? next(e) : { deny: `${PLUGIN}: its secret-file check failed, so the read was not run.` }));
  on("tool.call", { tool: "Grep" }, ($, e, next) => guardGrep($, e, next))
    .catch(($, e, next) => (next.called ? next(e) : { deny: `${PLUGIN}: its secret-file check failed, so the search was not run.` }));
  on("tool.call", { tool: "Glob" }, ($, e, next) => guardSecret($, e, next, e.path))
    .catch(($, e, next) => (next.called ? next(e) : { deny: `${PLUGIN}: its secret-file check failed, so the search was not run.` }));

  on("ui.render", { component: "Pane" }, ($, e, next) => {
    if (e.requestId !== PANE_ID || held === null || held.report === null) {
      return next(e);
    }
    return draw($.ui.resolve(e), held);
  });

  on("ui.render", { component: "AbovePrompt" }, ($, e, next) => {
    if (held === null || held.report === null || held.where !== "band") {
      return next(e);
    }
    return draw($.ui.resolve(e), held);
  });
}

// ---- Auto mode ---------------------------------------------------------------

/** The risks to hold, given the permission mode and the auto-mode setting. */
export function filterForMode(risks, mode, setting) {
  if (mode !== "auto" || setting === "always") {
    return risks;
  }
  if (setting === "irreversible") {
    return risks.filter((r) => IRREVERSIBLE.has(r.kind));
  }
  return []; // defer: the classifier decides
}

// ---- The /impact-check command ---------------------------------------------

async function runCommand($, args) {
  const words = args.trim().split(/\s+/).filter((w) => w !== "");
  const [topic, verb, ...rest] = words;
  if (topic === undefined || topic === "status") {
    return await statusText($);
  }
  if (topic === "auto") {
    if (!AUTO_SETTINGS.includes(verb)) {
      return `Usage: /impact-check auto <always|irreversible|defer>. Now: ${autoSetting}.`;
    }
    autoSetting = verb;
    await $.store.set("autoSetting", verb);
    return `Auto mode setting: ${verb}. ${AUTO_HELP[verb]}`;
  }
  if (topic === "secrets") {
    const path = rest.join(" ");
    if (verb === undefined || verb === "list") {
      return secretsText();
    }
    if (verb === "off") {
      secretsOff = true;
      return "Secret-file block is off for this session: Claude's file tools can read the listed paths. Entries in sandbox.filesystem.denyRead in your settings still keep sandboxed Bash out. A new session turns the block back on.";
    }
    if (verb === "on") {
      secretsOff = false;
      return "Secret-file block is on.";
    }
    if (verb === "sandbox") {
      if (path !== "" && path !== "apply") {
        return "Usage: /impact-check secrets sandbox [apply]";
      }
      return await sandboxCommand($, path === "apply");
    }
    if (verb === "add" || verb === "remove") {
      if (path === "") {
        return `Usage: /impact-check secrets ${verb} <path>`;
      }
      const normal = await normalizeUserPath($, path);
      if (verb === "add") {
        if (DEFAULT_SECRET_PATHS.includes(normal) || extraSecretPaths.includes(normal)) {
          return `${normal} is already on the list.`;
        }
        extraSecretPaths = [...extraSecretPaths, normal];
      } else {
        if (DEFAULT_SECRET_PATHS.includes(normal)) {
          return `${normal} is a default path and can't be removed. Use /impact-check secrets off to turn the block off for this session.`;
        }
        if (!extraSecretPaths.includes(normal)) {
          return `${normal} isn't on your list.`;
        }
        extraSecretPaths = extraSecretPaths.filter((p) => p !== normal);
      }
      await $.store.set("extraSecretPaths", extraSecretPaths);
      return verb === "add"
        ? `Added ${normal}. Claude's file tools follow it now. To keep sandboxed Bash out too, run /impact-check secrets sandbox.`
        : `Removed ${normal}. Claude's file tools can read it now. If it is in sandbox.filesystem.denyRead in your settings.json, sandboxed Bash still can't: delete it there.`;
    }
  }
  return USAGE;
}

const AUTO_HELP = {
  always: "In auto mode every covered command is held, as in other modes.",
  irreversible: "In auto mode only rm, git clean, git reset --hard, force pushes, git checkout/restore . and overwrites (> redirects, cp, mv) are held; the classifier decides the rest.",
  defer: "In auto mode nothing is held; the classifier decides. Other modes are unchanged.",
};

const USAGE = [
  "Usage:",
  "  /impact-check                          show the settings",
  "  /impact-check auto <always|irreversible|defer>",
  "  /impact-check secrets [list]           show the secret-file list",
  "  /impact-check secrets add <path>       add a path (remembered across sessions)",
  "  /impact-check secrets remove <path>    remove a path you added",
  "  /impact-check secrets off | on         turn the block off or on for this session",
  "  /impact-check secrets sandbox [apply]  show [or add] the sandbox entries for Bash in your settings.json",
].join("\n");

async function statusText($) {
  let sandboxNote = "";
  try {
    const sandbox = await $.settings.read({ key: "sandbox" });
    if (!sandbox || sandbox.enabled !== true) {
      sandboxNote = "\nNote: the Bash sandbox is off, so only Claude's file tools are blocked from the secret paths.";
    } else {
      const file = await readUserSettings($);
      const plan = sandboxPlan(file.settings, secretPaths(), SECRET_EXEMPTIONS, await sessionPlatform($));
      const missing = plan.add.denyRead.length;
      sandboxNote =
        missing === 0 && planIsEmpty(plan)
          ? `\nSandboxed Bash: sandbox.filesystem in ${file.path} has every secret path impact-check can add here.`
          : missing === 0
            ? `\nSandboxed Bash: sandbox.filesystem in ${file.path} has entries to tidy. Run /impact-check secrets sandbox.`
            : `\nSandboxed Bash: ${missing} secret path(s) are missing from sandbox.filesystem.denyRead in ${file.path}, so Bash can read them. Run /impact-check secrets sandbox.`;
      if (plan.skipped.length > 0) {
        sandboxNote += ` Left out on this platform: ${plan.skipped.join(", ")}.`;
      }
    }
  } catch {
    // leave the note out
  }
  return [
    `Auto mode setting: ${autoSetting} (mode last seen: ${lastMode ?? "unknown"}). ${AUTO_HELP[autoSetting]}`,
    "",
    secretsText(),
    sandboxNote,
    "",
    USAGE,
  ].join("\n");
}

function secretsText() {
  return [
    `Secret-file block: ${secretsOff ? "OFF for this session" : "on"}.`,
    `Default paths: ${DEFAULT_SECRET_PATHS.join(", ")}`,
    `Your paths: ${extraSecretPaths.length === 0 ? "none" : extraSecretPaths.join(", ")}`,
    `Always readable: ${SECRET_EXEMPTIONS.join(", ")}`,
  ].join("\n");
}

/** A path as stored: ~ kept, a relative non-glob path made absolute, no trailing slash. */
async function normalizeUserPath($, path) {
  let p = path.replace(/\/+$/, "") || "/";
  if (p.startsWith("/") || p.startsWith("~") || p.startsWith("**/")) {
    return p;
  }
  const cwd = await $.session.cwd();
  return `${cwd}/${p.replace(/^\.\//, "")}`;
}

// ---- Secret files in the sandbox (the user's settings.json) ---------------------

/** ~/.claude/settings.json, or settings.json under CLAUDE_CONFIG_DIR. */
async function userSettingsPath($) {
  const configDir = await $.env.get("CLAUDE_CONFIG_DIR");
  const dir = configDir ? configDir : `${(await $.env.get("HOME")) ?? ""}/.claude`;
  return `${dir.replace(/\/+$/, "")}/settings.json`;
}

/**
 * The user's settings file as written: its path, the file a link there leads to,
 * its version for a conditional write (0: absent) and its parsed content.
 * Rejects when the file isn't a JSON object.
 */
async function readUserSettings($) {
  const path = await userSettingsPath($);
  if (!(await $.fs.exists(path))) {
    return { path, target: path, version: 0, text: "", settings: {} };
  }
  const where = await $.fs.stat(path, { resolve: true });
  const target = where.realPath ?? path;
  const info = target === path ? where : await $.fs.stat(target);
  const text = await $.fs.read(target);
  const settings = parseSettings(text);
  return { path, target, version: info.version, text, settings };
}

/** settings.json's text as an object: empty is {}; anything but a JSON object throws. */
export function parseSettings(text) {
  if (text.trim() === "") {
    return {};
  }
  const value = JSON.parse(text);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("it isn't a JSON object");
  }
  return value;
}

/**
 * How a secret path is written in the sandbox settings, or null to leave it out.
 * settings.json reads a relative path from its own folder (~/.claude), so a
 * glob starting with `**` needs `/` in front to match anywhere. Only macOS takes that as a
 * pattern; Linux expands a glob by walking every folder under it, which from
 * `/` would walk the whole disk.
 */
export function sandboxSpelling(path, platform) {
  if (!path.startsWith("**/")) {
    return path; // ~ and absolute paths read the same from any settings file
  }
  return platform === "macos" ? `/${path}` : null;
}

/**
 * What `apply` does to the settings' sandbox lists: entries to add, entries to
 * take out (an older impact-check's relative `**` spellings, which only covered
 * ~/.claude), and secret paths left out on this platform.
 */
export function sandboxPlan(settings, paths, exempt, platform) {
  const filesystem = settings?.sandbox?.filesystem ?? {};
  const plan = { add: { denyRead: [], allowRead: [] }, drop: { denyRead: [], allowRead: [] }, skipped: [] };
  for (const [key, wanted] of [
    ["denyRead", paths],
    ["allowRead", exempt],
  ]) {
    const have = Array.isArray(filesystem[key]) ? filesystem[key] : [];
    for (const p of wanted) {
      const spelled = sandboxSpelling(p, platform);
      if (spelled === null && key === "denyRead") {
        plan.skipped.push(p);
      }
      if (spelled !== null && !have.includes(spelled) && !plan.add[key].includes(spelled)) {
        plan.add[key].push(spelled);
      }
      if (spelled !== p && have.includes(p) && !plan.drop[key].includes(p)) {
        plan.drop[key].push(p);
      }
    }
  }
  return plan;
}

/** True when the plan changes nothing. */
export function planIsEmpty(plan) {
  return ["denyRead", "allowRead"].every((k) => plan.add[k].length === 0 && plan.drop[k].length === 0);
}

/** Settings with the plan applied: dropped entries out, new ones appended, the rest kept. */
export function applySandboxPlan(settings, plan) {
  const sandbox = { ...(settings?.sandbox ?? {}) };
  const filesystem = { ...(sandbox.filesystem ?? {}) };
  for (const key of ["denyRead", "allowRead"]) {
    if (plan.add[key].length === 0 && plan.drop[key].length === 0) {
      continue;
    }
    const have = Array.isArray(filesystem[key]) ? filesystem[key] : [];
    filesystem[key] = [...have.filter((p) => !plan.drop[key].includes(p)), ...plan.add[key]];
  }
  sandbox.filesystem = filesystem;
  return { ...settings, sandbox };
}

/** New settings.json text, indented as the old text was (2 spaces when it can't tell). */
export function settingsText(settings, oldText) {
  const indent = /^[{[]\s*\n([ \t]+)\S/.exec(oldText ?? "")?.[1] ?? "  ";
  return `${JSON.stringify(settings, null, indent)}\n`;
}

async function sessionPlatform($) {
  try {
    return (await $.session.info())?.platform ?? "unknown";
  } catch {
    return "unknown";
  }
}

function planLines(plan) {
  const lines = [];
  for (const key of ["denyRead", "allowRead"]) {
    const label = `sandbox.filesystem.${key}`.padEnd(29);
    if (plan.add[key].length > 0) {
      lines.push(`  ${label}+ ${plan.add[key].join(", ")}`);
    }
    if (plan.drop[key].length > 0) {
      lines.push(`  ${label}- ${plan.drop[key].join(", ")}  (read from ~/.claude, they only covered files there)`);
    }
  }
  return lines;
}

function skippedNote(plan, platform) {
  if (plan.skipped.length === 0) {
    return [];
  }
  return [
    "",
    `Left out on ${platform}: ${plan.skipped.join(", ")}. The sandbox here expands a glob by walking every folder under it, so one that matches anywhere would walk the whole disk. Claude's file tools still refuse them.`,
  ];
}

async function sandboxCommand($, apply) {
  let file;
  try {
    file = await readUserSettings($);
  } catch (err) {
    return [
      `impact-check couldn't read your user settings (${err?.message ?? err}), so it changed nothing.`,
      "Add the paths by hand under sandbox.filesystem.denyRead (a **/ glob needs a / in front):",
      `  ${JSON.stringify(secretPaths())}`,
    ].join("\n");
  }
  const platform = await sessionPlatform($);
  const plan = sandboxPlan(file.settings, secretPaths(), SECRET_EXEMPTIONS, platform);
  if (planIsEmpty(plan)) {
    return [
      `Nothing to change: sandbox.filesystem in ${file.path} already has every secret path impact-check can add here.`,
      ...skippedNote(plan, platform),
    ].join("\n");
  }
  const lines = planLines(plan);
  if (!apply) {
    return [
      `Claude Code builds the Bash sandbox from your settings files, so impact-check can only keep sandboxed Bash away from the secret paths by changing ${file.path}:`,
      ...lines,
      ...skippedNote(plan, platform),
      "",
      "Nothing else in the file changes (it is written back as JSON, with the same indentation).",
      "To make the change: /impact-check secrets sandbox apply. To undo: edit the entries in the file.",
    ].join("\n");
  }
  const text = settingsText(applySandboxPlan(file.settings, plan), file.text);
  try {
    if (typeof file.version === "number") {
      const result = await $.fs.write(file.target, text, { ifVersion: file.version });
      if (!result?.isSet) {
        return `${file.path} changed while impact-check was reading it, so nothing was written. Run the command again.`;
      }
    } else {
      await $.fs.write(file.target, text);
    }
  } catch (err) {
    return [`impact-check couldn't write ${file.path} (${err?.message ?? err}), so it changed nothing. Make these changes by hand:`, ...lines].join(
      "\n",
    );
  }
  return [
    `Changed ${file.path}:`,
    ...lines,
    ...skippedNote(plan, platform),
    "",
    "Claude Code applies a settings change when it notices it, and a new session always starts with it. To check, run ls ~/.ssh in a new session: it should fail with \"Operation not permitted\".",
    "To undo, edit the entries in the file.",
  ].join("\n");
}

// ---- Secret files --------------------------------------------------------------

function secretPaths() {
  return [...DEFAULT_SECRET_PATHS, ...extraSecretPaths];
}

async function guardSecret($, e, next, rawPath) {
  if (secretsOff) {
    return next(e);
  }
  const home = (await $.env.get("HOME")) ?? "";
  const cwd = await $.session.cwd();
  const target = rawPath === undefined || rawPath === null || rawPath === "" ? cwd : String(rawPath);
  const patterns = secretPaths();
  // The path as written, then where it really points: a symlink into a secret
  // folder, or an exempt-looking name that links to a secret, is still refused.
  let hit = secretMatch(target, { home, cwd, patterns, exempt: SECRET_EXEMPTIONS });
  if (hit === null) {
    const lexical = absolutePath(target, home, cwd);
    const [real, realHome] = await Promise.all([realPath($, lexical), realPath($, home)]);
    if (real !== null && real !== lexical) {
      hit = secretMatch(real, { home, cwd, patterns, exempt: SECRET_EXEMPTIONS })
        ?? (realHome !== null && realHome !== home ? secretMatch(real, { home: realHome, cwd, patterns, exempt: SECRET_EXEMPTIONS }) : null);
    }
  }
  if (hit === null) {
    return next(e);
  }
  return {
    deny: `${PLUGIN} blocked this: ${target} matches the secret-file pattern ${hit}. Do not try to read it another way. If the user needs it read, they can run /impact-check secrets off for this session.`,
  };
}

// The real path, symlinks followed; for a path that doesn't exist yet, its folder's
// real path plus the name. The path is an argument, never source.
export const REALPATH_SCRIPT = `t="$1"
realpath -q -- "$t" 2>/dev/null && exit 0
r=$(realpath -q -- "$(dirname -- "$t")" 2>/dev/null) && printf '%s/%s\\n' "\${r%/}" "$(basename -- "$t")"`;

async function realPath($, path) {
  if (!path) {
    return null;
  }
  try {
    const run = await $.process.run(["bash", "-c", REALPATH_SCRIPT, PLUGIN, path], { timeoutMs: 5000 });
    const out = run.stdout.trim();
    return out.startsWith("/") ? out : null;
  } catch {
    return null; // the path as written was still checked
  }
}

/**
 * Grep reads file contents, so a search root that holds secrets is a read of them.
 * The root (as written and as resolved) is checked like a Read; a root that holds
 * or sits inside a secret folder is refused; with no file filter the secret names
 * are excluded by a negated glob; a caller's filter is refused unless it is a plain
 * name glob that matches none of the secret-named files actually under the root.
 */
async function guardGrep($, e, next) {
  if (secretsOff) {
    return next(e);
  }
  const home = (await $.env.get("HOME")) ?? "";
  const cwd = await $.session.cwd();
  const root = e.path === undefined || e.path === null || e.path === "" ? cwd : String(e.path);
  const patterns = secretPaths();
  const lexical = absolutePath(root, home, cwd);
  const [real, realHome] = await Promise.all([realPath($, lexical), realPath($, home)]);
  const roots = [...new Set([lexical, real].filter((r) => r))];
  for (const abs of roots) {
    const why = grepRootDenial(abs, root, { home, cwd, patterns }) ?? (realHome && realHome !== home ? grepRootDenial(abs, root, { home: realHome, cwd, patterns }) : null);
    if (why !== null) {
      return { deny: `${PLUGIN} blocked this search: ${why} Search a narrower folder, or ask the user to run /impact-check secrets off for this session.` };
    }
  }
  const names = secretNames(patterns);
  if (e.glob === undefined || e.glob === null || e.glob === "") {
    const rewritten = names.length === 0 ? e : { ...e, glob: `!{${names.join(",")}}` };
    return guardSecret($, rewritten, next, e.path);
  }
  const found = await secretFilesUnder($, real ?? lexical, names);
  const why = grepGlobDenial(String(e.glob), names, found);
  if (why !== null) {
    return { deny: `${PLUGIN} blocked this search: ${why} Search without the file filter (secret files are then excluded), or ask the user to run /impact-check secrets off for this session.` };
  }
  return guardSecret($, e, next, e.path);
}

/** The file-name tails of the any-folder patterns (.env, .env.*), for exclusion and lookup. */
export function secretNames(patterns) {
  return patterns.filter((p) => p.startsWith("**/")).map((p) => p.slice(3));
}

/**
 * Why a search root is refused, or null. Each pattern not of the any-folder kind is placed by its
 * fixed folder (the part before any wildcard): a root that contains it, or sits
 * inside it, is refused.
 */
export function grepRootDenial(abs, shown, { home, cwd, patterns }) {
  for (const pattern of patterns) {
    if (pattern.startsWith("**/")) {
      continue;
    }
    const full = absolutePath(pattern, home, cwd);
    const wild = full.search(/[*?[{]/);
    const fixed = (wild === -1 ? full : full.slice(0, full.lastIndexOf("/", wild))).replace(/\/+$/, "") || "/";
    const contains = abs === "/" || fixed === abs || fixed.startsWith(`${abs}/`);
    const inside = abs.startsWith(`${fixed}/`) || (fixed === "/" && abs !== "/");
    if (contains || inside) {
      return `${shown} ${contains ? "contains" : "is inside"} ${pattern}, a secret-file path.`;
    }
  }
  return null;
}

/**
 * Why a caller's Grep file filter is refused, or null. Only plain name globs
 * (star, ?, {a,b} and literals; no !, [ ], slash or double star) are judged, against the
 * secret-named files found under the root, by name and by relative path.
 */
export function grepGlobDenial(glob, names, found) {
  if (names.length === 0) {
    return null;
  }
  const g = glob.replace(/^\*\*\//, "");
  if (g.startsWith("!") || /[[\]\/\\]|\*\*/.test(g)) {
    return `the file filter ${glob} can't be checked against the secret-file names (no !, [ ], / or ** while the block is on).`;
  }
  if (found === null) {
    return `the folder couldn't be checked for secret files in time, so the file filter ${glob} can't be allowed.`;
  }
  const rx = new RegExp(`^${globBraces(g)}$`);
  const hit = found.find((f) => rx.test(f.split("/").pop()) || rx.test(f));
  return hit === undefined ? null : `the file filter ${glob} selects ${hit}, a secret file.`;
}

// Prints the secret-named files under $1 (relative), names in $2..; only .git is
// skipped. Exits 3 when find fails or the list passes 500, so the caller refuses
// rather than judging a partial list. Paths are arguments, never source.
export const FIND_SECRETS_SCRIPT = `root="$1"; shift
args=(); for n in "$@"; do args+=(-o -name "$n"); done
if [[ -f "$root" ]]; then cd -- "$(dirname -- "$root")" || exit 3; f=$(basename -- "$root")
  for n in "$@"; do [[ "$f" == $n ]] && printf '%s\\n' "$f" && break; done; exit 0; fi
cd -- "$root" 2>/dev/null || exit 3
out=$(find . -name .git -prune -o \\( -false "\${args[@]}" \\) -print) || exit 3
[[ -z "$out" ]] && exit 0
(( $(printf '%s\\n' "$out" | wc -l) > 500 )) && exit 3
printf '%s\\n' "$out" | sed 's|^\\./||'`;

async function secretFilesUnder($, root, names) {
  try {
    const run = await $.process.run(["bash", "-c", FIND_SECRETS_SCRIPT, PLUGIN, root, ...names], { timeoutMs: 4000 });
    if (run.exitCode !== 0) {
      return null; // couldn't list them all: the caller's filter is refused
    }
    const exempt = SECRET_EXEMPTIONS.filter((x) => x.startsWith("**/")).map((x) => x.slice(3));
    return run.stdout.split("\n").filter((l) => l !== "" && !exempt.includes(l.split("/").pop()));
  } catch {
    return null; // timed out: the caller's filter is refused
  }
}

// A glob with {a,b} alternatives as a regex over one file name.
function globBraces(glob) {
  let rx = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "{") {
      rx += "(?:";
    } else if (c === "}") {
      rx += ")";
    } else if (c === ",") {
      rx += "|";
    } else if (c === "*") {
      rx += "[^/]*";
    } else if (c === "?") {
      rx += "[^/]";
    } else {
      rx += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return rx;
}

/** The pattern a path matches, or null. Exemptions win. */
export function secretMatch(path, { home, cwd, patterns, exempt }) {
  const abs = absolutePath(path, home, cwd);
  if (exempt.some((p) => pathMatches(abs, p, home))) {
    return null;
  }
  return patterns.find((p) => pathMatches(abs, p, home)) ?? null;
}

export function absolutePath(path, home, cwd) {
  let p = path;
  if (p === "~" || p.startsWith("~/")) {
    p = home + p.slice(1);
  } else if (!p.startsWith("/")) {
    p = `${cwd}/${p}`;
  }
  // Collapse ./ and ../ so a path can't step around a pattern.
  const out = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return `/${out.join("/")}`;
}

/** Whether an absolute path is, or is inside, what a pattern names. */
export function pathMatches(abs, pattern, home) {
  if (pattern.startsWith("**/")) {
    const rx = new RegExp(`(^|/)${globToRegex(pattern.slice(3))}(/|$)`);
    return rx.test(abs);
  }
  let p = pattern;
  if (p === "~" || p.startsWith("~/")) {
    p = home + p.slice(1);
  }
  p = p.replace(/\/+$/, "");
  if (!/[*?[]/.test(p)) {
    return abs === p || abs.startsWith(`${p}/`);
  }
  return new RegExp(`^${globToRegex(p)}(/|$)`).test(abs);
}

function globToRegex(glob) {
  let rx = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      rx += ".*";
      i += 1;
    } else if (c === "*") {
      rx += "[^/]*";
    } else if (c === "?") {
      rx += "[^/]";
    } else {
      rx += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return rx;
}


// ---- What counts as risky -----------------------------------------------------

// sudo options that take a value, so the value isn't read as the command.
const SUDO_VALUE_OPTIONS = new Set(["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-T", "-U"]);
// Commands that only read, so a bare word "migrate" in them isn't a migration.
const READ_ONLY = new Set(["ls", "cat", "echo", "printf", "grep", "rg", "find", "less", "head", "tail", "cd", "git"]);

/** A folder a later `cd arg` moves to, given the folder so far (null = the session folder). */
function joinDir(dir, arg) {
  if (arg === undefined || arg === "~" || arg.startsWith("/") || arg.startsWith("~/")) {
    return arg ?? "~";
  }
  return dir ? `${dir}/${arg}` : arg;
}

/** Drops here-document bodies, so their text isn't read as commands. */
export function stripHeredocs(command) {
  const out = [];
  let terminator = null;
  for (const line of command.split("\n")) {
    if (terminator !== null) {
      if (line.replace(/^\t+/, "") === terminator) {
        terminator = null;
      }
      continue;
    }
    out.push(line);
    const m = line.match(/(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/);
    if (m) {
      terminator = m[2];
    }
  }
  return out.join("\n");
}

const SEGMENT_SPLIT = /&&|\|\||;|\||\n/;

/** A segment as compared between classify and commandSegments: trimmed, outer parentheses off. */
function normalizeSegment(raw) {
  return raw.trim().replace(/^[({]+\s*/, "").replace(/\s*[)}]+$/, "").trim();
}

/** The segments of a command line, here-document bodies dropped, empty ones left out. */
export function commandSegments(command) {
  return stripHeredocs(command).split(SEGMENT_SPLIT).map(normalizeSegment).filter((seg) => seg !== "");
}

/** Whether every segment the pane doesn't show is allowed by the rules on its own. */
async function otherPartsAllowed($, command, shown) {
  for (const segment of commandSegments(command)) {
    if (shown.has(segment) || /^(cd|pushd|popd)(\s+[\w./~@+-]+)?$/.test(segment)) {
      continue;
    }
    let decision = "ask";
    try {
      decision = (await $.tool.check({ tool: "Bash", input: { command: segment } }))?.decision ?? "ask";
    } catch {
      // unknown: the normal prompt shows
    }
    if (decision !== "allow") {
      return false;
    }
  }
  return true;
}

/**
 * Why Proceed can't stand in for the permission prompt on this command, or null.
 * The splitter here is simple, so anything it could read differently from the
 * shell fails closed: substitutions, here-documents, a lone &, separators or
 * newlines inside quotes or after a backslash, and anything the shell expands
 * that the dry run didn't ($VARIABLES, {a,b} or {1..3} braces, ~user).
 */
export function coverageBlocker(command) {
  if (/\$\(|`|<\(|>\(/.test(command)) {
    return "a command or process substitution";
  }
  if (/<</.test(command)) {
    return "a here-document";
  }
  if (/\\[\n;&|]/.test(command)) {
    return "an escaped separator";
  }
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote !== null) {
      if (c === "\\" && quote === '"') {
        i += 1;
      } else if (c === quote) {
        quote = null;
      } else if (";&|\n".includes(c)) {
        return "a separator inside quotes";
      } else if (c === "$" && quote === '"') {
        return "a $ expansion"; // double quotes still expand it
      }
      continue;
    }
    if (c === "\\") {
      i += 1;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "$") {
      return "a $ expansion";
    } else if (c === "{" && braceExpands(command, i)) {
      return "a {…} brace expansion";
    } else if (c === "~" && (i === 0 || /[\s=:]/.test(command[i - 1])) && !/^(\/|[\s;&|<>()]|$)/.test(command[i + 1] ?? "")) {
      return "a ~ expansion other than ~/ (~user, ~+, ~-, ~1)"; // the dry run only expands ~ and ~/
    } else if (c === "&") {
      const prev = command[i - 1];
      const nxt = command[i + 1];
      const paired = nxt === "&" || prev === "&";
      const redirect = prev === ">" || nxt === ">" || prev === "|";
      if (!paired && !redirect) {
        return "a background &";
      }
      if (prev === "|") {
        return "a |& pipe";
      }
    }
  }
  return quote === null ? null : "an unclosed quote";
}

/**
 * Whether the { at `start` could open a brace expansion, failing closed: its word
 * (quoted spans included, up to unquoted whitespace) has a matching } with a , or
 * .. anywhere between, quoted or not. `{}` alone, as in find -exec, is fine.
 */
function braceExpands(command, start) {
  let depth = 0;
  let separator = false;
  let quote = null;
  for (let i = start; i < command.length; i += 1) {
    const c = command[i];
    if (quote !== null) {
      if (c === "\\" && quote === '"') {
        i += 1;
      } else if (c === quote) {
        quote = null;
      } else if (c === "," || (c === "." && command[i + 1] === ".")) {
        separator = true;
      }
      continue;
    }
    if (c === "\\") {
      i += 1;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (/[\s;&|<>()]/.test(c)) {
      return false; // the word ended with no closing }
    } else if (c === "{") {
      depth += 1;
    } else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        return separator;
      }
    } else if (c === "," || (c === "." && command[i + 1] === ".")) {
      separator = true;
    }
  }
  return false;
}

/** Every risky segment of a shell command, in order (empty when none). */
export function classify(command) {
  let dir = null; // where a `cd` earlier on the line moved to; null means the session folder
  const scopes = []; // dir to restore when a ( subshell ) closes
  const pushed = []; // pushd stack, for popd
  const risks = [];
  for (const raw of stripHeredocs(command).split(SEGMENT_SPLIT)) {
    const opens = (raw.match(/^\s*\(+/)?.[0].trim().length) ?? 0;
    // Trailing redirects and & don't hide a closing ) : `(cd sub && make) > log`.
    const tail = raw.replace(/(?:\s*(?:\d*>>?|&>>?|<)\s*\S+|\s*&)+\s*$/, "");
    const closes = (tail.match(/\)+\s*$/)?.[0].trim().length) ?? 0;
    for (let k = 0; k < opens; k += 1) {
      scopes.push(dir);
    }
    const found = classifySegment(raw, dir, pushed);
    if (found.cd !== undefined) {
      dir = found.cd; // a cd, pushd or popd moved the folder
    } else {
      const segment = normalizeSegment(raw);
      risks.push(...found.map((r) => ({ ...r, segment })));
    }
    for (let k = 0; k < closes && scopes.length > 0; k += 1) {
      dir = scopes.pop(); // a cd inside ( ... ) doesn't outlive it
    }
  }
  return risks;
}

// Words that can come before the real command without changing what it does.
const PREFIXES = new Set(["command", "exec", "env", "nohup", "time", "then", "do", "else", "!"]);

/** One segment: { cd } for a folder change, else a list of risks (maybe empty). */
function classifySegment(segment, dir, pushed) {
  const risks = [];
  const redirects = findRedirects(segment);
  if (redirects.length > 0) {
    risks.push({ kind: "overwrite", how: "redirect", label: "> redirect", targets: redirects, dir });
  }
  const words = tokenize(segment.trim().replace(/^[({]+\s*/, "").replace(/\s*[)}]+$/, ""));
  stripRedirectWords(words);
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
    words.shift(); // leading VAR=value
  }
  if (words[0] === "sudo") {
    words.shift();
    while (words.length > 0 && words[0].startsWith("-")) {
      const option = words.shift();
      if (SUDO_VALUE_OPTIONS.has(option)) {
        words.shift();
      }
    }
  }
  while (words.length > 0 && (PREFIXES.has(words[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))) {
    words.shift();
  }
  if (words[0] === "nice") {
    words.shift();
    if (words[0] === "-n") {
      words.splice(0, 2);
    } else if (/^-\d+$/.test(words[0] ?? "")) {
      words.shift();
    }
  }
  const [first, ...args] = words;
  if (first === undefined) {
    return risks;
  }
  const cmd = first.replace(/^\\/, ""); // \rm skips aliases; it's still rm
  const base = cmd.split("/").pop();
  if (cmd === "cd") {
    return { cd: args[0] === "-" ? "-" : joinDir(dir, args[0]) };
  }
  if (cmd === "pushd") {
    pushed.push(dir);
    return { cd: joinDir(dir, args[0]) };
  }
  if (cmd === "popd") {
    return { cd: pushed.length > 0 ? pushed.pop() : "-" };
  }
  if (base === "rm") {
    const flags = args.filter((a) => a.startsWith("-"));
    const recursive = flags.some((f) => f === "--recursive" || (/^-[^-]/.test(f) && /[rR]/.test(f)));
    const force = flags.some((f) => f === "--force" || (/^-[^-]/.test(f) && f.includes("f")));
    if (recursive || force) {
      const targets = args.filter((a) => !a.startsWith("-") || a === "-");
      risks.push({ kind: "rm", label: `rm ${flags.join(" ")}`.trim(), targets, dir });
    }
    return risks;
  }
  if (base === "mv" || base === "cp") {
    const copy = parseCopy(args);
    if (copy !== null) {
      risks.push({ kind: "overwrite", how: base, label: base, ...copy, dir });
    }
    return risks;
  }
  if (base === "chmod") {
    const flags = [];
    const positional = [];
    for (const a of args) {
      if (a.startsWith("--") || /^-[RfvchHLP]+$/.test(a)) {
        flags.push(a);
      } else {
        positional.push(a);
      }
    }
    const reference = flags.find((f) => f.startsWith("--reference="));
    const mode = reference ?? positional[0];
    const targets = reference ? positional : positional.slice(1);
    if (mode !== undefined && targets.length > 0) {
      const recursive = flags.some((f) => f === "--recursive" || (!f.startsWith("--") && f.includes("R")));
      risks.push({ kind: "chmod", label: `chmod ${mode}`, mode, targets, recursive, dir });
    }
    return risks;
  }
  if (base === "sed" || base === "gsed") {
    if (args.some((a) => a === "--in-place" || a.startsWith("--in-place=") || /^-[nErsuz]*i/.test(a))) {
      risks.push({ kind: "sed", label: "sed -i", args, gnu: base === "gsed", dir });
    }
    return risks;
  }
  if (cmd === "git") {
    // Git's own options come before the subcommand; -C moves where it runs.
    let gitDir = dir;
    let i = 0;
    while (i < args.length && args[i].startsWith("-")) {
      if (args[i] === "-C" && i + 1 < args.length) {
        gitDir = joinDir(gitDir, args[i + 1]);
        i += 2;
      } else if (args[i] === "-c" && i + 1 < args.length) {
        i += 2;
      } else {
        i += 1;
      }
    }
    const sub = args[i];
    const rest = args.slice(i + 1);
    if (sub === "reset" && rest.includes("--hard")) {
      risks.push({ kind: "git-reset", label: "git reset --hard", args: rest, dir: gitDir });
    } else if (sub === "clean") {
      risks.push({ kind: "git-clean", label: "git clean", args: rest, dir: gitDir });
    } else if (sub === "push" && rest.some((a) => a === "--force" || a === "-f" || a.startsWith("--force-with-lease") || /^\+/.test(a))) {
      risks.push({ kind: "git-push-force", label: "git push --force", args: rest, dir: gitDir });
    } else {
      const stagedOnly = sub === "restore" && rest.includes("--staged") && !rest.includes("--worktree") && !rest.includes("-W");
      if ((sub === "checkout" || sub === "restore") && rest.includes(".") && !stagedOnly) {
        risks.push({ kind: "git-checkout", label: `git ${sub} -- .`, args: rest, dir: gitDir });
      }
    }
    return risks;
  }
  const joined = words.join(" ");
  if (/\balembic\s+upgrade\b/.test(joined)) {
    risks.push({ kind: "migrate", tool: "alembic", label: "alembic upgrade", dir });
  } else if (/\bdb:migrate(?!:status\b)/.test(joined)) {
    risks.push({ kind: "migrate", tool: "rails", label: "db:migrate", dir });
  } else if (/\bprisma\s+migrate\b/.test(joined)) {
    risks.push({ kind: "migrate", tool: "prisma", label: "prisma migrate", dir });
  } else if (/\bmanage\.py\s+migrate\b/.test(joined)) {
    risks.push({ kind: "migrate", tool: "django", label: "manage.py migrate", dir });
  } else if (!READ_ONLY.has(cmd) && (args[0] === "migrate" || (args[0] === "run" && args[1] === "migrate"))) {
    // `make migrate`, `npm run migrate`: migrate as the subcommand, not any word
    risks.push({ kind: "migrate", tool: "unknown", label: "migrate", dir });
  }
  return risks;
}

/** mv/cp arguments: { target, sources, intoDir } or null when nothing can be overwritten. */
export function parseCopy(args) {
  let target = null;
  let noClobber = false;
  let noTargetDir = false;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (a === "-t" || a === "--target-directory") {
      target = args[i + 1] ?? null;
      i += 1;
    } else if (a.startsWith("--target-directory=")) {
      target = a.slice("--target-directory=".length);
    } else if (a === "--no-clobber" || a === "--update=none") {
      noClobber = true;
    } else if (a === "-T" || a === "--no-target-directory") {
      noTargetDir = true;
    } else if (a === "-S" || a === "--suffix") {
      i += 1; // takes a value
    } else if (/^-[a-zA-Z]+$/.test(a)) {
      if (a.includes("n")) {
        noClobber = true;
      }
    } else if (!a.startsWith("--") || a === "-") {
      positional.push(a);
    }
  }
  if (noClobber) {
    return null;
  }
  if (target !== null) {
    return positional.length > 0 ? { target, sources: positional, intoDir: true } : null;
  }
  if (positional.length < 2) {
    return null;
  }
  return { target: positional[positional.length - 1], sources: positional.slice(0, -1), intoDir: !noTargetDir };
}

/** Targets of `>`, `N>`, `&>` and `>|` outside quotes; `>>`, `>&` and /dev/* are left out. */
export function findRedirects(segment) {
  const out = [];
  let quote = null;
  for (let i = 0; i < segment.length; i += 1) {
    const c = segment[i];
    if (quote !== null) {
      if (c === "\\" && quote === '"') {
        i += 1;
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === "\\") {
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c !== ">") {
      continue;
    }
    if (segment[i + 1] === ">") {
      i += 1; // >> appends
      continue;
    }
    if (segment[i - 1] === "-" || segment[i - 1] === "=") {
      continue; // -> or => in text, not a redirect
    }
    let j = i + 1;
    if (segment[j] === "&" || segment[j] === "(") {
      continue; // >&2 duplicates a descriptor; >( ) is process substitution
    }
    if (segment[j] === "|") {
      j += 1;
    }
    while (segment[j] === " " || segment[j] === "\t") {
      j += 1;
    }
    const { word: target, end } = readWord(segment, j, ";&|<>()");
    if (end === j) {
      continue;
    }
    if (target !== "" && !target.startsWith("/dev/")) {
      out.push(target);
    }
    i = end - 1;
  }
  return out;
}

/** Drops redirect words (`>`, `2>file`, `> file`) so they aren't read as arguments. */
function stripRedirectWords(words) {
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (/^(\d*|&)>>?\|?$/.test(w) || /^\d*<$/.test(w)) {
      words.splice(i, 2);
      i -= 1;
    } else if (/^(\d*|&)>>?&?\S+$/.test(w) || /^\d*<\S+$/.test(w)) {
      words.splice(i, 1);
      i -= 1;
    }
  }
}

// Resolves a `cd` target to an absolute folder, or null if it doesn't exist.
// The target is passed as an argument, never as source.
const CD_SCRIPT = `unset CDPATH; d="$1"; case "$d" in "~") d="$HOME";; "~/"*) d="$HOME/\${d#\\~/}";; esac; cd -- "$d" 2>/dev/null && pwd -P`;

async function resolveDir($, sessionCwd, dir) {
  if (dir === "-") {
    return null; // `cd -` depends on the shell's history
  }
  const run = await $.process.run(["bash", "-c", CD_SCRIPT, PLUGIN, dir], { cwd: sessionCwd, timeoutMs: 5000 });
  const out = run.stdout.trim();
  return run.exitCode === 0 && out !== "" ? out : null;
}

/**
 * Reads one shell word from `text` at `start`, as bash would after quote removal:
 * a backslash escapes the next character, '…' is literal, "…" keeps a backslash
 * unless it escapes $ ` " \ or a newline, and quoted parts join the word around
 * them (tests/"Resume AP".doc is one word). Stops at unquoted whitespace, or at any
 * character in `stops`. Returns { word, end } with `end` just past the word.
 */
function readWord(text, start, stops = "") {
  let word = "";
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c) || stops.includes(c)) {
      break;
    }
    if (c === "\\") {
      if (text[i + 1] !== "\n") {
        word += text[i + 1] ?? "";
      }
      i += 2;
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close;
      word += text.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && '$`"\\\n'.includes(text[i + 1] ?? "")) {
          if (text[i + 1] !== "\n") {
            word += text[i + 1];
          }
          i += 2;
        } else {
          word += text[i];
          i += 1;
        }
      }
      i += 1;
    } else {
      word += c;
      i += 1;
    }
  }
  return { word, end: Math.min(i, text.length) };
}

/**
 * Paths for the pane, separated by spaces: one with a space or a shell character in
 * it is single-quoted, so `a b` and `c` don't read as three paths. Globs stay bare.
 */
export function shownPaths(paths) {
  return paths.map((p) => (p !== "" && /^[\w@%+=:,./~*?[\]-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`)).join(" ");
}

/** Splits one segment into words the way the shell would. Good enough to read flags and paths. */
export function tokenize(text) {
  const words = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i += 1;
      continue;
    }
    const { word, end } = readWord(text, i);
    words.push(word);
    i = end;
  }
  return words;
}

// ---- Measuring ---------------------------------------------------------------

/** { summary, lines, note } for the pane, or { skip: true } when nothing would change. Never throws. */
async function measure($, risk, cwd) {
  try {
    if (risk.kind === "rm") {
      return await measureRm($, risk, cwd);
    }
    if (risk.kind === "migrate") {
      return await measureMigrations($, risk, cwd);
    }
    if (risk.kind === "overwrite") {
      return await measureOverwrite($, risk, cwd);
    }
    if (risk.kind === "chmod") {
      return await measureChmod($, risk, cwd);
    }
    if (risk.kind === "sed") {
      return await measureSed($, risk, cwd);
    }
    return await measureGit($, risk, cwd);
  } catch (error) {
    return { summary: `${risk.label} (could not measure it)`, lines: [], note: `Could not measure: ${String(error?.message ?? error).slice(0, 200)}` };
  }
}

// Shared bash helpers. Paths are passed to bash as arguments, never as source,
// so nothing in them runs. compgen -G expands a glob without command substitution.
const EXPAND_FN = `
shopt -s nullglob dotglob
expand() {
  local p="$1"
  case "$p" in "~"|"~/"*) p="$HOME\${p#\\~}";; esac
  if [[ "$p" == *[*?[]* ]]; then
    compgen -G "$p"
  elif [[ -e "$p" || -L "$p" ]]; then
    printf '%s\\n' "$p"
  fi
}
`;

export const RM_SCRIPT = `${EXPAND_FN}
paths=()
for p in "$@"; do while IFS= read -r m; do paths+=("$m"); done < <(expand "$p"); done
if (( \${#paths[@]} == 0 )); then echo "0 0 0"; exit 0; fi
# A relative path gets ./ in front, so find never reads a name like -delete as an action.
for i in "\${!paths[@]}"; do case "\${paths[$i]}" in /*) ;; *) paths[$i]="./\${paths[$i]}";; esac; done
files=$(find "\${paths[@]}" \\( -type f -o -type l \\) 2>/dev/null | wc -l | tr -d ' ')
kb=$(du -skc "\${paths[@]}" 2>/dev/null | tail -n1 | cut -f1)
echo "$files $(( \${kb:-0} * 1024 )) \${#paths[@]}"
find "\${paths[@]}" \\( -type f -o -type l \\) 2>/dev/null | head -n ${LIST_MAX}
`;

async function measureRm($, risk, cwd) {
  if (risk.targets.length === 0) {
    return { skip: true };
  }
  const run = await $.process.run(["bash", "-c", RM_SCRIPT, PLUGIN, ...risk.targets], { cwd, timeoutMs: 15000 });
  const [head, ...rest] = run.stdout.split("\n").filter((l) => l !== "");
  const [files, bytes, found] = (head ?? "0 0 0").split(" ").map(Number);
  if (!found) {
    return { skip: true }; // nothing matches, so rm has nothing to remove
  }
  if (!files) {
    return { summary: `delete ${found} ${found === 1 ? "path" : "paths"} with no files in ${found === 1 ? "it" : "them"}`, lines: [], note: `Paths: ${shownPaths(risk.targets)}` };
  }
  return {
    summary: `delete ${files} ${files === 1 ? "file" : "files"} (about ${size(bytes)})`,
    lines: rest.map((l) => l.replace(/^\.\//, "")),
    more: Math.max(0, files - rest.length),
    note: `Paths: ${shownPaths(risk.targets)}`,
  };
}

// Prints "kb<TAB>kind<TAB>path" for each existing path a write would replace.
// $1 is the mode: "paths" (the rest are destinations) or "into" ($2 is the target, the rest sources).
export const OVERWRITE_SCRIPT = `${EXPAND_FN}
emit() {
  local kind=file; [[ -d "$1" ]] && kind=folder
  printf '%s\\t%s\\t%s\\n' "$(du -sk -- "$1" 2>/dev/null | cut -f1)" "$kind" "$1"
}
mode="$1"; shift
if [[ "$mode" == into ]]; then
  t="$1"; shift
  case "$t" in "~"|"~/"*) t="$HOME\${t#\\~}";; esac
  if [[ -d "$t" ]]; then
    for s in "$@"; do while IFS= read -r m; do d="\${t%/}/$(basename -- "$m")"; [[ -e "$d" || -L "$d" ]] && emit "$d"; done < <(expand "$s"); done
  elif [[ -e "$t" ]]; then
    emit "$t"
  fi
else
  for p in "$@"; do case "$p" in "~"|"~/"*) p="$HOME\${p#\\~}";; esac; [[ -e "$p" ]] && emit "$p"; done
fi
exit 0
`;

async function measureOverwrite($, risk, cwd) {
  const argv = risk.how === "redirect"
    ? ["paths", ...risk.targets]
    : risk.intoDir
      ? ["into", risk.target, ...risk.sources]
      : ["paths", risk.target];
  const run = await $.process.run(["bash", "-c", OVERWRITE_SCRIPT, PLUGIN, ...argv], { cwd, timeoutMs: 15000 });
  const rows = run.stdout.split("\n").filter((l) => l !== "").map((l) => l.split("\t"));
  if (rows.length === 0) {
    return { skip: true }; // only new files: creating them is not held
  }
  const kb = rows.reduce((sum, r) => sum + (Number(r[0]) || 0), 0);
  const folders = rows.filter((r) => r[1] === "folder").length;
  const what = risk.how === "redirect" ? "a > redirect" : `${risk.how}`;
  return {
    summary: `overwrite ${rows.length} existing ${rows.length === 1 ? "path" : "paths"} (about ${size(kb * 1024)})`,
    lines: rows.slice(0, LIST_MAX).map((r) => `${r[2]}${r[1] === "folder" ? "/  (folder: contents merged or replaced)" : `  (${size((Number(r[0]) || 0) * 1024)})`}`),
    more: Math.max(0, rows.length - LIST_MAX),
    note: `Replaced by ${what}.${folders > 0 ? "" : " The old contents can't be recovered unless they're committed to git."}`,
  };
}

// Prints the file count, then "mode<TAB>path" for up to 2000 files.
export const CHMOD_SCRIPT = `${EXPAND_FN}
recursive="$1"; shift
paths=()
for p in "$@"; do while IFS= read -r m; do paths+=("$m"); done < <(expand "$p"); done
if (( \${#paths[@]} == 0 )); then echo 0; exit 0; fi
for i in "\${!paths[@]}"; do case "\${paths[$i]}" in /*) ;; *) paths[$i]="./\${paths[$i]}";; esac; done
if [[ "$(uname)" == Darwin ]]; then st() { stat -f '%Lp' -- "$1"; }; else st() { stat -c '%a' -- "$1"; }; fi
if [[ "$recursive" == 1 ]]; then list() { find "\${paths[@]}" 2>/dev/null; }; else list() { printf '%s\\n' "\${paths[@]}"; }; fi
list | wc -l | tr -d ' '
list | head -n 2000 | while IFS= read -r f; do printf '%s\\t%s\\n' "$(st "$f" 2>/dev/null)" "$f"; done
`;

async function measureChmod($, risk, cwd) {
  const run = await $.process.run(["bash", "-c", CHMOD_SCRIPT, PLUGIN, risk.recursive ? "1" : "0", ...risk.targets], { cwd, timeoutMs: 15000 });
  const [head, ...rest] = run.stdout.split("\n").filter((l) => l !== "");
  const total = Number(head) || 0;
  if (total === 0) {
    return { skip: true }; // nothing matches, so chmod changes nothing
  }
  const rows = rest.map((l) => l.split("\t")).map(([mode, path]) => ({ mode, path: path.replace(/^\.\//, "") }));
  const numeric = /^[0-7]{1,4}$/.test(risk.mode) ? parseInt(risk.mode, 8) : null;
  if (numeric !== null) {
    const changing = rows.filter((r) => parseInt(r.mode, 8) !== numeric);
    const seenAll = rows.length >= total;
    if (changing.length === 0 && seenAll) {
      return { skip: true }; // every file already has that mode
    }
    const want = numeric.toString(8);
    return {
      summary: `change the mode of ${changing.length}${seenAll ? "" : "+"} of ${total} ${total === 1 ? "path" : "paths"} to ${want}`,
      lines: changing.slice(0, LIST_MAX).map((r) => `${r.mode} → ${want}  ${r.path}`),
      more: Math.max(0, changing.length - LIST_MAX),
      note: risk.recursive ? "Recursive (-R): every file and folder below is changed." : "From the current modes on disk.",
    };
  }
  return {
    summary: `change the mode of ${total} ${total === 1 ? "path" : "paths"} (${risk.mode})`,
    lines: rows.slice(0, LIST_MAX).map((r) => `${r.mode} now  ${r.path}`),
    more: Math.max(0, total - Math.min(rows.length, LIST_MAX)),
    note: `Current modes shown; ${risk.mode} is applied to each.${risk.recursive ? " Recursive (-R): every file and folder below is changed." : ""}`,
  };
}

/**
 * sed arguments for a dry run: { sedArgs, files, safe, reason }.
 * The in-place flag is dropped; a script that writes or runs commands (w, W, e,
 * s///w, s///e) or comes from a file isn't dry-run.
 */
export function parseSed(args, bsd) {
  const sedArgs = [];
  const files = [];
  const scripts = [];
  let haveScript = false;
  let fromFile = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--") {
      files.push(...args.slice(i + 1));
      break;
    }
    if (a === "--in-place" || a.startsWith("--in-place=")) {
      continue;
    }
    if (/^-[nErsuz]*i/.test(a)) {
      const at = a.indexOf("i");
      const before = a.slice(1, at);
      if (before !== "") {
        sedArgs.push(`-${before}`);
      }
      const suffix = a.slice(at + 1);
      // BSD sed's -i takes the backup suffix as the next word: -i '' or -i .bak
      if (suffix === "" && bsd && i + 1 < args.length && (args[i + 1] === "" || args[i + 1].startsWith("."))) {
        i += 1;
      }
      continue;
    }
    if (a === "-e" || a === "--expression") {
      sedArgs.push(a, args[i + 1] ?? "");
      scripts.push(args[i + 1] ?? "");
      haveScript = true;
      i += 1;
    } else if (a.startsWith("--expression=")) {
      sedArgs.push(a);
      scripts.push(a.slice("--expression=".length));
      haveScript = true;
    } else if (a === "-f" || a === "--file" || a.startsWith("--file=")) {
      fromFile = true;
      haveScript = true;
      sedArgs.push(a);
      if (!a.startsWith("--file=")) {
        sedArgs.push(args[i + 1] ?? "");
        i += 1;
      }
    } else if (a === "-l" || a === "--line-length") {
      sedArgs.push(a, args[i + 1] ?? "");
      i += 1;
    } else if (a.startsWith("-") && a !== "-") {
      sedArgs.push(a);
    } else if (!haveScript) {
      sedArgs.push(a);
      scripts.push(a);
      haveScript = true;
    } else {
      files.push(a);
    }
  }
  if (fromFile) {
    return { sedArgs, files, safe: false, reason: "the sed script is read from a file, so I didn't run a dry run" };
  }
  // An allowlist, not a blocklist: the dry run runs before approval, and BSD sed
  // has no --sandbox. Only s///, y///, d and p, with addresses, are dry-run.
  if (!scripts.every(isPlainSedScript)) {
    return { sedArgs, files, safe: false, reason: "only plain s///, y///, d and p scripts are dry-run, and this one is something else" };
  }
  return { sedArgs, files, safe: true };
}

/**
 * Whether a sed script is only s/// (flags g, p, i, I, m, M and digits), y///, d
 * and p commands, each with an optional address or range and !, separated by ;
 * or newlines. Any other command (w, W, e, r, R, a, i, c, {, :, b, …) or an s
 * flag outside that set (w, e) makes it false.
 */
export function isPlainSedScript(script) {
  const s = String(script);
  let i = 0;
  const skipBlanks = () => {
    while (s[i] === " " || s[i] === "\t") {
      i += 1;
    }
  };
  // Reads to the next unescaped `delim`, stopping after it; false on a newline or the end.
  const readPart = (delim) => {
    while (i < s.length) {
      const c = s[i];
      if (c === "\n") {
        return false;
      }
      if (c === "\\") {
        i += 2;
        continue;
      }
      i += 1;
      if (c === delim) {
        return true;
      }
    }
    return false;
  };
  const readAddress = () => {
    if (/[0-9]/.test(s[i] ?? "")) {
      while (/[0-9~]/.test(s[i] ?? "")) {
        i += 1;
      }
      return true;
    }
    if (s[i] === "$") {
      i += 1;
      return true;
    }
    if (s[i] === "/") {
      i += 1;
      if (!readPart("/")) {
        return null;
      }
      while (s[i] === "I" || s[i] === "M") {
        i += 1;
      }
      return true;
    }
    if (s[i] === "\\") {
      const delim = s[i + 1];
      if (delim === undefined || delim === "\n" || delim === "\\") {
        return null;
      }
      i += 2;
      return readPart(delim) ? true : null;
    }
    return false;
  };
  for (;;) {
    while (s[i] === " " || s[i] === "\t" || s[i] === "\n" || s[i] === ";") {
      i += 1;
    }
    if (i >= s.length) {
      return true;
    }
    const first = readAddress();
    if (first === null) {
      return false;
    }
    if (first && s[i] === ",") {
      i += 1;
      if (s[i] === "+" || s[i] === "~") {
        i += 1;
      }
      if (readAddress() !== true) {
        return false;
      }
    }
    skipBlanks();
    if (s[i] === "!") {
      i += 1;
      skipBlanks();
    }
    const command = s[i];
    i += 1;
    if (command === "s" || command === "y") {
      const delim = s[i];
      if (delim === undefined || delim === "\\" || delim === "\n" || delim === " " || delim === "\t") {
        return false;
      }
      i += 1;
      if (!readPart(delim) || !readPart(delim)) {
        return false;
      }
      if (command === "s") {
        while (/[gpiIMm0-9]/.test(s[i] ?? "")) {
          i += 1;
        }
      }
    } else if (command !== "d" && command !== "p") {
      return false;
    }
    skipBlanks();
    if (i < s.length && s[i] !== ";" && s[i] !== "\n") {
      return false; // anything after a command but a separator: a w file, a stray flag
    }
  }
}

// $1 is the number of sed arguments, then the arguments, then the files.
// Prints a unified diff per file that would change.
export const SED_SCRIPT = `${EXPAND_FN}
n="$1"; shift
sedargs=("\${@:1:$n}"); shift "$n"
# sed runs from an empty temp folder, so a relative write can't land anywhere real.
work=$(mktemp -d "\${TMPDIR:-/tmp}/impact-check-sed.XXXXXX") || exit 0
trap 'rm -rf "$work"' EXIT
here=$PWD
for p in "$@"; do
  while IFS= read -r f; do
    [[ -f "$f" ]] || continue
    # An absolute path: BSD sed takes no -- after the script, and sed runs elsewhere.
    case "$f" in /*) g="$f";; *) g="$here/$f";; esac
    ( cd "$work" && sed "\${sedargs[@]}" "$g" ) > "$work/.out" 2>/dev/null || continue
    diff -u --label "$f" --label "$f (after)" "$g" "$work/.out" 2>/dev/null
  done < <(expand "$p")
done | head -n 2000
exit 0
`;

async function measureSed($, risk, cwd) {
  // GNU sed answers --version; BSD sed refuses it.
  const version = await $.process.run(["sed", "--version"], { timeoutMs: 5000 });
  const gnu = risk.gnu || version.exitCode === 0;
  const parsed = parseSed(risk.args, !gnu);
  if (parsed.files.length === 0) {
    return { skip: true }; // sed -i with no files fails on its own
  }
  if (!parsed.safe) {
    return { summary: `edit ${shownPaths(parsed.files)} in place`, lines: [], note: `Not measured: ${parsed.reason}.` };
  }
  // The dry run runs before the person approves, so it must not write or execute.
  // GNU's --sandbox refuses e, w and r at parse time; BSD sed has no e command and
  // parseSed refuses any w or W. Either way it runs in an empty temp folder.
  const sedArgs = gnu ? ["--sandbox", ...parsed.sedArgs] : parsed.sedArgs;
  const run = await $.process.run(["bash", "-c", SED_SCRIPT, PLUGIN, String(sedArgs.length), ...sedArgs, ...parsed.files], { cwd, timeoutMs: 15000 });
  const lines = run.stdout.split("\n").filter((l) => l !== "");
  const changedFiles = lines.filter((l) => l.startsWith("--- ")).length;
  if (changedFiles === 0) {
    return { skip: true }; // the dry run changes nothing
  }
  const removed = lines.filter((l) => l.startsWith("-") && !l.startsWith("--- ")).length;
  const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++ ")).length;
  return {
    summary: `edit ${changedFiles} ${changedFiles === 1 ? "file" : "files"} in place (-${removed} +${added} lines)`,
    lines: lines.slice(0, DIFF_MAX),
    more: Math.max(0, lines.length - DIFF_MAX),
    more_unit: "diff lines",
    note: "A dry run of the same sed without -i.",
  };
}

async function measureGit($, risk, cwd) {
  if (risk.kind === "git-push-force") {
    return await measurePush($, risk, cwd);
  }
  const { argv: git, env: gitEnv } = await gitArgv($, cwd);
  if (risk.kind === "git-clean") {
    const flags = [];
    const paths = [];
    for (let i = 0; i < risk.args.length; i += 1) {
      const a = risk.args[i];
      if (a === "--") {
        paths.push(...risk.args.slice(i + 1));
        break;
      }
      if (a === "-e" || a === "--exclude") {
        flags.push(a, risk.args[i + 1] ?? "");
        i += 1;
      } else if (a.startsWith("--exclude=") || /^-e./.test(a)) {
        flags.push(a);
      } else if (/^-[a-zA-Z]+$/.test(a)) {
        const kept = a.replace(/[finq]/g, ""); // -n is added below; -f, -i and -q would change the dry run
        if (kept !== "-") {
          flags.push(kept);
        }
      } else if (!a.startsWith("-")) {
        paths.push(a);
      }
    }
    const run = await $.process.run([...git, "clean", "-n", ...flags, "--", ...paths], { cwd, env: gitEnv, timeoutMs: 15000 });
    if (run.exitCode !== 0) {
      return { summary: "git clean (could not dry-run it)", lines: [], note: run.stderr.trim().slice(0, 200) };
    }
    const gone = run.stdout.split("\n").filter((l) => l.startsWith("Would remove ")).map((l) => l.slice(13));
    if (gone.length === 0) {
      return { skip: true }; // no untracked files match
    }
    return {
      summary: `remove ${gone.length} untracked ${gone.length === 1 ? "path" : "paths"}`,
      lines: gone.slice(0, LIST_MAX),
      more: Math.max(0, gone.length - LIST_MAX),
      note: "From git clean -n. Untracked files are not in git, so they can't be recovered.",
    };
  }
  const status = await $.process.run([...git, "status", "--porcelain", "--ignore-submodules=all"], { cwd, env: gitEnv, timeoutMs: 15000 });
  if (status.exitCode !== 0) {
    return { summary: `${risk.label} (not a git repo here?)`, lines: [], note: status.stderr.trim().slice(0, 200) };
  }
  const rows = status.stdout.split("\n").filter((l) => l.length > 3 && !l.startsWith("??"));
  // reset --hard drops staged and unstaged changes; checkout -- . drops unstaged ones.
  const lost = risk.kind === "git-reset" ? rows : rows.filter((l) => l[1] !== " ");
  if (lost.length === 0 && risk.kind === "git-checkout") {
    return { skip: true }; // no unstaged changes to discard
  }
  const stat = await $.process.run([...git, "diff", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--shortstat", risk.kind === "git-reset" ? "HEAD" : "--"], { cwd, env: gitEnv, timeoutMs: 15000 });
  return {
    summary: lost.length === 0 ? "discard nothing: no uncommitted changes (HEAD may still move)" : `discard uncommitted changes in ${lost.length} ${lost.length === 1 ? "file" : "files"}`,
    lines: lost.slice(0, LIST_MAX).map((l) => `${l.slice(0, 2)} ${l.slice(3)}`),
    more: Math.max(0, lost.length - LIST_MAX),
    note: stat.stdout.trim() !== "" ? `${stat.stdout.trim()}. Uncommitted changes can't be recovered.` : "From git status --porcelain.",
  };
}

async function measurePush($, risk, cwd) {
  const { argv: git, env: gitEnv } = await gitArgv($, cwd);
  const positional = risk.args.filter((a) => !a.startsWith("-"));
  const remote = positional[0] ?? "origin";
  // A refspec is src:dst. With no colon, the local branch of the same name is pushed.
  const spec = (positional[1] ?? "").replace(/^\+/, "");
  let [source, branch] = spec.includes(":") ? spec.split(":") : [spec, spec];
  branch = (branch ?? "").replace(/^refs\/heads\//, "");
  if (!branch || branch === "HEAD") {
    // No refspec, or `git push origin HEAD`: the current branch to its namesake.
    const head = await $.process.run([...git, "rev-parse", "--abbrev-ref", "HEAD"], { cwd, env: gitEnv, timeoutMs: 10000 });
    branch = head.stdout.trim();
    source = "HEAD";
  }
  source = source || "HEAD";
  // These come from the command line and reach git log as a revision: anything
  // that could read as an option (--output=…) or isn't a plain name isn't measured.
  if (![remote, branch, source].every(isPlainRevision)) {
    return { summary: `force-push to ${remote}/${branch}`, lines: [], note: "Not measured: the remote or refspec isn't a plain name." };
  }
  const ref = `${remote}/${branch}`;
  const known = await $.process.run([...git, "rev-parse", "--verify", "--quiet", "--end-of-options", ref], { cwd, env: gitEnv, timeoutMs: 10000 });
  if (known.exitCode !== 0) {
    return { summary: `force-push to ${ref}`, lines: [], note: `No local copy of ${ref}, so I can't tell which commits the push would drop. Run git fetch first.` };
  }
  const log = await $.process.run([...git, "log", "--oneline", "--no-decorate", "--end-of-options", `${source}..${ref}`], { cwd, env: gitEnv, timeoutMs: 15000 });
  const dropped = log.stdout.split("\n").filter((l) => l !== "");
  return {
    summary: dropped.length === 0 ? `force-push to ${ref}: drops no commits` : `force-push to ${ref}: drops ${dropped.length} ${dropped.length === 1 ? "commit" : "commits"}`,
    lines: dropped.slice(0, LIST_MAX),
    more: Math.max(0, dropped.length - LIST_MAX),
    note: `Commits on ${ref} that ${source} doesn't have, as of the last fetch.`,
  };
}

/** A branch, remote or revision that can't be read as an option or a range. */
export function isPlainRevision(name) {
  return typeof name === "string" && /^[A-Za-z0-9_][A-Za-z0-9._\/@{}~^-]*$/.test(name) && !name.includes("..") && !name.endsWith(".lock");
}

// Git runs before approval, in a folder the command named, so the repository's own
// config must not start programs: no fsmonitor, hooks, pager or external diff, no
// system config, no prompts, no optional locks.
export const GIT_SAFE = [
  "git", "--no-optional-locks",
  "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.pager=cat",
  "-c", "diff.external=", "-c", "core.attributesFile=/dev/null", "-c", "log.showSignature=false",
];
// No system or global config or attributes: only the repository's own, defused below.
export const GIT_ENV = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" };

/**
 * Overrides that turn every filter driver the repository defines into `cat`, so
 * .gitattributes can't make status or diff run a clean, smudge or process program.
 * `configText` is `git config -z --get-regexp ^filter\.` (key, newline, value, NUL).
 * They go in GIT_CONFIG_KEY_n/VALUE_n, not `-c`: a filter name may hold `=`, which
 * `-c` would split on. Reading config runs nothing.
 */
export function filterOverrides(configText) {
  const names = new Set();
  for (const entry of String(configText).split("\0")) {
    const key = entry.split("\n")[0];
    const m = key.match(/^filter\.(.+)\.(?:clean|smudge|process|required)$/is);
    if (m) {
      names.add(m[1]);
    }
  }
  const pairs = [...names].flatMap((n) => [
    [`filter.${n}.clean`, "cat"],
    [`filter.${n}.smudge`, "cat"],
    [`filter.${n}.process`, ""],
    [`filter.${n}.required`, "false"],
  ]);
  const env = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

/** { argv, env } for measuring with git in `cwd`, that repository's filters defused. */
async function gitArgv($, cwd) {
  let config = "";
  try {
    const run = await $.process.run([...GIT_SAFE, "config", "-z", "--get-regexp", "^filter\\."], { cwd, env: GIT_ENV, timeoutMs: 5000 });
    config = run.stdout;
  } catch {
    // no repo or no filters
  }
  return { argv: GIT_SAFE, env: { ...GIT_ENV, ...filterOverrides(config) } };
}

const MIGRATION_LISTERS = {
  django: { argv: ["python3", "manage.py", "showmigrations", "--plan"], pending: (l) => l.startsWith("[ ]"), strip: (l) => l.slice(4) },
  alembic: { argv: ["alembic", "history", "-r", "current:head"], pending: (l) => l.includes("->"), strip: (l) => l },
  rails: { argv: ["bin/rails", "db:migrate:status"], pending: (l) => /^\s*down\b/.test(l), strip: (l) => l.trim() },
  prisma: { argv: ["npx", "--no-install", "prisma", "migrate", "status"], pending: (l) => /^\s{2}\S/.test(l), strip: (l) => l.trim() },
};

async function measureMigrations($, risk, cwd) {
  if (risk.verdict !== "allow") {
    // Listing pending migrations runs the project's own code (manage.py, bin/rails,
    // prisma), which must not happen before the person approves.
    return { summary: `run ${risk.label}`, lines: [], note: "Not measured: listing pending migrations runs the project's own code, so it's only done when your rules already allow this command." };
  }
  const lister = MIGRATION_LISTERS[risk.tool];
  if (lister === undefined) {
    return { summary: "run migrations", lines: [], note: "I can't list the pending migrations for this tool, so the list is not shown." };
  }
  let run;
  try {
    run = await $.process.run(lister.argv, { cwd, timeoutMs: 20000 });
  } catch (error) {
    run = { exitCode: -1, stdout: "", stderr: String(error?.message ?? error) };
  }
  if (run.exitCode !== 0) {
    return { summary: `run ${risk.label}`, lines: [], note: `Couldn't list pending migrations (${lister.argv.join(" ")} failed).` };
  }
  const pending = run.stdout.split("\n").filter(lister.pending).map(lister.strip);
  return {
    summary: pending.length === 0 ? `run ${risk.label}: nothing pending` : `apply ${pending.length} pending ${pending.length === 1 ? "migration" : "migrations"}`,
    lines: pending.slice(0, LIST_MAX),
    more: Math.max(0, pending.length - LIST_MAX),
    note: `From ${lister.argv.join(" ")}.`,
  };
}

export function size(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${bytes || 0} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = -1;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

// ---- Drawing -----------------------------------------------------------------

function paneRows(report, command) {
  const body = report.sections.reduce((n, s) => n + 3 + s.lines.length + (s.more ? 1 : 0), 0);
  const commandRows = Math.ceil(shownCommand(command).length / 70); // the command wraps, never truncates
  return Math.min(40, 6 + commandRows + body);
}

function draw(t, state) {
  const { Box, Text, Button } = t;
  const { report } = state;
  // The buttons answer the call this pane was drawn for, never whichever one is held now.
  const decide = (choice) => () => {
    if (state.decision === null) {
      state.decision = choice;
    }
  };
  const sections = report.sections.map((s, k) => {
    const list = s.lines.map((line, i) => Text({ key: `l${i}`, children: `  ${line}`, wrap: "truncate-end", color: diffColor(line, s) }));
    if (s.more) {
      list.push(Text({ key: "more", dimColor: true, children: `  + ${s.more} more ${s.more_unit ?? ""}`.trimEnd() }));
    }
    return Box({
      key: `s${k}`,
      flexDirection: "column",
      marginTop: 1,
      children: [
        Text({ key: "sum", children: [Text({ dimColor: true, children: `${s.label}  ` }), Text({ color: "red", bold: true, children: s.summary })] }),
        Box({ key: "list", flexDirection: "column", children: list }),
        s.note ? Text({ key: "note", dimColor: true, italic: true, children: s.note, wrap: "wrap" }) : null,
      ],
    });
  });
  const approval = state.verdict === "allow"
    ? "Your rules allow this command; it's held because it's risky."
    : state.covers
      ? "Proceed also counts as the permission approval."
      : "Other parts of this command need their own approval: the normal prompt follows Proceed.";
  return Box({
    flexDirection: "column",
    borderStyle: "round",
    borderColor: "yellow",
    paddingX: 1,
    children: [
      Text({ key: "title", bold: true, color: "yellow", children: "⚠ Impact check" }),
      Text({ key: "cmd", children: [Text({ dimColor: true, children: "Command  " }), Text({ bold: true, children: shownCommand(state.command) })], wrap: "wrap" }),
      ...sections,
      Box({
        key: "buttons",
        marginTop: 1,
        gap: 2,
        children: [
          Button({ key: "proceed", label: "Proceed", hotkey: "1", plain: true, onPress: decide("proceed") }),
          Button({ key: "cancel", label: "Cancel", hotkey: "2", plain: true, autoFocus: true, onPress: decide("cancel") }),
          Text({ key: "hint", dimColor: true, children: approval }),
        ],
      }),
    ],
  });
}

/** The whole command for the pane, wrapped; past 4000 characters the rest is counted, not hidden. */
export function shownCommand(command) {
  const max = 4000;
  return command.length <= max ? command : `${command.slice(0, max)} … (+${command.length - max} more characters: read the full command before you Proceed)`;
}

function diffColor(line, section) {
  if (section.more_unit !== "diff lines") {
    return undefined;
  }
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return "green";
  }
  if (line.startsWith("-") && !line.startsWith("---")) {
    return "red";
  }
  return undefined;
}
