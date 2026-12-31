import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";
import { mergeRules } from "../factory/commands/install.mjs";

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let box;
let made = 0;
let project;

before(() => {
  box = makeSandbox();
});
after(() => box.close());
beforeEach(() => {
  made += 1;
  project = join(box.root, `project-${made}`);
  mkdirSync(project);
  box.run("git", ["init", "-q", "-b", "main"], { cwd: project });
});

const read = (path) => readFileSync(join(project, path), "utf8");
const commit = () => {
  box.run("git", ["add", "-A"], { cwd: project });
  box.run("git", ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "save"], { cwd: project });
};
const install = (kit = KIT, folder = project) => box.run(process.execPath, [join(kit, "factory/cli.mjs"), "install", folder], { cwd: KIT, mayFail: true });
const land = () => {
  commit();
  box.run("git", ["switch", "-q", "main"], { cwd: project });
  box.run("git", ["merge", "-q", "factory-setup"], { cwd: project });
  box.run("git", ["branch", "-qD", "factory-setup"], { cwd: project });
};

test("a first install keeps everything the project already had", () => {
  box.write(project, {
    "AGENTS.md": "# Mine\n\nUse tabs.\n",
    "CLAUDE.md": "Be brief.\n",
    ".claude/settings.json": JSON.stringify({ model: "opus", permissions: { allow: ["Bash(ls:*)"], deny: ["Read(.env)"] }, hooks: { PreToolUse: [{ matcher: "Edit", hooks: [] }] } }),
    ".claude/skills/mine/SKILL.md": "mine\n",
  });
  commit();
  const result = install();
  accepted(result);
  assert.match(result.output, /No checks found/);
  assert.match(read("AGENTS.md"), /^# Mine\n\nUse tabs\.[\s\S]*factory:start/);
  assert.match(read("CLAUDE.md"), /^@AGENTS\.md\n\nBe brief\./);
  const settings = JSON.parse(read(".claude/settings.json"));
  assert.equal(settings.model, "opus");
  assert.deepEqual(settings.permissions.allow, ["Bash(ls:*)"]);
  assert.ok(settings.permissions.deny.includes("Read(.env)") && settings.permissions.deny.includes("Bash(gh pr merge:*)"));
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.equal(read(".claude/skills/mine/SKILL.md"), "mine\n");
  assert.match(read(".agents/skills/verify-app/SKILL.md"), /not filled in yet/);
  assert.match(box.run("git", ["log", "--oneline"], { cwd: project }).output, /^\w+ save\n$/);
});

test("an upgrade brings new versions and keeps the project's own changes", () => {
  box.write(project, { "README.md": "hi\n" });
  commit();
  accepted(install());
  land();
  const config = JSON.parse(read("factory.config.json"));
  assert.deepEqual(config.fullLane, JSON.parse(readFileSync(join(KIT, "factory.config.json"))).fullLane);
  config.fullLane = { receipts: "receipt" };
  box.write(project, { "factory.config.json": JSON.stringify(config) });
  const rules = JSON.parse(read("factory/rules.json"));
  rules.rules.push({ id: "ours", files: ["**"], pattern: "zzz", fix: "no", bad: ["zzz"], good: ["a"] });
  rules.exceptions.push({ rule: "use-effect", file: "a.js", reason: "clock", expires: "2027-01-01" });
  box.write(project, { "factory/rules.json": JSON.stringify(rules, null, 2), ".agents/skills/factory-lead/SKILL.md": `${read(".agents/skills/factory-lead/SKILL.md")}\nCall me Rex.\n` });
  commit();
  const newer = join(box.root, "newer");
  mkdirSync(newer, { recursive: true });
  for (const path of ["factory", ".githooks", ".codex", ".agents", ".claude", "tickets", "AGENTS.md", "factory.config.json"]) cpSync(join(KIT, path), join(newer, path), { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(newer, ".codex/rules/factory.rules"), `${readFileSync(join(KIT, ".codex/rules/factory.rules"), "utf8")}\n`);
  writeFileSync(join(newer, "factory/lib/extra.mjs"), "export const extra = 1;\n");
  const result = install(newer);
  accepted(result);
  assert.match(result.output, /Kept this project's own version of:\n\s+x \.agents\/skills\/factory-lead\/SKILL\.md/);
  assert.deepEqual(JSON.parse(read("factory.config.json")).fullLane, config.fullLane);
  const merged = JSON.parse(read("factory/rules.json"));
  assert.ok(merged.rules.some((rule) => rule.id === "ours"));
  assert.equal(merged.exceptions.length, 1);
  assert.match(read(".agents/skills/factory-lead/SKILL.md"), /Call me Rex/);
  assert.ok(existsSync(join(project, "factory/lib/extra.mjs")));
  assert.ok(read(".codex/rules/factory.rules").endsWith("\n\n"));
});

test("an update copies the project's live GitHub checks and lifts only the old size limit", () => {
  box.write(project, { "README.md": "hi\n" });
  commit();
  accepted(install());
  land();
  const [checks, proof] = ["checks", "proof"].map((name) => `workflows/factory-${name}.yml`);
  const own = { [checks]: "name: on my Mac\n", [proof]: "name: signs in with GH_TOKEN\n" };
  const config = { ...JSON.parse(read("factory.config.json")), fullLane: { receipts: "receipt" } };
  const save = (lines, files) => {
    box.write(project, { "factory.config.json": JSON.stringify({ ...config, limits: { ...config.limits, lines } }), ...files });
    commit();
  };
  save(400, { [`.github/${checks}`]: own[checks], [`factory/templates/${checks}`]: "name: edited here\n", [`factory/templates/${proof}`]: "name: no live file yet\n" });
  const origin = join(box.root, "live-origin.git");
  const git = (...args) => box.run("git", args, { cwd: project });
  git("clone", "-q", "--bare", ".", origin);
  git("remote", "add", "origin", origin);
  accepted(install());
  assert.equal(read(`factory/templates/${proof}`), "name: no live file yet\n");
  assert.equal(read(`factory/templates/${checks}`), own[checks]);
  const { limits, fullLane } = JSON.parse(read("factory.config.json"));
  assert.deepEqual([limits, fullLane], [{ ...config.limits, lines: 1500 }, config.fullLane]);
  land();
  save(700, { [`.github/${proof}`]: own[proof] });
  git("push", "-q", "--no-verify", "origin", "main");
  git("reset", "-q", "--hard", "HEAD^");
  accepted(install());
  assert.equal(read(`factory/templates/${proof}`), own[proof], "Rex added this file on GitHub, so main here has not seen it");
  assert.equal(git("status", "--porcelain", ".github").output, "");
  land();
  save(700, {});
  accepted(install());
  assert.equal(JSON.parse(read("factory.config.json")).limits.lines, 700);
  assert.match(box.run(process.execPath, ["factory/cli.mjs", "doctor"], { cwd: project, mayFail: true }).output, /^ok {2}GitHub runs the checks$/m);
});

test("a rule the project changed or removed stays that way, an untouched one is updated", () => {
  const rule = (id, pattern) => ({ id, pattern });
  const installed = Object.fromEntries(["a", "b", "c"].map((id) => [id, null]));
  const theirs = { rules: [rule("a", "old"), rule("b", "mine")], exceptions: [] };
  const first = mergeRules({ rules: [] }, { rules: [] }, {});
  assert.deepEqual(first.rules, []);
  const merged = mergeRules(theirs, { rules: [rule("a", "new"), rule("b", "new"), rule("c", "new"), rule("d", "new")] }, { ...installed, a: "x", b: "y", c: "z" });
  assert.deepEqual(merged.rules.map((item) => `${item.id}:${item.pattern}`), ["a:old", "b:mine", "d:new"]);
});

test("an upgrade refuses when the project changed the factory's code", () => {
  box.write(project, { "README.md": "hi\n" });
  commit();
  accepted(install());
  land();
  box.write(project, { "factory/lib/glob.mjs": "export const broken = 1;\n" });
  commit();
  refused(install(), /changed these factory files[\s\S]*factory\/lib\/glob.mjs/);
  assert.equal(box.run("git", ["status", "--porcelain"], { cwd: project }).output, "");
});

test("installs that would go wrong are refused before anything changes", () => {
  box.write(project, { "packages/web/index.js": "a\n", ".codex/hooks.json": "mine\n" });
  refused(install(), /uncommitted files/);
  commit();
  refused(install(KIT, join(project, "packages/web")), /inside a bigger project/);
  refused(install(), /already exist and are different[\s\S]*\.codex\/hooks\.json/);
  box.write(project, { ".codex/hooks.json": readFileSync(join(KIT, ".codex/hooks.json"), "utf8"), ".claude/settings.json": "{ // note\n}" });
  commit();
  refused(install(), /settings.json can't be read as JSON/);
  box.run("git", ["branch", "factory-setup"], { cwd: project });
  refused(install(), /still has a factory-setup branch/);
});

test("ignored folders and a linked CLAUDE.md are handled", () => {
  box.write(project, { ".gitignore": ".claude/\n", "AGENTS.md": "# Mine\n" });
  symlinkSync("AGENTS.md", join(project, "CLAUDE.md"));
  commit();
  const result = install();
  accepted(result);
  assert.match(result.output, /\.gitignore hides these[\s\S]*\.claude\/settings\.json/);
  assert.doesNotMatch(read("AGENTS.md"), /^@AGENTS/);
});

test("setup never switches off a project's own hooks", () => {
  box.write(project, { ".husky/pre-commit": "echo husky\n" });
  commit();
  accepted(install());
  land();
  box.run("git", ["config", "core.hooksPath", ".husky"], { cwd: project });
  const setup = () => box.run(process.execPath, ["factory/cli.mjs", "setup"], { cwd: project, mayFail: true });
  refused(setup(), /already runs its own git hooks/);
  assert.match(box.run("git", ["config", "core.hooksPath"], { cwd: project }).output, /\.husky/);
  for (const name of ["pre-commit", "commit-msg", "pre-push"]) box.write(project, { [`.husky/${name}`]: `node factory/cli.mjs hook ${name} "$@"\n` });
  accepted(setup());
});
