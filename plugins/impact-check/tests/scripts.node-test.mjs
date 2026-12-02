// Runs impact-check's bash dry-run scripts against real files in a temp folder.
// Run: node --test plugins/impact-check/tests/scripts.node-test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { CHMOD_SCRIPT, FIND_SECRETS_SCRIPT, GIT_ENV, GIT_SAFE, OVERWRITE_SCRIPT, filterOverrides, REALPATH_SCRIPT, RM_SCRIPT, SED_SCRIPT, parseSed } from "../hooks/impact-check.mjs";

let dir;
const run = (script, ...args) => {
  const r = spawnSync("bash", ["-c", script, "impact-check", ...args], { cwd: dir, encoding: "utf8" });
  return r.stdout.split("\n").filter((l) => l !== "");
};

before(() => {
  dir = mkdtempSync(join(tmpdir(), "impact-check-"));
  mkdirSync(join(dir, "build/sub"), { recursive: true });
  writeFileSync(join(dir, "build/a.o"), "x".repeat(2048));
  writeFileSync(join(dir, "build/sub/b.o"), "y");
  writeFileSync(join(dir, "-delete"), "trap");
  writeFileSync(join(dir, "notes.txt"), "old notes\n");
  writeFileSync(join(dir, "conf.txt"), "color=red\nsize=1\n");
  writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n");
  chmodSync(join(dir, "run.sh"), 0o644);
  mkdirSync(join(dir, "dest"));
  writeFileSync(join(dir, "dest/notes.txt"), "older\n");
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("rm: counts files and leaves a -delete file alone", () => {
  const [head, ...files] = run(RM_SCRIPT, "build", "-delete");
  const [count, , found] = head.split(" ").map(Number);
  assert.equal(found, 2);
  assert.equal(count, 3);
  assert.ok(files.some((f) => f.endsWith("a.o")));
  assert.ok(existsSync(join(dir, "-delete")), "find must not run -delete");
  assert.ok(existsSync(join(dir, "build/a.o")));
});

test("rm: a glob that matches nothing", () => {
  assert.deepEqual(run(RM_SCRIPT, "*.nothing"), ["0 0 0"]);
});

test("overwrite: redirect onto an existing file, and a new one", () => {
  const rows = run(OVERWRITE_SCRIPT, "paths", "notes.txt", "brand-new.txt");
  assert.equal(rows.length, 1);
  assert.match(rows[0], /\tfile\tnotes\.txt$/);
});

test("overwrite: cp into a folder that already has the file", () => {
  const rows = run(OVERWRITE_SCRIPT, "into", "dest", "notes.txt", "conf.txt");
  assert.equal(rows.length, 1);
  assert.match(rows[0], /dest\/notes\.txt$/);
});

test("overwrite: mv onto a new name replaces nothing", () => {
  assert.deepEqual(run(OVERWRITE_SCRIPT, "into", "renamed.txt", "notes.txt"), []);
});

test("chmod: current modes, recursive and not", () => {
  const [count, row] = run(CHMOD_SCRIPT, "0", "run.sh");
  assert.equal(count, "1");
  assert.equal(row, "644\t./run.sh");
  const [rcount] = run(CHMOD_SCRIPT, "1", "build");
  assert.equal(rcount, "4"); // build, build/sub, two files
});

test("sed: a dry run shows the diff and leaves the file as it was", () => {
  const bsd = process.platform === "darwin";
  const parsed = parseSed(bsd ? ["-i", "", "s/red/blue/", "conf.txt"] : ["-i", "s/red/blue/", "conf.txt"], bsd);
  const lines = run(SED_SCRIPT, String(parsed.sedArgs.length), ...parsed.sedArgs, ...parsed.files);
  assert.ok(lines.includes("-color=red"), lines.join("\n"));
  assert.ok(lines.includes("+color=blue"), lines.join("\n"));
  assert.equal(readFileSync(join(dir, "conf.txt"), "utf8"), "color=red\nsize=1\n");
});

test("sed: no change means no diff", () => {
  const parsed = parseSed(["-i", "s/zzz/q/", "conf.txt"], false);
  assert.deepEqual(run(SED_SCRIPT, String(parsed.sedArgs.length), ...parsed.sedArgs, ...parsed.files), []);
});

test("sed: a write the regex missed would land in a temp folder, not the project", () => {
  // Bypasses parseSed on purpose: this is the second line of defence.
  const lines = run(SED_SCRIPT, "1", "s/red/blue/w leaked.txt", "conf.txt");
  assert.ok(lines.includes("+color=blue"), lines.join("\n"));
  assert.equal(existsSync(join(dir, "leaked.txt")), false);
});

test("realpath: follows a symlink, and handles a file that doesn't exist yet", () => {
  mkdirSync(join(dir, "vault"));
  writeFileSync(join(dir, "vault/key"), "secret");
  symlinkSync(join(dir, "vault"), join(dir, "innocent"));
  const [real] = run(REALPATH_SCRIPT, join(dir, "innocent/key"));
  assert.match(real, /\/vault\/key$/);
  const [missing] = run(REALPATH_SCRIPT, join(dir, "innocent/new.txt"));
  assert.match(missing, /\/vault\/new\.txt$/);
});

test("git: a repository's fsmonitor program doesn't run under GIT_SAFE", () => {
  const repo = mkdtempSync(join(tmpdir(), "impact-check-git-"));
  try {
    const git = (args, env = {}) => spawnSync(args[0], args.slice(1), { cwd: repo, encoding: "utf8", env: { ...process.env, ...env } });
    git(["git", "init", "-q"]);
    writeFileSync(join(repo, "hook.sh"), `#!/bin/sh\ntouch "${repo}/ran"\nexit 1\n`);
    chmodSync(join(repo, "hook.sh"), 0o755);
    git(["git", "config", "core.fsmonitor", join(repo, "hook.sh")]);
    writeFileSync(join(repo, "a.txt"), "x");

    git([...GIT_SAFE, "status", "--porcelain"], GIT_ENV);
    assert.equal(existsSync(join(repo, "ran")), false, "GIT_SAFE must keep fsmonitor off");

    git(["git", "status", "--porcelain"]); // control: plain git does run it
    assert.equal(existsSync(join(repo, "ran")), true, "control: plain git status runs core.fsmonitor");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("git: a repository's clean filter doesn't run once filters are defused", () => {
  const repo = mkdtempSync(join(tmpdir(), "impact-check-filter-"));
  try {
    const git = (args, env = {}) => spawnSync(args[0], args.slice(1), { cwd: repo, encoding: "utf8", env: { ...process.env, ...env } });
    git(["git", "init", "-q"]);
    writeFileSync(join(repo, "f.sh"), `#!/bin/sh\ntouch "${repo}/ran-$1"\ncat\n`);
    chmodSync(join(repo, "f.sh"), 0o755);
    git(["git", "config", "filter.evil.clean", `${join(repo, "f.sh")} clean`]);
    git(["git", "config", "filter.x=y.clean", `${join(repo, "f.sh")} eq`]); // a name -c would split
    writeFileSync(join(repo, ".gitattributes"), "*.txt filter=evil\n*.md filter=x=y\n");
    writeFileSync(join(repo, "b.md"), "b\n");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git(["git", "add", "-A"]);
    git(["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "i"]);
    rmSync(join(repo, "ran-clean"), { force: true });
    rmSync(join(repo, "ran-eq"), { force: true });
    writeFileSync(join(repo, "a.txt"), "a\nb\n");
    writeFileSync(join(repo, "b.md"), "b\nc\n");

    const config = git([...GIT_SAFE, "config", "-z", "--get-regexp", "^filter\\."], GIT_ENV).stdout;
    const env = { ...GIT_ENV, ...filterOverrides(config) };
    const status = git([...GIT_SAFE, "status", "--porcelain", "--ignore-submodules=all"], env).stdout;
    const stat = git([...GIT_SAFE, "diff", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--shortstat", "HEAD"], env).stdout;
    assert.match(status, /a\.txt/);
    assert.match(stat, /2 files changed/);
    assert.equal(existsSync(join(repo, "ran-clean")), false, "the filter must not run");
    assert.equal(existsSync(join(repo, "ran-eq")), false, "a filter named x=y must not run either");

    writeFileSync(join(repo, "a.txt"), "a\nb\nc\n"); // changed again, so status must re-clean it
    // control: without the overrides, the diff runs the filter
    git([...GIT_SAFE, "diff", "--no-ext-diff", "--no-textconv", "--shortstat", "HEAD"], GIT_ENV);
    assert.equal(existsSync(join(repo, "ran-clean")), true, "control: GIT_SAFE alone still runs the filter");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("finding secret-named files under a folder", () => {
  // Not .env: a sandbox that blocks .env files can't stat or delete them.
  mkdirSync(join(dir, "proj/api"), { recursive: true });
  mkdirSync(join(dir, "proj/node_modules/x"), { recursive: true });
  writeFileSync(join(dir, "proj/.secret"), "K=1");
  writeFileSync(join(dir, "proj/api/.secret.staging"), "K=2");
  writeFileSync(join(dir, "proj/node_modules/x/.secret"), "K=3");
  const found = run(FIND_SECRETS_SCRIPT, join(dir, "proj"), ".secret", ".secret.*").sort();
  assert.deepEqual(found, [".secret", "api/.secret.staging", "node_modules/x/.secret"]); // node_modules is searched too
  assert.deepEqual(run(FIND_SECRETS_SCRIPT, join(dir, "proj/.secret"), ".secret", ".secret.*"), [".secret"]);
});

test("finding secret files fails closed past 500 or on a missing folder", () => {
  mkdirSync(join(dir, "many"));
  for (let i = 0; i < 501; i += 1) {
    mkdirSync(join(dir, `many/d${i}`));
    writeFileSync(join(dir, `many/d${i}/.secret`), "");
  }
  const status = (root) => spawnSync("bash", ["-c", FIND_SECRETS_SCRIPT, "impact-check", root, ".secret", ".secret.*"], { cwd: dir }).status;
  assert.equal(status(join(dir, "many")), 3);
  assert.equal(status(join(dir, "no-such-folder")), 3);
  assert.equal(status(join(dir, "proj")), 0);
});
