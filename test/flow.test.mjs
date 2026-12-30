import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

let box;
let lead;
let count = 0;
const proven = [];

before(() => {
  box = makeSandbox();
  lead = box.factory("claude", "lead");
});
after(() => box.close());

function ticket(changes) {
  accepted(box.newTicket(changes));
  count += 1;
  return `T-${String(count).padStart(3, "0")}`;
}

const bounce = (id, agent, why = "An empty name prints Hello !") => {
  const { folder } = box.take(id, "reviewer", agent);
  return box.factory(agent, "reviewer")(["bounce", id, "--class", "empty-name", "--why", why, "--repro", "node src/main.mjs ''"], { cwd: folder });
};
const agentFor = (id, role) => JSON.parse(lead(["brief", id, "--as", role]).output).agent;
const statusOf = (id) => lead(["status"]).output.split("\n").find((line) => line.startsWith(id));

function merge(id) {
  const folder = box.worktree("merge");
  const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: folder });
  git("fetch", "-q", "origin");
  git("checkout", "-q", "--detach", "origin/main");
  git("merge", "-q", "--squash", `origin/factory/${id}`);
  git("commit", "-qm", id);
  git("push", "-q", "origin", "HEAD:main");
}

function png(width) {
  const chunk = (type, data) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(randomBytes(width))), chunk("IEND", Buffer.alloc(0))]);
}

test("high risk needs three agents, and the brief picks the missing one", () => {
  const two = "## Outcome\n\nThe greeting ends with an exclamation mark for everyone.\n\n## Done when\n\n1. Running the app with Ada prints Hello Ada!\n2. Running the app with Bo prints Hello Bo!\n";
  const id = ticket({ risk: "high", body: two });
  accepted(box.build(id, WORK, { agent: "claude" }));
  const prove = (agent, result, name) => {
    const { folder } = box.take(id, "verifier", agent);
    accepted(box.factory(agent, "verifier")(["evidence", id, "--covers", result, "--run", `node src/main.mjs ${name}`, "--expect", `Hello ${name}!`], { cwd: folder }));
  };
  prove("codex", "1", "Ada");
  prove("antigravity", "2", "Bo");
  accepted(box.review(id, "codex"));
  refused(box.gate(id), /\[second-agent\]/);
  assert.match(statusOf(id), /needs proof/);
  assert.equal(agentFor(id, "verifier"), "antigravity");
  prove("antigravity", "1", "Ada");
  accepted(box.gate(id));
  proven.push(id);
});

test("Rex can overrule the rejections so far, from the main folder, but not later ones", () => {
  const id = ticket();
  accepted(box.build(id));
  accepted(box.prove(id));
  refused(lead(["overrule", id, "--rex-said", "fine"]), /nothing to overrule/);
  accepted(bounce(id, "claude", "Too cheerful"));
  refused(lead(["overrule", id]), /Only Rex/);
  accepted(lead(["overrule", id, "--rex-said", "cheerful is fine"]));
  accepted(box.review(id));
  accepted(box.gate(id));
  accepted(bounce(id, "antigravity", "It deletes saved names"));
  refused(box.gate(id), /It deletes saved names/);
  assert.match(statusOf(id), /sent back/);
  accepted(lead(["park", id, "--why", "test over"]));
});

test("sent back work can be fixed, gets fresh tries, and parks after too many rounds", () => {
  const id = ticket();
  accepted(box.build(id));
  for (const round of [1, 2, 3]) {
    const result = bounce(id, "claude", `Round ${round}`);
    accepted(result);
    if (round === 3) assert.match(result.output, /parked for Rex/);
    else {
      assert.match(result.output, /goes back to the builder/);
      const text = `${WORK["src/greet.mjs"]}export const round = ${round};\n`;
      accepted(box.build(id, { "src/greet.mjs": text }, { session: `round-${round}` }));
    }
  }
  assert.match(statusOf(id), /parked/);
});

test("a second builder can't take a ticket that is being built, unless it replaces the first", () => {
  const id = ticket();
  accepted(box.take(id, "builder", "codex"));
  const other = box.worktree("other");
  const take = (...extra) => box.factory("antigravity", "builder")(["take", id, "--as", "builder", ...extra], { cwd: other });
  refused(take(), /Another builder has had T-\d+/);
  accepted(take("--replace"));
  accepted(lead(["park", id, "--why", "test over"]));
});

test("a parked number is never used again", () => {
  const old = `T-${String(count).padStart(3, "0")}`;
  box.run("git", ["--git-dir", join(box.root, "origin.git"), "branch", "-D", `factory/${old}`]);
  const id = ticket();
  assert.notEqual(id, old);
  assert.match(statusOf(id), /to build/);
  refused(lead(["park", "T-999", "--why", "nothing"]), /not an open ticket/);
  accepted(lead(["park", id, "--why", "test over"]));
});

