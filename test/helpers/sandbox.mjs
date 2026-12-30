import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_FILE, readJson } from "../../factory/lib/config.mjs";
import { openIds } from "../../factory/lib/context.mjs";
import { buildingNow, historyOf, readLedger, record } from "../../factory/lib/ledger.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT = resolve(HERE, "../..");
const PROGRAM = { claude: "claude", codex: "codex", antigravity: "agy" };
const SIGN = { claude: "CLAUDECODE", codex: "CODEX_THREAD_ID", antigravity: "ANTIGRAVITY_CONVERSATION_ID" };

const APP = {
  "package.json": `${JSON.stringify({ name: "greeter", type: "module", scripts: { test: 'node --test "test/*.test.mjs"' } }, null, 2)}\n`,
  "src/greet.mjs": 'export function greet(name) {\n  return `Hello ${name}`;\n}\n',
  "src/main.mjs": 'import { greet } from "./greet.mjs";\n\nconsole.log(greet(process.argv[2] ?? "you"));\n',
  "test/greet.test.mjs":
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\n\ntest("greets by name", () => {\n  assert.match(greet("Ada"), /^Hello Ada/);\n});\n',
};

export const TICKET = {
  title: "Greet people politely",
  kind: "feature",
  touch: "src/greet.mjs, test/polite.test.mjs, docs/features/**",
  verify: "node --test test/polite.test.mjs",
  body: "## Outcome\n\nThe greeting ends with an exclamation mark for everyone.\n\n## Done when\n\n1. Running the app with Ada prints Hello Ada!\n",
};

export const WORK = {
  "src/greet.mjs": 'export function greet(name) {\n  return `Hello ${name}!`;\n}\n',
  "test/polite.test.mjs":
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\n\ntest("ends with an exclamation mark", () => {\n  assert.match(greet("Bo"), /!$/);\n});\n',
  "docs/features/greeting.md": "# Greeting\n\nRun `node src/main.mjs Ada`. It prints Hello Ada!\n",
};

const SAFE_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(CLAUDE|CODEX|ANTIGRAVITY|T3|GIT_|AI_AGENT|NODE_TEST)/.test(name)),
);

