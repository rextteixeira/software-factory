import test from "node:test";
import assert from "node:assert/strict";
import { record } from "../factory/lib/ledger.mjs";
import { accepted } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function setup(t) {
  const box = makeSandbox({ limits: { parallel: 1 } });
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
