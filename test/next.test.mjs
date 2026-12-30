import test from "node:test";
import assert from "node:assert/strict";
import { record, writeFlag } from "../factory/lib/ledger.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function setup(t) {
  const box = makeSandbox({ limits: { parallel: 1, bounces: 0 } });
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  return { box, run: (...args) => {
    const result = lead(args);
    accepted(result);
    return result.output.trim();
  } };
}

test("next budgets new and running builders and explains waits", (t) => {
  const { box, run } = setup(t);
  assert.equal(run("next"), "No open tickets.");
  accepted(box.newTicket());
  accepted(box.newTicket());
  accepted(box.newTicket({ touch: "src/free.mjs" }));
  const plan = run("next");
  assert.ok(plan.startsWith(run("brief", "T-001")));
  assert.match(plan, /T-002 .*T-001.*same files/);
  assert.match(plan, /T-003 .*limit/);
  accepted(box.factory("codex")(["take", "T-001", "--as", "builder"], { cwd: box.worktree("builder") }));
  assert.match(run("next"), /T-001 .*builder.*codex.*started \d+ min ago/);
  assert.doesNotMatch(run("next"), /"task"/);
  assert.ok(run("next", "--all").includes(run("brief", "T-001", "--replace")));
  run("park", "T-001", "--why", "pick a name");
  assert.match(run("next"), /T-001 .*rex.*pick a name/i);
  assert.ok(run("next").includes(run("brief", "T-002")));
});

test("full lane prints both briefs, then only outstanding work", (t) => {
  const { box, run } = setup(t);
  const id = "T-001";
  accepted(box.newTicket({ risk: "high" }));
  accepted(box.build(id));
  const pair = run("next");
  for (const role of ["verifier", "reviewer"]) assert.ok(pair.includes(run("brief", id, "--as", role)));
  record({ type: "take", ticket: id, role: "reviewer", by: "antigravity" }, box.main);
  assert.ok(run("next").includes(run("brief", id, "--as", "verifier", "--agent", "claude")));
  accepted(box.take(id, "reviewer", "claude"));
  assert.match(run("next"), /T-001 .*reviewer.*claude.*min ago/);
  assert.doesNotMatch(run("next"), /"role": "reviewer"/);
  accepted(box.prove(id));
  assert.doesNotMatch(run("next"), /"task"/);
  accepted(box.review(id));
  assert.match(run("next"), /node factory\/cli.mjs finish T-001/);
});

test("fast checker stays active between evidence and review", (t) => {
  const { box, run } = setup(t);
  const id = "T-001";
  accepted(box.newTicket());
  accepted(box.build(id));
  assert.equal(run("next"), run("brief", id));
  const { folder } = box.take(id, "checker", "antigravity");
  accepted(box.factory("antigravity", "checker")(["evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada!"], { cwd: folder }));
  assert.match(run("next"), /^T-001 checker antigravity started \d+ min ago$/);
  assert.match(run("next", "--all"), /take T-001 --as checker --replace/);
});

test("an expired night holds only builders during the two-hour cutoff", (t) => {
  const { box, run } = setup(t);
  accepted(box.newTicket());
  accepted(box.build("T-001"));
  accepted(box.newTicket({ touch: "src/free.mjs" }));
  accepted(box.newTicket({ touch: "src/name.mjs" }));
  run("park", "T-003", "--why", "pick a name");
  const night = (hours) => writeFlag("night", { queue: [], until: new Date(Date.now() - hours * 3600000) }, box.main);
  night(-1);
  assert.ok(run("next").includes(run("brief", "T-002")));
  night(1);
  const late = run("next");
  assert.match(late, /node factory\/cli.mjs report/);
  assert.match(late, /T-003 .*rex.*pick a name/);
  assert.ok(late.includes(run("brief", "T-001")));
  assert.doesNotMatch(late, /"role": "builder"/);
  night(9);
  assert.ok(run("next").includes(run("brief", "T-002")));
  accepted(box.take("T-002", "builder", "codex"));
  assert.match(run("next"), /T-002 builder codex started/);
});

test("a limit park keeps the other check running after unpark", (t) => {
  const { box, run } = setup(t);
  accepted(box.newTicket({ risk: "high" }));
  accepted(box.build("T-001"));
  accepted(box.take("T-001", "verifier", "antigravity"));
  const { folder } = box.take("T-001", "reviewer", "claude");
  accepted(box.factory("claude", "reviewer")(["bounce", "T-001", "--class", "name", "--why", "Empty name", "--repro", "node src/main.mjs ''"], { cwd: folder }));
  run("unpark", "T-001", "--rex-said", "continue");
  assert.match(run("next"), /T-001 verifier antigravity started/);
  assert.doesNotMatch(run("next"), /"role": "verifier"/);
});

test("two full-lane builders leave no independent second check", (t) => {
  const { box, run } = setup(t);
  accepted(box.newTicket({ risk: "high" }));
  accepted(box.build("T-001"));
  accepted(box.build("T-001", { "docs/features/greeting.md": "# Greeting\n\nRun with Ada.\n" }, { agent: "claude" }));
  const reason = /nobody independent.*second check.*park/i;
  const plan = run("next");
  assert.match(plan, reason);
  assert.doesNotMatch(plan, /"task"/);
  refused(box.factory("claude", "lead")(["brief", "T-001"]), reason);
});

test("a queued builder gets the last slot ahead of an earlier unqueued ticket", (t) => {
  const { box, run } = setup(t);
  accepted(box.newTicket());
  accepted(box.newTicket({ touch: "src/free.mjs" }));
  writeFlag("night", { queue: ["T-002"], until: new Date(Date.now() + 3600000) }, box.main);
  const plan = run("next");
  assert.ok(plan.includes(run("brief", "T-002")), plan);
  assert.ok(!plan.includes(run("brief", "T-001")));
});

test("submit releases a running checker from the previous version", (t) => {
  const { box, run } = setup(t);
  accepted(box.newTicket());
  accepted(box.build("T-001"));
  record({ type: "take", ticket: "T-001", role: "checker", by: "claude" }, box.main);
  record({ type: "submit", ticket: "T-001", by: "codex" }, box.main);
  assert.equal(run("next"), run("brief", "T-001"));
});

test("Rex committing alongside one builder leaves both full-lane checks available", (t) => {
  const { box, run } = setup(t);
  const id = "T-001";
  accepted(box.newTicket({ risk: "high" }));
  const built = box.build(id);
  accepted(built);
  const cwd = built.folder;
  box.write(cwd, { "docs/features/greeting.md": "# Greeting\n\nRun with Ada.\n" });
  box.run("git", ["commit", "--no-verify", "-am", "Update greeting\n\nFactory-Builder: rex none"], { cwd });
  box.run("git", ["push", "origin", "HEAD:factory/T-001"], { cwd });
  const plan = run("next");
  for (const [role, agent] of [["verifier", "antigravity"], ["reviewer", "claude"]]) {
    assert.ok(plan.includes(run("brief", id, "--as", role, "--agent", agent)), plan);
  }
});
