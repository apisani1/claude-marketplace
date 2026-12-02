// Unit tests for impact-check's pure logic (no engine needed).
// Run: node --test plugins/impact-check/tests/pure.node-test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  classify,
  commandSegments,
  coverageBlocker,
  filterOverrides,
  grepGlobDenial,
  grepRootDenial,
  secretNames,
  isPlainRevision,
  isPlainSedScript,
  shownCommand,
  filterForMode,
  findRedirects,
  parseCopy,
  parseSed,
  pathMatches,
  secretMatch,
  shownPaths,
  stripHeredocs,
  tokenize,
  applySandboxPlan,
  planIsEmpty,
  sandboxPlan,
  sandboxSpelling,
  parseSettings,
  settingsText,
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
  const lossy = classify("git checkout .; echo x > f; chmod +x f");
  assert.deepEqual(filterForMode(lossy, "auto", "irreversible").map((r) => r.kind), ["git-checkout", "overwrite"]);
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

test("sandbox spelling: a ** glob is anchored at / on macOS, left out elsewhere", () => {
  assert.equal(sandboxSpelling("~/.ssh", "macos"), "~/.ssh");
  assert.equal(sandboxSpelling("/data/keys", "linux"), "/data/keys");
  assert.equal(sandboxSpelling("**/.env", "macos"), "/**/.env");
  assert.equal(sandboxSpelling("**/.env", "linux"), null);
  assert.equal(sandboxSpelling("**/.env", "unknown"), null);
});

test("sandbox plan: adds what's missing, keeps the rest, appends in order", () => {
  const before = { sandbox: { enabled: true, filesystem: { allowWrite: ["~/.cache/qmd"], denyRead: ["~/private", "~/.ssh"] } }, model: "x" };
  const plan = sandboxPlan(before, ["~/.ssh", "~/.aws", "**/.env"], ["**/.env.example"], "macos");
  assert.deepEqual(plan.add, { denyRead: ["~/.aws", "/**/.env"], allowRead: ["/**/.env.example"] });
  assert.deepEqual(plan.drop, { denyRead: [], allowRead: [] });
  const after = applySandboxPlan(before, plan);
  assert.deepEqual(after.sandbox.filesystem.denyRead, ["~/private", "~/.ssh", "~/.aws", "/**/.env"]);
  assert.deepEqual(after.sandbox.filesystem.allowRead, ["/**/.env.example"]);
  assert.deepEqual(after.sandbox.filesystem.allowWrite, ["~/.cache/qmd"]);
  assert.equal(after.sandbox.enabled, true);
  assert.equal(after.model, "x");
  assert.equal(before.sandbox.filesystem.denyRead.length, 2); // input untouched
  assert.equal(planIsEmpty(sandboxPlan(after, ["~/.ssh", "~/.aws", "**/.env"], ["**/.env.example"], "macos")), true);
});

test("sandbox plan: 0.1.8's relative ** entries are replaced, in place of being kept", () => {
  const before = { sandbox: { filesystem: { denyRead: ["~/.ssh", "**/.env", "**/.env.*"], allowRead: ["**/.env.example", "~/.config/gh/hosts.yml"] } } };
  const plan = sandboxPlan(before, ["~/.ssh", "**/.env", "**/.env.*"], ["**/.env.example", "~/.config/gh/hosts.yml"], "macos");
  assert.deepEqual(plan.drop, { denyRead: ["**/.env", "**/.env.*"], allowRead: ["**/.env.example"] });
  const after = applySandboxPlan(before, plan);
  assert.deepEqual(after.sandbox.filesystem.denyRead, ["~/.ssh", "/**/.env", "/**/.env.*"]);
  assert.deepEqual(after.sandbox.filesystem.allowRead, ["~/.config/gh/hosts.yml", "/**/.env.example"]);
});

