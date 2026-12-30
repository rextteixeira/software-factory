import test from "node:test";
import assert from "node:assert/strict";
import { record } from "../factory/lib/ledger.mjs";
import { timing } from "../factory/lib/timing.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";
import { accepted } from "./helpers/expect.mjs";

test("report uses whole lifetimes, overlapping checks, old bounces and incomplete histories", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  box.seedProject({ "tickets/T-003.md": "Merged" });
  for (const id of ["T-002", "T-004", "T-005", "T-006"]) box.seedTicket(id);
  const add = (ticket, minutes, type, role, by) =>
    record({ ticket, type, role, by }, box.main, new Date(Date.now() - minutes * 60000));
  const put = (...args) => add("T-001", ...args);
  put(90, "new");
  put(80, "take", "builder");
  put(60, "submit");
  put(55, "take", "reviewer", "claude");
  put(50, "take", "verifier", "antigravity");
  put(48, "bounce", undefined, "claude");
  put(45, "evidence", undefined, "antigravity");
  put(40, "take", "builder");
  put(30, "submit");
  put(25, "take", "checker", "claude");
  put(20, "evidence", undefined, "claude");
  put(15, "review", undefined, "claude");
  put(5, "merge");
  add("T-002", 30, "new");
  add("T-002", 25, "submit");
  add("T-002", 20, "take", "checker");
  add("T-002", 10, "review");
  add("T-003", 100, "new");
  add("T-004", 40, "take", "builder");
  add("T-004", 30, "submit");
  add("T-004", 20, "review");
  add("T-005", 30, "new");
  add("T-005", 25, "take", "builder");
  add("T-006", 30, "new");
  add("T-006", 25, "take", "builder");
  add("T-006", 20, "submit");
  add("T-006", 15, "take", "reviewer", "claude");
  add("T-006", 10, "review", undefined, "claude");
  add("T-006", 5, "evidence", undefined, "antigravity");
  const result = box.factory("claude")(["report", "--hours", "1"]);
  accepted(result);
  assert.match(result.output, /T-001.*building 30 min.*checking 20 min.*waiting 35 min.*total 85 min.*2 rounds/);
  assert.match(result.output, /T-002.*building unknown.*checking 10 min.*waiting unknown.*total 30 min/);
  assert.doesNotMatch(result.output, /T-003/);
  assert.match(result.output, /T-004.*building 10 min.*checking unknown.*waiting unknown.*total unknown/);
  assert.match(result.output, /T-005.*building 25 min.*checking 0 min.*waiting 5 min.*total 30 min/);
  assert.match(result.output, /T-006.*building 5 min.*checking unknown.*waiting unknown.*total 30 min/);
});

test("a replacement and late evidence preserve the first take and final record", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  box.seedTicket("T-008");
  for (const ticket of ["T-007", "T-008"]) {
    const put = (minutes, type, role, by) => record({ ticket, type, role, by }, box.main, new Date(Date.now() - minutes * 60000));
    put(60, "new");
    put(60, "take", "builder");
    put(50, "submit");
    put(50, "take", ticket === "T-007" ? "checker" : "verifier", "antigravity");
    if (ticket === "T-007") {
      put(30, "take", "checker", "claude");
      put(22, "evidence", undefined, "claude");
      put(20, "review", undefined, "claude");
      put(19, "finish");
      put(16, "evidence", undefined, "claude");
      put(14, "bounce", undefined, "antigravity");
      put(10, "merge");
    } else {
      put(45, "take", "reviewer", "claude");
      put(40, "bounce", undefined, "claude");
      put(40, "park");
      put(38, "unpark");
      put(30, "take", "builder");
      put(25, "evidence", undefined, "antigravity");
      put(15, "submit");
    }
  }
  const result = box.factory("claude")(["report"]);
  accepted(result);
  assert.match(result.output, /T-007.*building 10 min.*checking 30 min.*waiting 10 min.*total 50 min/);
  assert.match(result.output, /T-008.*building 25 min.*checking 25 min.*waiting 10 min.*total 60 min.*2 rounds/);
});

