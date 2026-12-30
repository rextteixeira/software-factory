import test from "node:test";
import assert from "node:assert/strict";
import { record } from "../factory/lib/ledger.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";
import { accepted } from "./helpers/expect.mjs";

test("report uses whole lifetimes, overlapping checks, old bounces and incomplete histories", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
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
