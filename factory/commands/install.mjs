import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git, Stop } from "../lib/shell.mjs";
import { CONFIG_FILE, readJson, RULES_FILE } from "../lib/config.mjs";
import { showLines } from "../lib/context.mjs";

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RECORD = "factory/installed.json";
const BRANCH = "factory-setup";
const START = "<!-- factory:start -->";
const END = "<!-- factory:end -->";
const SINGLE_FILES = [
  ".githooks/pre-commit",
  ".githooks/commit-msg",
  ".githooks/pre-push",
  ".codex/hooks.json",
  ".codex/rules/factory.rules",
  ".agents/hooks.json",
  "tickets/TEMPLATE.md",
];
const KEEP_IF_EDITED = /^(\.agents\/skills\/|factory\/templates\/workflows\/|tickets\/TEMPLATE\.md$)/;
const OLD_LINES = 400;

const inKit = (path) => join(KIT, path);
const hash = (data) => createHash("sha256").update(data).digest("hex").slice(0, 16);
const hashRule = (rule) => hash(JSON.stringify(rule));

function filesUnder(folder) {
  return readdirSync(inKit(folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(KIT, join(entry.parentPath, entry.name)));
}

function ownedFiles() {
  const skills = readdirSync(inKit(".agents/skills")).filter((name) => name.startsWith("factory-"));
  return [...filesUnder("factory"), ...skills.flatMap((name) => filesUnder(`.agents/skills/${name}`)), ...SINGLE_FILES].filter((path) => path !== RECORD);
}

export function mergeRules(theirs, ours, installed) {
  const own = new Map(theirs.rules.map((rule) => [rule.id, rule]));
  const kit = ours.rules.flatMap((rule) => {
    const mine = own.get(rule.id);
    if (!mine) return installed[rule.id] ? [] : [rule];
    return [installed[rule.id] === hashRule(mine) ? rule : mine];
  });
  const known = new Set(ours.rules.map((rule) => rule.id));
  const added = theirs.rules.filter((rule) => !known.has(rule.id) && installed[rule.id] !== hashRule(rule));
  return {
    ignore: [...new Set([...(ours.ignore ?? []), ...(theirs.ignore ?? [])])],
    rules: [...kit, ...added],
    exceptions: theirs.exceptions ?? [],
  };
}

function liveWorkflow(target, path) {
  if (!path.startsWith("factory/templates/workflows/")) return null;
  const live = path.replace("factory/templates/", ".github/");
  return ["origin/main", "HEAD"].map((ref) => git(["show", `${ref}:${live}`], { cwd: target, allowFail: true, binary: true })).find(Boolean);
}

function planFiles(target) {
  const recordFile = join(target, RECORD);
  const before = existsSync(recordFile) ? readJson(recordFile) : null;
  const plan = { write: [], keep: [], remove: [], blocked: [], before };
  const owned = ownedFiles();
  for (const path of owned) {
    const file = join(target, path);
    const ours = readFileSync(inKit(path));
    const theirs = existsSync(file) ? readFileSync(file) : null;
    const live = liveWorkflow(target, path);
    if (live) plan.write.push([path, live]);
    else if (!theirs || theirs.equals(ours) || before?.files[path] === hash(theirs)) plan.write.push([path, null]);
    else if (before && path === RULES_FILE) {
      const merged = mergeRules(readJson(file), readJson(inKit(path)), before.rules);
      plan.write.push([path, `${JSON.stringify(merged, null, 2)}\n`]);
    } else if (before && KEEP_IF_EDITED.test(path)) plan.keep.push(path);
    else plan.blocked.push(path);
  }
  for (const [path, old] of Object.entries(before?.files ?? {})) {
    const file = join(target, path);
    if (!owned.includes(path) && !path.startsWith(".github/") && existsSync(file) && hash(readFileSync(file)) === old) plan.remove.push(path);
  }
  plan.record = {
    files: Object.fromEntries(owned.map((path) => [path, hash(readFileSync(inKit(path)))])),
    rules: Object.fromEntries(readJson(inKit(RULES_FILE)).rules.map((rule) => [rule.id, hashRule(rule)])),
  };
  return plan;
}

function mergeSettings(file) {
  const ours = readJson(inKit(".claude/settings.json"));
  const theirs = existsSync(file) ? readJson(file) : {};
  const deny = [...new Set([...(theirs.permissions?.deny ?? []), ...ours.permissions.deny])];
  const others = (theirs.hooks?.PreToolUse ?? []).filter((item) => !JSON.stringify(item).includes("factory/hooks/guard.mjs"));
  return { ...theirs, permissions: { ...theirs.permissions, deny }, hooks: { ...theirs.hooks, PreToolUse: [...others, ...ours.hooks.PreToolUse] } };
}

function guessChecks(target) {
  const manifest = join(target, "package.json");
  if (!existsSync(manifest)) return { setup: "", checks: [] };
  const scripts = readJson(manifest).scripts ?? {};
  const checks = ["typecheck", "lint", "test", "build"].filter((name) => scripts[name]).map((name) => `npm run ${name}`);
  return { setup: existsSync(join(target, "package-lock.json")) ? "npm ci" : "", checks };
}

function newConfig(target) {
  const { lookInAfterMinutes, limits, fullLane, night, agents } = readJson(inKit(CONFIG_FILE));
  const file = join(target, CONFIG_FILE);
  if (!existsSync(file)) return { ...guessChecks(target), lookInAfterMinutes, limits, fullLane, night, agents };
  const own = readJson(file);
  return own.limits?.lines === OLD_LINES ? { ...own, limits: { ...own.limits, lines: limits.lines } } : null;
}

function guideFor(file) {
  const ours = readFileSync(inKit("AGENTS.md"), "utf8");
  const part = ours.slice(ours.indexOf(START), ours.indexOf(END) + END.length);
  const old = existsSync(file) ? readFileSync(file, "utf8") : "# Agent guide\n";
  const from = old.indexOf(START);
  if (from === -1) return `${old.trimEnd()}\n\n${part}\n`;
  return old.slice(0, from) + part + old.slice(old.indexOf(END) + END.length);
}

function requireReady(target) {
  const top = existsSync(target) ? git(["rev-parse", "--show-toplevel"], { cwd: target, allowFail: true }) : null;
  if (top === null) throw new Stop(`${target} is not a git repo.`);
  if (realpathSync(top) !== realpathSync(target)) throw new Stop(`${target} is inside a bigger project. Install the factory in ${top} instead.`);
  if (git(["status", "--porcelain"], { cwd: target })) throw new Stop(`${target} has uncommitted files. Commit them first.`);
  if (git(["symbolic-ref", "-q", "--short", "HEAD"], { cwd: target, allowFail: true }) !== "main") {
    throw new Stop("Switch that project to its main branch first. The branch must be called main.");
  }
  if (git(["rev-parse", "-q", "--verify", `refs/heads/${BRANCH}`], { cwd: target, allowFail: true })) {
    throw new Stop(`That project still has a ${BRANCH} branch from last time. If it was merged, remove it with: git branch -D ${BRANCH}`);
  }
  if (existsSync(join(target, "factory")) && !existsSync(join(target, "factory/cli.mjs"))) throw new Stop("That project already has its own factory folder.");
}

function put(target, path, data) {
  const file = join(target, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

function addSkills(target) {
  const guide = join(target, ".agents/skills/verify-app/SKILL.md");
  if (!existsSync(guide)) put(target, ".agents/skills/verify-app/SKILL.md", readFileSync(inKit("factory/templates/verify-app.md")));
  mkdirSync(join(target, ".claude/skills"), { recursive: true });
  for (const name of readdirSync(inKit(".agents/skills"))) {
    const link = join(target, ".claude/skills", name);
    if (!existsSync(link)) symlinkSync(`../../.agents/skills/${name}`, link);
  }
}

function pointClaudeAtGuide(target) {
  const claude = join(target, "CLAUDE.md");
  const guide = join(target, "AGENTS.md");
  if (existsSync(claude) && realpathSync(claude) === realpathSync(guide)) return;
  const own = existsSync(claude) ? readFileSync(claude, "utf8") : "";
  if (!own.includes("@AGENTS.md")) writeFileSync(claude, `@AGENTS.md\n${own && `\n${own}`}`);
}

export function install({ args: [folder] }) {
  if (!folder) throw new Stop("Give the project folder: node factory/cli.mjs install <folder>");
  const target = resolve(folder);
  requireReady(target);
  git(["fetch", "-q", "origin"], { cwd: target, allowFail: true });
  const plan = planFiles(target);
  if (plan.blocked.length) {
    const why = plan.before ? "This project changed these factory files. Move the changes into the software-factory project first" : "These files already exist and are different. Move them first";
    throw new Stop(`${why}. Nothing was changed.\n${showLines(plan.blocked)}`);
  }
  const config = newConfig(target);
  const settings = mergeSettings(join(target, ".claude/settings.json"));
  const guide = guideFor(join(target, "AGENTS.md"));
  git(["switch", "-q", "-c", BRANCH], { cwd: target });
  for (const [path, merged] of plan.write) {
    if (merged) put(target, path, merged);
    else cpSync(inKit(path), join(target, path));
  }
  for (const path of plan.remove) rmSync(join(target, path));
  put(target, RECORD, `${JSON.stringify(plan.record, null, 2)}\n`);
  addSkills(target);
  if (config) put(target, CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
  put(target, ".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`);
  put(target, "AGENTS.md", guide);
  pointClaudeAtGuide(target);
  if (!existsSync(join(target, "docs/features/README.md"))) put(target, "docs/features/README.md", readFileSync(inKit("factory/templates/features.md")));
  const important = [...Object.keys(plan.record.files), RECORD, CONFIG_FILE, "AGENTS.md", "CLAUDE.md", ".claude/settings.json", ".claude/skills/factory-lead"];
  const ignored = git(["check-ignore", ...important], { cwd: target, allowFail: true });
  const checks = readJson(join(target, CONFIG_FILE)).checks ?? [];
  return [
    `Installed on the new branch ${BRANCH}. Nothing is committed yet.`,
    checks.length ? `Checks: ${checks.join(", ")}` : `No checks found. Add the project's test command to ${CONFIG_FILE} before you commit.`,
    plan.keep.length && `Kept this project's own version of:\n${showLines(plan.keep)}`,
    ignored && `This project's .gitignore hides these, so other worktrees won't get them. Fix that before you commit:\n${showLines(ignored.split("\n"))}`,
    "Next: look at the files, commit them, merge that pull request, then run setup. It prints a link for Rex that adds the GitHub checks. After that, run protect.",
  ].filter(Boolean).join("\n");
}
