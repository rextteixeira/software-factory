import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { CONFIG_FILE, DEFAULTS, readJson } from "../factory/lib/config.mjs";
import { laneOf, listProblems } from "../factory/lib/lane.mjs";
import { historyOf, readLedger } from "../factory/lib/ledger.mjs";
import { parseTicket } from "../factory/lib/ticket.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

const id = "T-001";
const risky = { touch: `${TICKET.touch}, src/payments.mjs` };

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
  assert.equal(planned("risk: normal\ngates: no\nchanges_tests: no").name, "fast");
  for (const fact of ["risk: high", "gates: yes", "changes_tests: yes"]) {
    assert.deepEqual(planned(`${fact}\nlane: fast\nfast: yes`), { name: "full", why: fact });
  }
  for (const [path, topic] of [
    ["src/saveNotes.mjs", "saves"], ["src/payments/**", "payments"], ["lib/deleteUser.py", "deleting data"],
    ["app/login.tsx", "sign-in"], ["src/api-key.mjs", "secrets"], ["db/migrations/**", "database changes"],
  ]) assert.deepEqual(planned(`touch: docs/a.md, ${path}`), { name: "full", why: `${path} matches ${topic}` });
});

test("ordinary words stay in the fast lane, and risky ones in any spelling don't", () => {
  const topic = (line) => Object.keys(DEFAULTS.fullLane).find((name) => new RegExp(DEFAULTS.fullLane[name], "i").test(line));
  for (const line of ["const payload = author.name;", "event.preventDefault();", "assigning a colour", "a plugin for logging", "font-size: 12px;", "button.removeEventListener(name, run)", "update the page and set a title", "Removes the border"]) {
    assert.equal(topic(line), undefined, line);
  }
  for (const [line, expected] of [
    ["localStorage.setItem(key, value)", "saves"], ["await fs.writeFile(path, text)", "saves"], ["const userPayment = 1;", "payments"], ["user_pay(5)", "payments"], ["createCharge(5)", "payments"], ["fs.renameSync(a, b)", "saves"],
    ["rmSync(folder)", "deleting data"], ["DELETE FROM notes", "deleting data"], ["removeUser(id)", "deleting data"], ["jwt.sign(user)", "sign-in"], ["requireAuth(user)", "sign-in"], ["Sign in to continue", "sign-in"],
    ["process.env.STRIPE_KEY", "payments"], ["const accessToken = read();", "secrets"], ["ALTER TABLE notes", "database changes"], ["op.drop_table(name)", "database changes"], ["UPDATE users SET x = 1", "database changes"],
  ]) assert.equal(topic(line), expected, line);
});

test("when the script can't tell, it picks the full lane", () => {
  assert.equal(laneOf({ ticket: null, work: [] }, DEFAULTS).name, "full");
  for (const fields of ["risk: low", "Risk: high", "gates: yes, tell Rex", "changes_tests: y", "changes-tests: yes", "gates: yes\ngates: no", "risk: high\nrisk: normal",
    "touch: src/payments.mjs\ntouch: docs/a.md", "Touch: src/payments.mjs", "touch : src/payments.mjs", "  src/payments.mjs", "- src/payments.mjs", "touches: src/payments.mjs", "risk: high\r"]) {
    assert.equal(planned(fields).name, "full", fields);
  }
  for (const pattern of ["(", null, 5]) {
    const fullLane = { ...DEFAULTS.fullLane, payments: pattern };
    assert.equal(planned("", { ...DEFAULTS, fullLane }).name, "full");
    assert.match(listProblems(fullLane).join(), /^fullLane: payments /);
  }
  assert.deepEqual(readJson(CONFIG_FILE).fullLane, DEFAULTS.fullLane);
  assert.deepEqual(listProblems(DEFAULTS.fullLane), []);
});

test("one agent that built nothing checks a fast ticket", (t) => {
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
  accepted(checker("evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada!"));
  shows(/T-001.*next: checker/, "status");
  refused(box.gate(id), /\[review\]/);
  accepted(checker("review", id, "--summary", "Read the change and ran it with odd names.", "--tried", "an empty name"));
  accepted(box.gate(id));
  accepted(lead("finish", id));
  shows(/T-001 is proven\. Next step: rex\. ready to merge\nThis ticket is in the fast lane\./, "brief", id);
});

test("a fast ticket becomes full once its code matches main's list, and one checker is no longer enough", (t) => {
  const { box, shows, brief } = project(t);
  accepted(box.build(id));
  for (const step of [box.prove, box.review]) accepted(step(id, "claude"));
  accepted(box.gate(id));
  const config = readJson(join(box.main, CONFIG_FILE));
  box.seedProject({ [CONFIG_FILE]: JSON.stringify({ ...config, fullLane: { greetings: "hello" } }) });
  refused(box.gate(id), /\[second-agent\]/);
  shows(/T-001.*next: verifier.*\(full lane, a changed line matches greetings\)/, "status");
  refused(box.take(id, "checker", "antigravity"), /full lane, a changed line matches greetings/);
  assert.equal(brief().agent, "antigravity");
  accepted(box.prove(id, "antigravity"));
  accepted(box.gate(id));
});

test("a removed or repeated line counts as a changed line", (t) => {
  const { box, shows } = project(t, { touch: "lib/**" });
  const [plain, pay] = ["export const a = 1;\n", "-- pay(2)\n"];
  box.seedProject({ "src/a.txt": plain + pay });
  accepted(box.newTicket({ kind: "chore", verify: "", touch: "src/a.txt" }));
  for (const [text, lane] of [[plain, /payments/], [plain + pay + plain + pay, /payments/], [plain + plain + pay, /\(fast lane\)/]]) {
    accepted(box.build("T-002", { "src/a.txt": text }));
    shows(new RegExp(`T-002.*${lane.source}`), "status");
  }
});

test("in the full lane both checkers finish before the builder gets every problem", (t) => {
  const { box, lead, shows, brief, sendBack } = project(t, risky);
  shows(/T-001.*\(full lane, src\/payments\.mjs matches payments\)/, "status");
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

test("a full ticket needs another agent for the proof even at normal risk", (t) => {
  const { box, brief } = project(t, risky);
  accepted(box.build(id, WORK, { agent: "antigravity" }));
  assert.deepEqual([brief().agent, brief("--as", "reviewer").agent], ["codex", "claude"]);
  for (const step of [box.prove, box.review]) accepted(step(id, "claude"));
  refused(box.gate(id), /\[second-agent\] The full lane needs every result proven by a different agent/);
  accepted(box.review(id, "codex"));
  accepted(box.gate(id));
});
