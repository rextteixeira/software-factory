import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, DEFAULTS, readJson } from "../factory/lib/config.mjs";
import { laneOf, listProblems } from "../factory/lib/lane.mjs";
import { historyOf, readLedger } from "../factory/lib/ledger.mjs";
import { parseTicket } from "../factory/lib/ticket.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

const id = "T-001";
const risky = { risk: "high" };
const fullLane = { payments: "pay(?!load)" };

function project(t, changes) {
  const box = makeSandbox();
  t.after(() => box.close());
  accepted(box.newTicket(changes));
  const lead = (...args) => box.factory("claude", "lead")(args);
  const shows = (pattern, ...args) => {
    const result = lead(...args);
    accepted(result);
    assert.match(result.output, pattern);
  };
  const brief = (...args) => JSON.parse(lead("brief", id, ...args).output);
  const sendBack = (role, agent, ...problems) => {
    const { folder, ...taken } = box.take(id, role, agent);
    accepted(taken);
    return problems.map((why) => box.factory(agent, role)(["bounce", id, "--class", "greeting", "--why", why, "--repro", "node src/main.mjs"], { cwd: folder })).at(-1);
  };
  return { box, lead, shows, brief, sendBack };
}

const header = (fields) => {
  const touch = fields.startsWith("touch:") ? "" : "touch: src/greet.mjs\n";
  return parseTicket(`---\ntitle: Greet people\nkind: chore\n${touch}${fields}\n---\n`);
};
const planned = (fields, config = DEFAULTS) => laneOf({ ticket: header(fields), work: [] }, config);

test("the ticket's own facts pick the lane, and nothing in it can ask for the fast one", () => {
  assert.equal(planned("").name, "fast");
  assert.equal(planned("risk: normal\ngates: no\nchanges_tests: yes").name, "fast");
  for (const fact of ["risk: high", "gates: yes"]) {
    assert.deepEqual(planned(`${fact}\nlane: fast\nfast: yes`), { name: "full", why: fact });
  }
  assert.equal(planned("touch: src/payments.mjs, lib/deleteUser.py").name, "fast");
  assert.deepEqual(planned("touch: docs/a.md, src/Payments/**", { fullLane }), { name: "full", why: "src/Payments/** matches payments" });
});

test("when the script can't tell, it picks the full lane", () => {
  assert.equal(laneOf({ ticket: null, work: [] }, DEFAULTS).name, "full");
  for (const fields of ["risk: low", "Risk: high", "gates: yes, tell Rex", "changes_tests: y", "changes-tests: yes", "gates: yes\ngates: no", "risk: high\nrisk: normal",
    "touch: src/payments.mjs\ntouch: docs/a.md", "Touch: src/payments.mjs", "touch : src/payments.mjs", "  src/payments.mjs", "- src/payments.mjs", "touches: src/payments.mjs", "risk: high\r"]) {
    assert.equal(planned(fields).name, "full", fields);
  }
  for (const pattern of ["(", null, 5]) {
    const broken = { payments: pattern };
    assert.equal(planned("", { fullLane: broken }).name, "full");
    assert.match(listProblems(broken).join(), /^fullLane: payments /);
  }
});

test("new projects and this one start with no full-lane list and room for 1500 lines", (t) => {
  const { box } = project(t);
  for (const config of [DEFAULTS, readJson(CONFIG_FILE), readJson(join(box.main, CONFIG_FILE))]) {
    assert.deepEqual([config.fullLane, config.limits.lines], [{}, 1500]);
  }
  assert.equal(parseTicket(readFileSync("tickets/TEMPLATE.md", "utf8")).lines, null);
});