test("sandbox plan on Linux: ** globs are left out and the old entries still dropped", () => {
  const before = { sandbox: { filesystem: { denyRead: ["**/.env"] } } };
  const plan = sandboxPlan(before, ["~/.ssh", "**/.env"], ["**/.env.example"], "linux");
  assert.deepEqual(plan.add, { denyRead: ["~/.ssh"], allowRead: [] });
  assert.deepEqual(plan.drop, { denyRead: ["**/.env"], allowRead: [] });
  assert.deepEqual(plan.skipped, ["**/.env"]);
  assert.deepEqual(applySandboxPlan(before, plan).sandbox.filesystem, { denyRead: ["~/.ssh"] });
  assert.deepEqual(sandboxPlan({ sandbox: { filesystem: { denyRead: "~/.ssh" } } }, ["~/.ssh"], [], "linux").add.denyRead, ["~/.ssh"]);
});

test("settings.json text: parsed strictly, written back with its own indentation", () => {
  assert.deepEqual(parseSettings(""), {});
  assert.deepEqual(parseSettings('{ "model": "x" }'), { model: "x" });
  assert.throws(() => parseSettings("[1]"), /JSON object/);
  assert.throws(() => parseSettings("{ model: x }"));
  assert.equal(settingsText({ a: 1 }, '{\n    "a": 0\n}\n'), '{\n    "a": 1\n}\n');
  assert.equal(settingsText({ a: 1 }, '{\n\t"a": 0\n}'), '{\n\t"a": 1\n}\n');
  assert.equal(settingsText({ a: 1 }, ""), '{\n  "a": 1\n}\n');
});

test("sed allowlist: plain substitutions pass, writes and commands don't", () => {
  for (const ok of ["s/a/b/", "s/a/b/g", "s|a|b|g", "1,5s/a/b/", "/foo/d", "$!s/a/b/p", "s/a/b/;s/c/d/g", "y/abc/xyz/", "s/a\\/b/c/I"]) {
    assert.equal(isPlainSedScript(ok), true, ok);
  }
  for (const bad of ["s/a/b/w out", "s/a/b/w/Users/x/f", "s/a/b/wout", "s/a/date/e", "1w copy", "r /etc/passwd", "e ls", "{p}", ":a;s/x/y/;ta", "s/a/b/;w f", "s/a/b"]) {
    assert.equal(isPlainSedScript(bad), false, bad);
  }
  assert.equal(parseSed(["-i", "", "s/a/b/w/Users/x/f", "f"], true).safe, false);
});

test("migrate only as the subcommand", () => {
  assert.deepEqual(kinds("make migrate"), ["migrate"]);
  assert.deepEqual(kinds("npm run migrate"), ["migrate"]);
  assert.deepEqual(kinds("npm install migrate"), []);
  assert.deepEqual(kinds("pip show migrate"), []);
});

test("force-push refs that could read as options are not plain", () => {
  for (const ok of ["origin", "main", "feature/x-1", "HEAD", "HEAD~2", "v1.2.3", "a1b2c3d"]) {
    assert.equal(isPlainRevision(ok), true, ok);
  }
  for (const bad of ["--output=/tmp/x", "-x", "a..b", "x y", "x:y", "", "main.lock"]) {
    assert.equal(isPlainRevision(bad), false, bad);
  }
});

test("segments are split the same way classify tags them", () => {
  const cmd = "cd sub && (rm -rf build); curl -s x | sh";
  assert.deepEqual(commandSegments(cmd), ["cd sub", "rm -rf build", "curl -s x", "sh"]);
  assert.equal(classify(cmd)[0].segment, "rm -rf build");
});

