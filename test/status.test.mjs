import test from "node:test";
import assert from "node:assert/strict";
import { accepted } from "./helpers/expect.mjs";
import { makeSandbox, TICKET } from "./helpers/sandbox.mjs";

const empty = [
  "No open tickets.",
  "To start one, open a Claude thread in this project and describe the change you want.",
  "0 tickets merged so far.",
].join("\n");

test("status explains how to start a ticket only when none are open", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  assert.equal(lead(["status"]).output, `${empty}\n`);
  accepted(box.newTicket());
  assert.equal(lead(["status"]).output, `T-001  to build       next: builder   ${TICKET.title} (fast lane)
       not started
       building 0 min, checking 0 min
0 tickets merged so far.
`);
});

test("status prints the stop reason before the empty ticket list", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  accepted(lead(["stop", "--why", "lunch"]));
  assert.equal(lead(["status"]).output, `STOPPED: lunch\nNo open tickets.\n0 tickets merged so far.\n`);
  accepted(lead(["resume", "--rex-said", "back from lunch"]));
  assert.equal(lead(["status"]).output, `${empty}\n`);
});

test("status uses the singular only for one merged ticket", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  for (const [id, count] of [["T-001", "1 ticket"], ["T-002", "2 tickets"]]) {
    accepted(box.newTicket());
    box.run("git", ["--git-dir", `${box.root}/origin.git`, "update-ref", "refs/heads/main", `refs/heads/factory/${id}`]);
    assert.equal(lead(["status"]).output, empty.replace("0 tickets", count) + "\n");
  }
});