test("one review by an agent that built nothing proves a fast ticket", (t) => {
  const { box, lead, shows, brief } = project(t);
  shows(/T-001.*next: builder.*\(fast lane\)/, "status");
  refused(box.take(id, "checker", "claude"), /Nothing has been built/);
  accepted(box.build(id));
  shows(/T-001.*next: checker.*\(fast lane\)/, "status");
  const handoff = brief();
  assert.deepEqual([handoff.role, handoff.agent, handoff.lane], ["checker", "antigravity", "fast lane"]);
  assert.match(handoff.task, /factory-check\/SKILL\.md[\s\S]*take T-001 --as checker/);
  refused(box.take(id, "checker", "codex"), /codex built this, so it can't check it/);
  const { folder, ...taken } = box.take(id, "checker", handoff.agent);
  accepted(taken);
  const checker = (...args) => box.factory(handoff.agent, "checker")(args, { cwd: folder });
  const before = box.gate(id);
  refused(before, /\[review\]/);
  assert.doesNotMatch(before.output, /\[evidence\]/);
  accepted(checker("review", id, "--summary", "Read the change and ran it with odd names.", "--tried", "an empty name"));
  accepted(box.gate(id));
  accepted(lead("finish", id));
  shows(/T-001 is proven\. Next step: rex\. ready to merge\nThis ticket is in the fast lane\./, "brief", id);
  box.run("git", ["--git-dir", `${box.root}/origin.git`, "update-ref", "refs/heads/main", `refs/heads/factory/${id}`]);
  shows(/Only 1 of 2 supervised tickets/, "night");
});

test("a fast ticket becomes full once a changed file matches main's list, and one checker is no longer enough", (t) => {
  const { box, shows, brief } = project(t);
  accepted(box.build(id));
  for (const step of [box.prove, box.review]) accepted(step(id, "claude"));
  accepted(box.gate(id));
  const config = readJson(join(box.main, CONFIG_FILE));
  box.seedProject({ [CONFIG_FILE]: JSON.stringify({ ...config, fullLane: { greetings: "greet\\.mjs" } }) });
  refused(box.gate(id), /\[second-agent\]/);
  shows(/T-001.*next: verifier.*\(full lane, src\/greet\.mjs matches greetings\)/, "status");
  refused(box.take(id, "checker", "antigravity"), /full lane, src\/greet\.mjs matches greetings/);
  assert.equal(brief().agent, "antigravity");
  accepted(box.prove(id, "antigravity"));
  accepted(box.gate(id));
});

test("in the full lane both checkers finish before the builder gets every problem", (t) => {
  const { box, lead, shows, brief, sendBack } = project(t, risky);
  shows(/T-001.*\(full lane, risk: high\)/, "status");
  accepted(box.build(id));
  shows(/T-001.*next: verifier/, "status");
  assert.match(sendBack("reviewer", "claude", "Empty name").output, /The verifier finishes first/);
  shows(/T-001.*sent back.*next: verifier/, "status");
  assert.deepEqual([brief().role, brief().agent, brief("--as", "builder").role], ["verifier", "antigravity", "builder"]);
  assert.match(sendBack("verifier", "antigravity", "Wrong mark").output, /goes back to the builder/);
  shows(/T-001.*sent back.*next: builder/, "status");
  assert.match(brief().task, /Empty name[\s\S]*Wrong mark/);
  assert.equal(historyOf(readLedger(box.main), id).bounces, 1);

  const rebuild = (round) => accepted(box.build(id, { "src/greet.mjs": `${WORK["src/greet.mjs"]}export const round = ${round};\n` }, { session: `round-${round}` }));
  rebuild(2);
  assert.match(sendBack("verifier", "antigravity", "Still wrong").output, /The reviewer finishes first/);
  shows(/T-001.*sent back.*next: reviewer/, "status");
  accepted(box.review(id));
  shows(/T-001.*sent back.*next: builder/, "status");
  rebuild(3);
  accepted(box.prove(id));
  assert.match(sendBack("reviewer", "claude", "Third time", "Found with it").output, /sent back 3 times, so it is parked/);
  assert.equal(readLedger(box.main).filter((event) => event.type === "park").length, 1);
  accepted(lead("unpark", id, "--rex-said", "once more"));
  assert.match(brief().task, /Third time[\s\S]*Found with it/);
});

test("a repeated touch line can't hide a listed file from the full lane", (t) => {
  const { box, shows } = project(t, { touch: `src/payments.mjs\ntouch: ${TICKET.touch}` });
  accepted(box.build(id));
  shows(/T-001.*next: verifier.*\(full lane, "touch: .*" is unclear\)/, "status");
  for (const step of [box.prove, box.review]) accepted(step(id, "claude"));
  refused(box.gate(id), /\[second-agent\]/);
});

test("a full ticket needs another agent for the proof", (t) => {
  const { box, brief } = project(t, risky);
  accepted(box.build(id, WORK, { agent: "antigravity" }));
  assert.deepEqual([brief().agent, brief("--as", "reviewer").agent], ["codex", "claude"]);
  for (const step of [box.prove, box.review]) accepted(step(id, "claude"));
  refused(box.gate(id), /\[second-agent\] The full lane needs every result proven by a different agent/);
  accepted(box.review(id, "codex"));
  accepted(box.gate(id));
});

test("after a fix the same checker sees what was sent back and only what changed", (t) => {
  const { box, lead, shows, brief, sendBack } = project(t);
  const fix = (round, options) => accepted(box.build(id, { "src/greet.mjs": `${WORK["src/greet.mjs"]}export const round = ${round};\n` }, { session: `round-${round}`, ...options }));
  accepted(box.build(id));
  assert.doesNotMatch(brief().task, /git diff/);
  accepted(sendBack("checker", "claude", "Empty name", "Wrong mark"));
  fix(2);
  const { agent, task } = brief();
  assert.equal(agent, "claude");
  assert.match(task, /claude[\s\S]*Empty name[\s\S]*Wrong mark/);
  const commands = task.match(/^git diff .*$/gm);
  assert.equal(commands.length, 1);
  const { folder, ...taken } = box.take(id, "checker", "claude");
  accepted(taken);
  const diff = box.run("/bin/bash", ["-c", commands[0]], { cwd: folder }).output;
  assert.match(diff, /^\+export const round = 2;$/m);
  assert.deepEqual(diff.match(/^diff --git .*$/gm), ["diff --git a/src/greet.mjs b/src/greet.mjs"]);
  refused(box.gate(id), /\[review\]/);
  accepted(box.review(id, "claude"));
  accepted(box.gate(id));
  fix(3, { agent: "claude" });
  refused(box.gate(id), /older review is for different code/);
  assert.equal(brief().agent, "antigravity");
  assert.match(brief().task, /^git diff /m);
  assert.doesNotMatch(brief().task, /Empty name/);
  accepted(sendBack("checker", "antigravity", "Too cheerful"));
  accepted(lead("overrule", id, "--rex-said", "cheerful is fine"));
  fix(4);
  assert.doesNotMatch(brief().task, /Too cheerful/);
  shows(/T-001.*needs review.*next: checker/, "status");
});

test("close hides a ticket and frees its files until unpark", (t) => {
  const { box, lead, shows, brief } = project(t);
  accepted(box.newTicket({ touch: TICKET.touch }));
  shows(/T-002.*next: waiting/, "status");
  accepted(box.take(id, "builder", "codex"));
  refused(lead("close", id), /--why/);
  accepted(lead("close", id, "--why", "not needed"));
  for (const command of ["status", "next"]) assert.doesNotMatch(lead(command).output, /T-001/);
  shows(/T-002.*next: builder/, "status");
  refused(box.take(id, "builder", "codex"), /T-001 is closed: not needed/);
  accepted(box.run("git", ["ls-remote", "--exit-code", "origin", "refs/heads/factory/T-001"]));
  refused(lead("close", id, "--why", "again"), /not an open ticket/);
  accepted(lead("unpark", id, "--rex-said", "bring it back"));
  shows(/T-001.*to build.*next: builder/, "status");
  assert.equal(brief().role, "builder");
});
