// Unit tests for impact-check's pure logic (no engine needed).
// Run: node --test plugins/impact-check/tests/pure.node-test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  classify,
  filterForMode,
  findRedirects,
  parseCopy,
  parseSed,
  pathMatches,
  secretMatch,
  stripHeredocs,
  withSecretSandbox,
  DEFAULT_SECRET_PATHS,
  SECRET_EXEMPTIONS,
} from "../hooks/impact-check.mjs";

const kinds = (cmd) => classify(cmd).map((r) => r.kind);

test("Blast Radius kinds are still caught", () => {
  assert.deepEqual(kinds("rm -rf build"), ["rm"]);
  assert.deepEqual(kinds("rm file.txt"), []);
  assert.deepEqual(kinds("git reset --hard HEAD~1"), ["git-reset"]);
  assert.deepEqual(kinds("git -C sub clean -fd"), ["git-clean"]);
  assert.deepEqual(kinds("git push --force-with-lease origin main"), ["git-push-force"]);
  assert.deepEqual(kinds("git push origin main"), []);
  assert.deepEqual(kinds("git checkout ."), ["git-checkout"]);
  assert.deepEqual(kinds("git restore --staged ."), []);
  assert.deepEqual(kinds("uv run python manage.py migrate"), ["migrate"]);
  assert.deepEqual(kinds("uv run alembic upgrade head"), ["migrate"]);
});

test("several risks on one line are all found", () => {
  assert.deepEqual(kinds("echo hi > notes.txt && rm -rf build"), ["overwrite", "rm"]);
});

test("cd is followed", () => {
  const [r] = classify("cd sub && rm -rf out");
  assert.equal(r.dir, "sub");
  const [s] = classify("(cd sub && make) && rm -rf out");
  assert.equal(s.dir, null);
});

test("redirects: overwrite targets only", () => {
  assert.deepEqual(findRedirects("echo hi > out.txt"), ["out.txt"]);
  assert.deepEqual(findRedirects("make 2> err.log"), ["err.log"]);
  assert.deepEqual(findRedirects("cmd &> all.log"), ["all.log"]);
  assert.deepEqual(findRedirects("echo hi >| forced.txt"), ["forced.txt"]);
  assert.deepEqual(findRedirects("echo hi >> log.txt"), []);
  assert.deepEqual(findRedirects("cmd 2>&1"), []);
  assert.deepEqual(findRedirects("cmd > /dev/null 2>&1"), []);
  assert.deepEqual(findRedirects('echo "a > b"'), []);
  assert.deepEqual(findRedirects("echo 'x>y'"), []);
  assert.deepEqual(findRedirects("diff <(a) >(b)"), []);
  assert.deepEqual(findRedirects('echo x > "my file.txt"'), ["my file.txt"]);
  assert.deepEqual(findRedirects("echo a->b"), []);
});

test("here-document bodies are not read as commands", () => {
  const cmd = "cat > script.sh <<'EOF'\nif [ $a > $b ]; then rm -rf /; fi\nEOF\necho done";
  assert.equal(stripHeredocs(cmd), "cat > script.sh <<'EOF'\necho done");
  assert.deepEqual(kinds(cmd), ["overwrite"]);
  assert.deepEqual(classify(cmd)[0].targets, ["script.sh"]);
  assert.equal(stripHeredocs("cat <<<'x > y'"), "cat <<<'x > y'");
});

test("mv and cp", () => {
  assert.deepEqual(parseCopy(["a", "b"]), { target: "b", sources: ["a"], intoDir: true });
  assert.deepEqual(parseCopy(["-r", "a", "b", "dest/"]), { target: "dest/", sources: ["a", "b"], intoDir: true });
  assert.deepEqual(parseCopy(["-t", "dest", "a", "b"]), { target: "dest", sources: ["a", "b"], intoDir: true });
  assert.equal(parseCopy(["-n", "a", "b"]), null);
  assert.equal(parseCopy(["-vn", "a", "b"]), null);
  assert.equal(parseCopy(["--no-clobber", "a", "b"]), null);
  assert.equal(parseCopy(["a"]), null);
  assert.deepEqual(kinds("mv old.txt new.txt"), ["overwrite"]);
  assert.deepEqual(kinds("/bin/cp -f a b"), ["overwrite"]);
});

test("chmod", () => {
  const [r] = classify("chmod -R 755 scripts");
  assert.equal(r.kind, "chmod");
  assert.equal(r.mode, "755");
  assert.deepEqual(r.targets, ["scripts"]);
  assert.equal(r.recursive, true);
  const [s] = classify("chmod -x run.sh");
  assert.equal(s.mode, "-x");
  assert.deepEqual(s.targets, ["run.sh"]);
  assert.deepEqual(kinds("chmod 644"), []);
});