export function makeSandbox({ limits = { parallel: 2 } } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "factory-sandbox-")));
  const main = join(root, "app");
  const bin = join(root, "bin");
  const env = {
    ...SAFE_ENV,
    GIT_AUTHOR_NAME: "Sandbox", GIT_AUTHOR_EMAIL: "sandbox@example.invalid",
    GIT_COMMITTER_NAME: "Sandbox", GIT_COMMITTER_EMAIL: "sandbox@example.invalid",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };

  const run = (program, args, { cwd = main, extra = {}, mayFail = false } = {}) => {
    const result = spawnSync(program, args, { cwd, encoding: "utf8", env: { ...env, ...extra } });
    const output = `${result.stdout}${result.stderr}`;
    if (result.status !== 0 && !mayFail) throw new Error(`${program} ${args.join(" ")}\n${output}`);
    return { status: result.status, ok: result.status === 0, output };
  };

  const runAlongside = (program, args, { cwd, extra }) => new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: { ...env, ...extra } });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => { output += text; });
    child.on("error", reject).on("close", (status) => resolve({ status, ok: status === 0, output }));
  });

  const as = (agent, session = agent, start = run) => (program, args, options = {}) =>
    start(join(bin, PROGRAM[agent]), [join(HERE, "exec.mjs"), program, ...args], {
      ...options,
      extra: { [SIGN[agent]]: "1", T3CODE_THREAD_ID: `${agent}-${session}`, ...options.extra },
    });

  const factory = (agent, session) => (args, options = {}) =>
    as(agent, session)(process.execPath, ["factory/cli.mjs", ...args], { mayFail: true, ...options });

  const takeAtOnce = (ids) => {
    const calls = ids.map((id, index) => ({ id, session: `at-once-${index}`, cwd: worktree(`${id}-at-once`) }));
    return Promise.all(calls.map(({ id, session, cwd }) =>
      as("codex", session, runAlongside)(process.execPath, ["factory/cli.mjs", "take", id, "--as", "builder"], { cwd })));
  };

  const write = (folder, files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
  };

  let folders = 0;
  const worktree = (name, base = "main") => {
    folders += 1;
    const folder = join(root, `${name}-${folders}`);
    run("git", ["worktree", "add", "-q", "--detach", folder, base]);
    return folder;
  };

  const seedBranch = (branch, files, message) => {
    const cwd = worktree("fixture", "origin/HEAD");
    const git = (...args) => run("git", args, { cwd });
    write(cwd, files);
    git("add", "-A");
    git("commit", "-qm", message);
    git("push", "-q", "origin", `HEAD:refs/heads/${branch}`);
  };

  const seedProject = (files) => {
    seedBranch("fixture", files, "Project defaults");
    run("git", ["push", "-q", "--no-verify", "origin", "refs/remotes/origin/fixture:refs/heads/main"]);
  };

  const draft = (changes) => {
    const { body, ...fields } = { ...TICKET, ...changes };
    const header = Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join("\n");
    return `---\n${header}\n---\n\n${body}`;
  };

  const seedTicket = (id, changes) => {
    seedBranch(`factory/${id}`, { [`tickets/${id}.md`]: draft({ id, ...changes }) }, `${id} fixture\n\nFactory-Lead: claude none`);
  };

  const newTicket = (changes = {}) => {
    const busy = buildingNow(readLedger(main)).length;
    write(root, { "draft.md": draft({ ...(busy && { touch: `src/free-${busy}.mjs` }), ...changes }) });
    return factory("claude", "lead")(["new", join(root, "draft.md")]);
  };

  const whileOthersAreParked = (id, start) => {
    const others = openIds(main).filter((other) => other !== id && !historyOf(readLedger(main), other).parked);
    const all = (type) => others.forEach((ticket) => record({ type, ticket, why: "another ticket needs its files" }, main));
    all("park");
    const result = start();
    all("unpark");
    return result;
  };

  const build = (id, files = WORK, { agent = "codex", session = "builder", commit = [] } = {}) => {
    const folder = worktree(`${id}-build`);
    const taken = whileOthersAreParked(id, () => factory(agent, session)(["take", id, "--as", "builder"], { cwd: folder }));
    if (!taken.ok) return { folder, ...taken };
    write(folder, files);
    as(agent, session)("git", ["add", "-A"], { cwd: folder });
    as(agent, session)("git", ["commit", "-q", "-m", "work", ...commit], { cwd: folder });
    return { folder, ...factory(agent, session)(["submit", id], { cwd: folder }) };
  };

  const take = (id, role, agent) => {
    const folder = worktree(`${id}-${role}-${agent}`);
    const start = () => factory(agent, role)(["take", id, "--as", role], { cwd: folder });
    return { folder, ...(role === "builder" ? whileOthersAreParked(id, start) : start()) };
  };

  const prove = (id, agent = "antigravity") => {
    const { folder } = take(id, "verifier", agent);
    return { folder, ...factory(agent, "verifier")(["evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada!"], { cwd: folder }) };
  };

  const review = (id, agent = "claude", extra = []) => {
    const { folder } = take(id, "reviewer", agent);
    return { folder, ...factory(agent, "reviewer")(["review", id, "--summary", "Read the change and ran it with odd names.", "--tried", "empty name prints Hello !", ...extra], { cwd: folder }) };
  };

  const gate = (id) => {
    run("git", ["fetch", "-q", "--prune", "origin"]);
    return run(process.execPath, ["factory/cli.mjs", "gate", "--base", "origin/main", "--head", `origin/factory/${id}`], { mayFail: true });
  };

  mkdirSync(bin, { recursive: true });
  for (const name of Object.values(PROGRAM)) symlinkSync(process.execPath, join(bin, name));
  mkdirSync(main);
  run("git", ["init", "-q", "-b", "main"]);
  write(main, APP);
  run("git", ["add", "-A"]);
  run("git", ["commit", "-q", "-m", "app"]);
  run(process.execPath, [join(KIT, "factory/cli.mjs"), "install", main]);
  const config = readJson(join(main, CONFIG_FILE));
  write(main, { [CONFIG_FILE]: JSON.stringify({ ...config, limits: { ...config.limits, ...limits } }) });
  run("git", ["add", "-A"]);
  run("git", ["commit", "-q", "-m", "factory"]);
  run("git", ["switch", "-q", "main"]);
  run("git", ["merge", "-q", "factory-setup"]);
  run("git", ["clone", "-q", "--bare", main, join(root, "origin.git")]);
  run("git", ["remote", "add", "origin", join(root, "origin.git")]);
  run("git", ["fetch", "-q", "origin"]);
  run("git", ["remote", "set-head", "origin", "main"]);
  run(process.execPath, ["factory/cli.mjs", "setup"]);

  return { root, main, run, as, factory, write, worktree, seedProject, seedTicket, newTicket, build, take, takeAtOnce, prove, review, gate, close: () => rmSync(root, { recursive: true, force: true }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const box = makeSandbox({ limits: {} });
  try {
    for (const command of process.argv.slice(2)) {
      console.log(`$ ${command}`);
      console.log(box.run("/bin/bash", ["-c", command], { mayFail: true }).output.trimEnd());
    }
  } finally {
    box.close();
  }
}
