import test from "node:test";
import assert from "node:assert/strict";
import { record } from "../factory/lib/ledger.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function project(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  const brief = (...args) => {
    const result = lead(["brief", "T-001", ...args]);
    accepted(result);
    return JSON.parse(result.output);
  };
  return { box, lead, brief };
}

test("new explains the choice and saves it even when the history changes", (t) => {
  const { box, brief } = project(t);
  const create = (id, fields, agent, reason) => {
    const result = box.newTicket(fields);
    accepted(result);
    assert.match(result.output, reason);
    const text = box.run("git", ["show", `origin/factory/T-00${id}:tickets/T-00${id}.md`]).output;
    assert.deepEqual(text.match(/^builder: .*$/gm), [`builder: ${agent}`]);
  };
  const small = { difficulty: "small" };
  create(1, small, "codex", /codex.*small.*fast/i);
  record({ type: "submit", ticket: "T-001", by: "codex" }, box.main);
  assert.equal(brief().agent, "codex");
  create(2, small, "antigravity", /antigravity.*small.*fast/i);
  create(3, { ...small, touch: "src/payments.js" }, "codex", /codex.*small.*full/i);
  create(4, { risk: "high" }, "codex", /codex.*normal/i);
  create(5, { difficulty: "hard" }, "claude", /claude.*hard/i);
  record({ type: "submit", ticket: "T-002", by: "antigravity" }, box.main);
  create(6, { ...small, builder: "" }, "codex", /codex.*small.*fast/i);
});

test("invalid difficulty and unexplained overrides create no branch", (t) => {
  const { box, brief } = project(t);
  refused(box.newTicket({ difficulty: "medium" }), /difficulty/);
  const result = box.newTicket({ builder: "claude" });
  refused(result, /codex.*builder_why/s);
  assert.equal(result.status, 1);
  accepted(box.newTicket({ builder: "claude", builder_why: "Codex is unavailable" }));
  assert.equal(brief().agent, "claude");
  assert.match(brief().task, /Codex is unavailable/);
  assert.equal(brief().lane, "fast lane");
  accepted(box.newTicket({ builder: "codex" }));
});

test("legacy tickets retain their builder without an explanation", (t) => {
  const { box, lead, brief } = project(t);
  box.seedTicket("T-001", { builder: "claude" });
  assert.match(lead(["status"]).output, /to build/);
  assert.equal(brief().agent, "claude");
  accepted(box.build("T-001", undefined, { agent: "claude" }));
  accepted(box.prove("T-001"));
  accepted(box.review("T-001", "codex"));
  accepted(box.gate("T-001"));
});

for (const [agent, verifier, reviewer] of [
  ["claude", "antigravity", "codex"],
  ["codex", "antigravity", "claude"],
  ["antigravity", "codex", "claude"],
]) {
  test(`full checks are independent when ${agent} builds`, (t) => {
    const { box, lead, brief } = project(t);
    accepted(box.newTicket({ risk: "high" }));
    accepted(box.build("T-001", undefined, { agent }));
    assert.equal(brief().agent, verifier);
    assert.equal(brief("--as", "reviewer").agent, reviewer);
    refused(lead(["brief", "T-001", "--agent", agent]), /built/);
  });
}

test("fast checks after Antigravity builds go to the least recent checker", (t) => {
  const { box, brief } = project(t);
  accepted(box.newTicket());
  accepted(box.build("T-001", undefined, { agent: "antigravity" }));
  record({ type: "review", ticket: "T-002", by: "claude" }, box.main);
  assert.equal(brief().agent, "codex");
  record({ type: "bounce", ticket: "T-003", by: "codex" }, box.main);
  assert.equal(brief().agent, "claude");
});

test("report counts distinct tickets and attributes each rejected version to its submitter", (t) => {
  const { box, lead } = project(t);
  const empty = lead(["report"]);
  accepted(empty);
  assert.equal(empty.output.match(/0 built, 0 checked, 0 sent back/g)?.length, 3);
  const log = (type, by, fingerprint, at) => record({ type, by, fingerprint, ticket: "T-001" }, box.main, at);
  log("submit", "antigravity", "old", new Date(0));
  log("bounce", "claude", "old");
  log("submit", "codex", "new");
  log("submit", "codex", "new");
  log("evidence", "claude", "new");
  log("bounce", "claude", "new");
  log("bounce", "claude", "new");
  const result = lead(["report", "--hours", "1"]);
  accepted(result);
  assert.match(result.output, /codex.*1 built.*0 checked.*1 sent back/);
  assert.match(result.output, /claude.*0 built.*1 checked.*0 sent back/);
  assert.match(result.output, /antigravity.*0 built.*0 checked.*1 sent back/);
  assert.match(result.output, /2 submitted, 0 failed attempts, 2 sent back/);
});

for (const [name, versions, expected] of [
  ["legacy send-backs use the preceding submission", [["a"], ["b"]], 2],
  ["updated code retains its builder", [["a", "after-update"]], 1],
]) {
  test(name, (t) => {
    const { box, lead } = project(t);
    for (const [fingerprint, updated] of versions) {
      record({ type: "submit", ticket: "T-001", by: "claude", fingerprint }, box.main);
      record({ type: "bounce", ticket: "T-001", by: "codex", fingerprint: updated }, box.main);
    }
    const result = lead(["report"]);
    accepted(result);
    assert.ok(result.output.includes(`0 failed attempts, ${expected} sent back`), result.output);
    assert.ok(result.output.includes(`claude: 1 built, 0 checked, ${expected} sent back`), result.output);
  });
}

test("new shares three planned small jobs before anyone submits", (t) => {
  const { box } = project(t);
  for (const agent of ["codex", "antigravity", "codex"]) {
    const result = box.newTicket({ difficulty: "small" });
    accepted(result);
    assert.ok(result.output.includes(`Builder: ${agent} `), result.output);
  }
});

test("new saves its pick over Unicode whitespace", (t) => {
  const { box, brief } = project(t);
  accepted(box.newTicket({ difficulty: "hard", builder: "\t\u00a0\u2003" }));
  assert.equal(brief().agent, "claude");
});

test("brief refuses the verifier as the full-lane reviewer", (t) => {
  const { box, lead } = project(t);
  accepted(box.newTicket({ risk: "high" }));
  accepted(box.build("T-001"));
  accepted(box.prove("T-001"));
  refused(lead(["brief", "T-001", "--as", "reviewer", "--agent", "antigravity"]), /other check/);
});