test("sed -i is caught, plain sed is not", () => {
  assert.deepEqual(kinds("sed -i '' 's/a/b/' f.txt"), ["sed"]);
  assert.deepEqual(kinds("sed -i.bak -e 's/a/b/' f.txt"), ["sed"]);
  assert.deepEqual(kinds("sed -Ei 's/a/b/' f.txt"), ["sed"]);
  assert.deepEqual(kinds("sed --in-place 's/a/b/' f.txt"), ["sed"]);
  assert.deepEqual(kinds("sed -n 's/a/b/p' f.txt"), []);
});

test("sed dry-run arguments", () => {
  assert.deepEqual(parseSed(["-i", "", "s/a/b/", "f.txt"], true), { sedArgs: ["s/a/b/"], files: ["f.txt"], safe: true });
  assert.deepEqual(parseSed(["-i", "s/a/b/", "f.txt"], false), { sedArgs: ["s/a/b/"], files: ["f.txt"], safe: true });
  assert.deepEqual(parseSed(["-Ei", "s/a/b/", "x", "y"], false), { sedArgs: ["-E", "s/a/b/"], files: ["x", "y"], safe: true });
  assert.deepEqual(parseSed(["-i.bak", "-e", "s/a/b/", "f"], true), { sedArgs: ["-e", "s/a/b/"], files: ["f"], safe: true });
  assert.equal(parseSed(["-i", "s/a/b/w out.txt", "f"], false).safe, false);
  assert.equal(parseSed(["-i", "s/a/date/e", "f"], false).safe, false);
  assert.equal(parseSed(["-i", "1w copy.txt", "f"], false).safe, false);
  assert.equal(parseSed(["-i", "-f", "script.sed", "f"], false).safe, false);
});

test("auto-mode setting", () => {
  const risks = classify("rm -rf a; sed -i 's/a/b/' f; git push -f");
  assert.equal(filterForMode(risks, "default", "defer").length, 3);
  assert.equal(filterForMode(risks, "auto", "always").length, 3);
  assert.deepEqual(filterForMode(risks, "auto", "irreversible").map((r) => r.kind), ["rm", "git-push-force"]);
  assert.equal(filterForMode(risks, "auto", "defer").length, 0);
  assert.equal(filterForMode(risks, null, "defer").length, 3);
});

const ctx = { home: "/Users/me", cwd: "/Users/me/proj", patterns: DEFAULT_SECRET_PATHS, exempt: SECRET_EXEMPTIONS };

test("secret paths are matched", () => {
  assert.equal(secretMatch("/Users/me/.ssh/id_ed25519", ctx), "~/.ssh");
  assert.equal(secretMatch("~/.aws/credentials", ctx), "~/.aws");
  assert.equal(secretMatch("/Users/me/.npmrc", ctx), "~/.npmrc");
  assert.equal(secretMatch(".env", ctx), "**/.env");
  assert.equal(secretMatch("/Users/me/proj/api/.env.local", ctx), "**/.env.*");
  assert.equal(secretMatch("/Users/me/proj/src/../.env", ctx), "**/.env");
  assert.equal(secretMatch("/Users/me/.ssh", ctx), "~/.ssh");
});

test("exemptions and near misses are readable", () => {
  assert.equal(secretMatch("/Users/me/proj/.env.example", ctx), null);
  assert.equal(secretMatch("/Users/me/proj/.env.template", ctx), null);
  assert.equal(secretMatch("/Users/me/.config/gh/hosts.yml", ctx), null);
  assert.equal(secretMatch("/Users/me/proj/.envrc", ctx), null);
  assert.equal(secretMatch("/Users/me/.sshd_config", ctx), null);
  assert.equal(secretMatch("/Users/me/proj/README.md", ctx), null);
});

test("user paths, absolute and globbed", () => {
  assert.equal(pathMatches("/data/keys/a.pem", "/data/keys", "/h"), true);
  assert.equal(pathMatches("/data/keysafe", "/data/keys", "/h"), false);
  assert.equal(pathMatches("/x/y/secret.pem", "**/*.pem", "/h"), true);
  assert.equal(pathMatches("/h/certs/a.key", "~/certs/*.key", "/h"), true);
});

test("sandbox read limits are added, not replaced", () => {
  const before = { sandbox: { enabled: true, filesystem: { allowWrite: ["~/.cache/qmd"], denyRead: ["~/private"] } }, model: "x" };
  const after = withSecretSandbox(before, ["~/.ssh", "~/private"], ["**/.env.example"]);
  assert.deepEqual(after.sandbox.filesystem.denyRead, ["~/private", "~/.ssh"]);
  assert.deepEqual(after.sandbox.filesystem.allowRead, ["**/.env.example"]);
  assert.deepEqual(after.sandbox.filesystem.allowWrite, ["~/.cache/qmd"]);
  assert.equal(after.sandbox.enabled, true);
  assert.equal(after.model, "x");
  assert.equal(before.sandbox.filesystem.denyRead.length, 1); // input untouched
});