test("status counts a second check only from its own take, and only until it is parked", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const shown = [];
  const put = (ticket, minutes, type, role, by = "claude") =>
    record({ ticket, type, role, by }, box.main, new Date(Date.now() - minutes * 60000));
  for (const [id, expected, ...later] of [
    ["T-001", 5, [40, "finish"], [30, "take", "checker"], [20, "park"], [10, "unpark"]],
    ["T-002", 5, [40, "finish"], [35, "evidence"], [30, "take", "checker"], [20, "close"], [10, "unpark"]],
    ["T-003", 5, [40, "finish"], [30, "take", "checker"], [20, "finish"]],
    ["T-004", 15, [10, "take", "checker"]],
  ]) {
    box.seedTicket(id);
    for (const event of [[90, "new"], [80, "take", "builder"], [60, "submit"], [55, "take", "checker"], [50, "review"], ...later]) put(id, ...event);
    shown.push([id, `building 20 min, checking ${expected} min`]);
  }
  const [status, report] = ["status", "report"].map((command) => box.factory("claude")([command]).output);
  for (const [id, times] of shown) {
    assert.match(status, new RegExp(`${id} .*\\n.*\\n +${times}\\n`));
    assert.ok(report.includes(`- ${id}: ${times}, waiting`), report);
  }
});

test("a later take keeps a working verifier's time and the minutes already known", () => {
  const checking = (now, ...later) => {
    const built = [[0, "new"], [1, "take", "builder", "codex"], [3, "submit"]];
    const events = [...built, ...later].map(([at, type, role, by]) => ({ at: new Date(at * 60000).toISOString(), type, role, by }));
    return timing(events, false, now * 60000)[0];
  };
  const verified = [[4, "take", "verifier", "antigravity"], [5, "evidence", undefined, "antigravity"]];
  const reviewed = [[10, "take", "reviewer", "claude"], [11, "review", undefined, "claude"]];
  assert.equal(checking(22, ...verified, ...reviewed, [20, "evidence", undefined, "antigravity"], [21, "finish"]), "building 2 min, checking 16 min");
  const checks = [[4, "take", "checker", "claude"], [9, "review", undefined, "claude"], [15, "take", "checker", "antigravity"]];
  assert.equal(checking(18, ...checks), "building 2 min, checking 8 min");
  assert.equal(checking(22, ...checks, [21, "finish"]), "building 2 min, checking 5 min");
  assert.equal(checking(22, [4, "take", "checker", "claude"], [21, "finish"]), "building 2 min, checking unknown");
  const replaced = [[4, "take", "checker", "claude"], [6, "evidence", undefined, "claude"], [10, "take", "checker", "antigravity"]];
  assert.equal(checking(22, ...replaced, [12, "review", undefined, "antigravity"]), "building 2 min, checking 8 min");
  const resubmitted = [[6, "take", "builder", "codex"], [8, "submit"], [9, "evidence", undefined, "antigravity"]];
  assert.equal(checking(22, ...verified, ...resubmitted, ...reviewed), "building 4 min, checking 2 min");
  const both = [[4, "take", "verifier", "claude"], [5, "take", "reviewer", "claude"], [7, "evidence", undefined, "claude"], [8, "review", undefined, "claude"]];
  assert.equal(checking(60, ...both), "building 2 min, checking 4 min");
  for (const stopped of ["park", "close"]) {
    for (const next of [["verifier", "antigravity"], ["reviewer", "claude"]]) {
      const resumed = [[6, stopped], [49, "unpark"], [50, "take", ...next]];
      assert.equal(checking(51, ...verified, ...resumed), "building 2 min, checking 2 min");
    }
  }
});

test("report separates finished checks, parked builds and repeated submissions", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  box.seedProject({ "tickets/T-003.md": "Merged" });
  for (const id of ["T-001", "T-002", "T-004"]) box.seedTicket(id);
  const add = (ticket, minutes, type, role) =>
    record({ ticket, type, role }, box.main, new Date(Date.now() - minutes * 60000));
  for (const id of ["T-001", "T-002", "T-003", "T-004", "T-005"]) add(id, 90, "new");
  add("T-001", 80, "take", "builder");
  add("T-001", 75, "take", "builder");
  add("T-001", 70, "submit");
  add("T-001", 65, "submit");
  for (const start of [60, 20]) {
    add("T-001", start, "take", "reviewer");
    add("T-001", start - 5, "review");
    add("T-001", start - 6, "finish");
  }
  add("T-002", 75, "take", "builder");
  add("T-002", 60, "park");
  add("T-004", 50, "take", "verifier");
  add("T-004", 45, "evidence");
  const result = box.factory("claude")(["report"]);
  accepted(result);
  assert.doesNotMatch(result.output, /T-005/);
  assert.match(result.output, /T-001.*building 10 min.*checking 10 min.*waiting 70 min.*1 round/);
  assert.match(result.output, /T-002.*building 15 min.*waiting 75 min/);
  assert.match(result.output, /T-003.*waiting unknown.*total unknown/);
  assert.match(result.output, /T-004.*building unknown.*checking 5 min.*waiting unknown.*unknown rounds/);
});
