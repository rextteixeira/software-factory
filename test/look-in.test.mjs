import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, DEFAULTS, readConfig, readJson } from "../factory/lib/config.mjs";
import { record } from "../factory/lib/ledger.mjs";
import { parseTicket, ticketProblems } from "../factory/lib/ticket.mjs";
import { accepted } from "./helpers/expect.mjs";
import { makeSandbox, TICKET } from "./helpers/sandbox.mjs";

function sandbox(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  return box;
}

test("brief gives no role a deadline", (t) => {
  const box = sandbox(t);
  accepted(box.newTicket());
  for (const role of ["builder", "checker", "verifier", "reviewer"]) {
    const result = box.factory("claude")(["brief", "T-001", "--as", role]);
    accepted(result);
    assert.doesNotMatch(JSON.parse(result.output).task, /time|minutes|deadline/i);
  }
});

test("new removes obsolete minutes from the header alone", (t) => {
  const box = sandbox(t);
  accepted(box.newTicket({ minutes: 9000, body: TICKET.body + "\nminutes: 10\n" }));
  const text = box.run("git", ["show", "origin/factory/T-001:tickets/T-001.md"]).output;
  assert.doesNotMatch(text.split("---")[1], /^minutes:/m);
  assert.match(text, /minutes: 10\n$/);
  assert.doesNotMatch(readFileSync("tickets/TEMPLATE.md", "utf8"), /^minutes:/m);
});

test("new assigns the id and drops minutes even with a space after the closing delimiter", (t) => {
  const box = sandbox(t);
  const draft = readFileSync("tickets/TEMPLATE.md", "utf8").replace("\n---\n", "\nminutes: 9000\n--- \n");
  box.write(box.root, { "draft.md": draft });
  accepted(box.factory("claude", "lead")(["new", join(box.root, "draft.md")]));
  const text = box.run("git", ["show", "origin/factory/T-001:tickets/T-001.md"]).output;
  assert.equal(parseTicket(text).id, "T-001");
  assert.doesNotMatch(text, /^minutes:/m);
});

test("old tickets still validate and have no minutes field", () => {
  const ticket = parseTicket(readFileSync("tickets/T-002.md", "utf8"));
  assert.deepEqual(ticketProblems(ticket, DEFAULTS), []);
  assert.equal(ticket.minutes, undefined);
});

test("the kit and new projects look in after 60 minutes", (t) => {
  const box = sandbox(t);
  for (const config of [DEFAULTS, readJson(CONFIG_FILE), readJson(join(box.main, CONFIG_FILE))]) {
    assert.equal(config.lookInAfterMinutes, 60);
    assert.equal(config.limits.minutes, undefined);
  }
});

test("the old project setting is a fallback for the look-in time", (t) => {
  const box = sandbox(t);
  for (const lookInAfterMinutes of [undefined, 12]) {
    box.write(box.main, { [CONFIG_FILE]: JSON.stringify({ limits: { minutes: 7 }, lookInAfterMinutes }) });
    box.run("git", ["add", CONFIG_FILE]);
    const tree = box.run("git", ["write-tree"]).output.trim();
    assert.equal(readConfig(box.main, tree).lookInAfterMinutes, lookInAfterMinutes ?? 7);
  }
});

function builderStarted(box, minutes) {
  record({ type: "take", ticket: "T-001", role: "builder" }, box.main, new Date(Date.now() - minutes * 60_000));
}

test("status suggests a look only past the threshold, using the latest take", (t) => {
  const box = sandbox(t);
  accepted(box.newTicket());
  const lead = box.factory("claude");
  builderStarted(box, 87);
  assert.match(lead(["status"]).output, /started 87 min ago, worth a look$/m);
  builderStarted(box, 60);
  assert.match(lead(["status"]).output, /started 60 min ago$/m);
});

test("sent back keeps the reason and times only the returning builder", (t) => {
  const box = sandbox(t);
  accepted(box.newTicket());
  accepted(box.build("T-001"));
  const reviewer = box.take("T-001", "reviewer", "claude");
  accepted(reviewer);
  accepted(box.factory("claude", "reviewer")(["bounce", "T-001", "--class", "name", "--why", "Empty greeting", "--repro", "node src/main.mjs ''"], { cwd: reviewer.folder }));
  const lead = box.factory("claude");
  assert.doesNotMatch(lead(["status"]).output, /started/);
  builderStarted(box, 74);
  const status = lead(["status"]).output;
  assert.match(status, /sent back/);
  assert.match(status, /Empty greeting/);
  assert.match(status, /started 74 min ago, worth a look/);
  assert.doesNotMatch(status, /over its|limit|cancel/i);
});