test("one broken branch does not hide the other tickets", () => {
  const id = ticket();
  const { folder } = box.take(id, "builder", "codex");
  box.write(folder, { "package.json": '{ "name": "x", }' });
  const git = (...args) => box.as("codex", "builder")("git", args, { cwd: folder });
  git("commit", "-qam", "broken");
  git("push", "-q", "origin", `HEAD:refs/heads/factory/${id}`);
  const result = lead(["status"]);
  accepted(result);
  assert.match(result.output, /T-002/);
  refused(box.gate(id), /not valid JSON/);
  accepted(lead(["park", id, "--why", "test over"]));
});

test("moving a file with an old silenced check is fine, adding a new one is not", () => {
  const hush = `// ${["eslint", "disable"].join("-")}`;
  const folder = box.worktree("seed");
  box.write(folder, { "src/old.mjs": `${hush} no-eval\nexport const add = (a, b) => a + b;\n` });
  const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: folder });
  git("fetch", "-q", "origin");
  git("stash", "-q", "-u");
  git("checkout", "-q", "--detach", "origin/main");
  git("stash", "pop", "-q");
  git("add", "-A");
  git("commit", "-qm", "seed");
  git("push", "-q", "origin", "HEAD:main");
  const move = { kind: "refactor", verify: "", touch: "src/**" };
  const build = (extra) => {
    const id = ticket(move);
    const { folder: tree } = box.take(id, "builder", "codex");
    box.run("mkdir", ["-p", "src/math"], { cwd: tree });
    box.run("git", ["mv", "src/old.mjs", "src/math/add.mjs"], { cwd: tree });
    if (extra) appendFileSync(join(tree, "src/math/add.mjs"), extra);
    box.as("codex", "builder")("git", ["commit", "-qam", "move"], { cwd: tree });
    const result = box.factory("codex", "builder")(["submit", id], { cwd: tree });
    lead(["park", id, "--why", "test over"]);
    return result;
  };
  accepted(build());
  refused(build(`${hush} no-undef\n`), /\[silenced-check\] src\/math\/add.mjs:3/);
});

test("pictures work even when the project ignores them, and big ones are refused cleanly", () => {
  const id = ticket();
  accepted(box.build(id));
  const { folder } = box.take(id, "verifier", "antigravity");
  writeFileSync(join(box.root, "exclude"), "*.png\n");
  box.run("git", ["config", "core.excludesFile", join(box.root, "exclude")]);
  const small = join(box.root, "small.png");
  const large = join(box.root, "large.png");
  writeFileSync(small, png(100));
  writeFileSync(large, png(6 * 1024 * 1024));
  const save = (file) => box.factory("antigravity", "verifier")(["evidence", id, "--covers", "1", "--picture", file, "--note", "The greeting on screen"], { cwd: folder });
  refused(save(large), /room for 5.0 MB/);
  refused(save(join(box.root, "missing.png")), /There is no file/);
  accepted(save(small));
  accepted(box.review(id));
  accepted(box.gate(id));
  box.run("git", ["config", "--unset", "core.excludesFile"]);
  proven.push(id);
});

test("the planner can't review its own ticket", () => {
  const id = ticket();
  accepted(box.build(id));
  const folder = box.worktree("planner");
  accepted(lead(["take", id, "--as", "reviewer"], { cwd: folder }));
  refused(lead(["review", id, "--summary", "This all looks right to me.", "--tried", "an empty name"], { cwd: folder }), /You planned this ticket/);
  accepted(lead(["park", id, "--why", "test over"]));
});

test("a night shift runs once two proven tickets are merged, steps, times out and ends", () => {
  refused(lead(["night", "--start"]), /Only 0 of 2/);
  for (const done of proven) merge(done);
  assert.equal(proven.length, 2);
  const id = ticket({ title: "Night work on the greeting", touch: `${TICKET.touch}, src/night.mjs` });
  const start = lead(["night", "--start"]);
  accepted(start);
  assert.match(start.output, new RegExp(`Queue: ${id}`));
  refused(lead(["night", "--start"]), /already on/);
  assert.match(lead(["night"]).output, new RegExp(`${id} next: builder`));
  accepted(lead(["stop", "--why", "smoke"]));
  refused(lead(["night"]), /stopped: smoke/);
  accepted(lead(["resume", "--rex-said", "go on"]));
  const flag = join(box.main, ".git/factory/night.json");
  const shift = (minutes) => writeFileSync(flag, JSON.stringify({ ...JSON.parse(readFileSync(flag, "utf8")), until: new Date(Date.now() + minutes * 60_000).toISOString() }));
  shift(-5);
  refused(lead(["night"]), /Time is up/);
  refused(box.take(id, "builder", "codex"), /night shift is over/);
  shift(-300);
  accepted(box.take(id, "builder", "codex"));
  const report = lead(["report"]);
  accepted(report);
  assert.match(report.output, /Needs your decision[\s\S]*test over[\s\S]*Not finished[\s\S]*Night work/);
  assert.match(lead(["night"]).output, /Ready\. Start it with/);
});