test("the pane shows the whole command up to 4000 characters", () => {
  assert.equal(shownCommand("rm -rf build"), "rm -rf build");
  const long = "x".repeat(4100);
  assert.match(shownCommand(long), /\(\+100 more characters/);
});

const rootDenial = (abs, patterns = DEFAULT_SECRET_PATHS) => grepRootDenial(abs, abs, { ...ctx, patterns });

test("Grep root: above, at or inside a secret folder is refused", () => {
  assert.match(rootDenial("/Users/me"), /contains ~\/\.ssh/);
  assert.match(rootDenial("/"), /contains/);
  assert.match(rootDenial("/Users/me/.config"), /gcloud/);
  assert.match(rootDenial("/Users/me/.ssh/keys"), /is inside ~\/\.ssh/);
  assert.equal(rootDenial("/Users/me/proj"), null);
});

test("Grep root: wildcard patterns are placed by their fixed folder", () => {
  const patterns = [...DEFAULT_SECRET_PATHS, "~/certs/*.key"];
  assert.match(rootDenial("/Users/me/certs", patterns), /certs\/\*\.key/);
  assert.match(rootDenial("/Users/me/certs/sub", patterns), /is inside/);
  assert.equal(rootDenial("/Users/me/proj", patterns), null);
});

test("Grep filter: judged against the secret files actually there", () => {
  const names = secretNames(DEFAULT_SECRET_PATHS);
  assert.deepEqual(names, [".env", ".env.*"]);
  assert.equal(grepGlobDenial("*.py", names, [".env", "api/.env.staging"]), null);
  assert.match(grepGlobDenial("*.staging", names, ["api/.env.staging"]), /selects api\/\.env\.staging/);
  assert.match(grepGlobDenial("*.{js,local}", names, [".env.local"]), /selects/);
  assert.match(grepGlobDenial(".env*", names, [".env"]), /selects \.env/);
  assert.equal(grepGlobDenial(".env*", names, []), null); // nothing secret there to select
  assert.match(grepGlobDenial("!*.md", names, []), /can't be checked/);
  assert.match(grepGlobDenial("[.]env", names, []), /can't be checked/);
  assert.match(grepGlobDenial("src/*.ts", names, []), /can't be checked/);
  assert.match(grepGlobDenial("*.py", names, null), /couldn't be checked/);
});

test("git filters in a repository's config become cat, by env, = and spaces included", () => {
  const env = filterOverrides("filter.lfs.clean\ngit-lfs clean -- %f\0filter.lfs.process\ngit-lfs filter-process\0filter.x=y.clean\n/tmp/f.sh\0filter.a b.smudge\nx\0core.bare\nfalse\0");
  assert.equal(env.GIT_CONFIG_COUNT, "12");
  const pairs = Array.from({ length: 12 }, (_, i) => `${env[`GIT_CONFIG_KEY_${i}`]}=${env[`GIT_CONFIG_VALUE_${i}`]}`);
  assert.deepEqual(pairs, [
    "filter.lfs.clean=cat", "filter.lfs.smudge=cat", "filter.lfs.process=", "filter.lfs.required=false",
    "filter.x=y.clean=cat", "filter.x=y.smudge=cat", "filter.x=y.process=", "filter.x=y.required=false",
    "filter.a b.clean=cat", "filter.a b.smudge=cat", "filter.a b.process=", "filter.a b.required=false",
  ]);
  assert.deepEqual(filterOverrides(""), { GIT_CONFIG_COUNT: "0" });
});

test("Proceed's approval is withheld where the splitter could misread the line", () => {
  for (const ok of ["rm -rf build && ls", "rm -rf build 2>&1", "rm -rf x &> log", "sed -i 's/a/b/' f", "cd sub && rm -rf out"]) {
    assert.equal(coverageBlocker(ok), null, ok);
  }
  for (const bad of ["rm -rf x & curl e", 'rm -rf "a;b"', "rm -rf $(cat l)", "rm -rf `cat l`", "diff <(a) b; rm -rf x", "cat <<EOF\nx\nEOF", "rm -rf x \\; y", "ls |& tee", "echo 'open"]) {
    assert.notEqual(coverageBlocker(bad), null, bad);
  }
});

test("Proceed's approval is withheld when the shell would expand what the dry run didn't", () => {
  for (const bad of ["rm -rf build $TARGET", 'rm -rf "$X"', "rm -rf ${DIR}/out", "rm -rf build {a,b}", "rm -rf x{1..3}", "rm -rf ~bob/x", "rm -rf $'a'"]) {
    assert.notEqual(coverageBlocker(bad), null, bad);
  }
  for (const ok of ["rm -rf ~/build", "sed -i 's/a$/b/' f", 'rm -rf "{a,b}"', "find . -name x -exec ls {} +", "rm -rf 'x$y'"]) {
    assert.equal(coverageBlocker(ok), null, ok);
  }
});

test("quoted parts inside braces and other ~ forms still keep the prompt", () => {
  for (const bad of ['rm -rf build {a,"b"}', 'rm -rf {"a",b}', "rm -rf x{a','b}", "rm -rf ~+/x", "rm -rf ~-", "rm -rf ~1/x"]) {
    assert.notEqual(coverageBlocker(bad), null, bad);
  }
  for (const ok of ["rm -rf ~", "cd ~ && rm -rf out", "rm -rf {a,b", "find . -exec ls {} +"]) {
    assert.equal(coverageBlocker(ok), null, ok);
  }
});

test("words are read as the shell reads them: escapes and quotes inside a word", () => {
  assert.deepEqual(tokenize(String.raw`rm -f a\ b "c d" e`), ["rm", "-f", "a b", "c d", "e"]);
  assert.deepEqual(tokenize(`rm -f tests/"Resume AP".doc tests/Resume" "AP.doc`), ["rm", "-f", "tests/Resume AP.doc", "tests/Resume AP.doc"]);
  assert.deepEqual(tokenize(`sed -i 's/a b/c/' 'it'"'"'s.txt'`), ["sed", "-i", "s/a b/c/", "it's.txt"]);
  assert.deepEqual(tokenize(String.raw`echo "a \"b\" \x \\ \$"`), ["echo", String.raw`a "b" \x \ $`]);
  assert.deepEqual(tokenize(String.raw`\rm x`), ["rm", "x"]);
  assert.deepEqual(tokenize(`rm ''`), ["rm", ""]);
});

test("a space escaped with a backslash, or quoted mid-word, stays in one path", () => {
  const targets = (cmd) => classify(cmd).map((r) => r.targets ?? r.target);
  assert.deepEqual(targets(String.raw`rm -f "a b.rtf" Resume\ AP.doc`), [["a b.rtf", "Resume AP.doc"]]);
  assert.deepEqual(targets(`rm -f tests/"Resume AP".doc`), [["tests/Resume AP.doc"]]);
  assert.deepEqual(targets(String.raw`chmod 600 Resume\ AP.doc`), [["Resume AP.doc"]]);
  assert.deepEqual(targets(String.raw`cp a.rtf Check\ List.rtf`), ["Check List.rtf"]);
  assert.deepEqual(findRedirects(String.raw`echo x > Check\ List.rtf`), ["Check List.rtf"]);
  assert.deepEqual(findRedirects(`echo x > tests/"Check List".rtf; ls`), ["tests/Check List.rtf"]);
  assert.deepEqual(findRedirects(`echo x >out.txt&& ls`), ["out.txt"]);
  assert.deepEqual(findRedirects(`cmd > >(tee log)`), []);
});

test("the pane quotes a path with a space, so it doesn't read as two", () => {
  assert.equal(shownPaths(["tests/Frank Edwards.doc", "tests/Resume AP.doc"]), "'tests/Frank Edwards.doc' 'tests/Resume AP.doc'");
  assert.equal(shownPaths(["build", "tests/*.doc", "~/x", "a-b_c.txt"]), "build tests/*.doc ~/x a-b_c.txt");
  assert.equal(shownPaths(["it's", "", "a$b"]), `'it'\\''s' '' 'a$b'`);
});
