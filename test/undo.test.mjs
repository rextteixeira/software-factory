import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { reversalCommand, undoBody } from "../factory/lib/reversal.mjs";
import { parseTicket } from "../factory/lib/ticket.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";
import { accepted, refused } from "./helpers/expect.mjs";

function project(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = (...args) => box.factory("claude", "lead")(args);
  const undo = (id) => lead("undo", id, "--rex-said", "Please undo " + id);
  const origin = (...args) => box.run("git", ["--git-dir", join(box.root, "origin.git"), ...args]).output.trim();
  const land = (id) => {
    const commit = origin("commit-tree", "factory/" + id + "^{tree}", "-p", "main", "-m", "Hand merge (#17)");
    origin("update-ref", "refs/heads/main", commit);
    box.run("git", ["fetch", "origin"]);
    return commit;
  };
  const seedUnchecked = (files) => {
    const cwd = box.worktree("seed", "origin/main");
    const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });
    box.write(cwd, files);
    git("add", "-A");
    git("commit", "-qm", "Older code");
    git("push", "-q", "origin", "HEAD:main");
    git("fetch", "-q", "origin");
  };
  const ticketOf = (id) => origin("show", `factory/${id}:tickets/${id}.md`);
  return { box, lead, undo, origin, land, seedUnchecked, ticketOf };
}

function followSteps(box, next, source, builder) {
  const taken = box.take(next, "builder", builder);
  accepted(taken);
  const cwd = taken.folder;
  const script = source.split("```sh\n")[1].split("```")[0];
  box.as(builder, "builder")("/bin/bash", ["-ec", script], { cwd });
  const submit = () => box.factory(builder, "builder")(["submit", next], { cwd });
  const commit = (files) => {
    box.write(cwd, files);
    box.as(builder, "builder")("git", ["commit", "-qam", "More work"], { cwd });
  };
  return { cwd, submit, commit };
}

function submitUndo(box, next, source, builder) {
  const steps = followSteps(box, next, source, builder);
  accepted(steps.submit());
  return steps;
}

const HUSH = ["eslint", "disable"].join("-");
const OLD = {
  "src/old.mjs": `// ${HUSH}\nexport const later = (run) => { try { run(); } catch ${"{}"} };\n\nexport const one = 1;\nexport const two = 2;\nexport const three = 3;\n`,
  "test/old.test.mjs": 'import test from "node:test";\n\ntest.skip("the old menu opens", () => {});\n',
};
const CLEANED = {
  "src/old.mjs": "export const later = (run) => run();\n\nexport const one = 1;\nexport const two = 2;\nexport const three = 3;\n",
  "test/old.test.mjs": 'import test from "node:test";\n\ntest("the old menu opens", () => {});\n',
};
const CLEANUP = { kind: "refactor", verify: "", changes_tests: "yes", touch: Object.keys(OLD).join(", ") };

function cleanedProject(t) {
  const made = project(t);
  made.box.seedProject(OLD);
  accepted(made.box.newTicket(CLEANUP));
  accepted(made.box.build("T-001", CLEANED));
  made.land("T-001");
  return made;
}

test("an undo brings back old code that today's rules refuse, also after main moved on", (t) => {
  const { box, undo, origin, ticketOf } = cleanedProject(t);
  accepted(undo("T-001"));
  const { cwd, submit } = submitUndo(box, "T-002", ticketOf("T-002"), "codex");
  for (const [path, text] of Object.entries(OLD)) assert.equal(origin("show", "factory/T-002:" + path) + "\n", text);
  const later = "export const four = 4;\n";
  box.seedProject({ "src/old.mjs": CLEANED["src/old.mjs"] + later });
  box.as("codex", "builder")("git", ["merge", "-q", "--no-edit", "origin/main"], { cwd });
  accepted(submit());
  assert.equal(origin("show", "factory/T-002:src/old.mjs") + "\n", OLD["src/old.mjs"] + later);
  refused(box.gate("T-002"), /evidence/);
  const { folder } = box.take("T-002", "verifier", "antigravity");
  accepted(box.factory("antigravity", "verifier")(["evidence", "T-002", "--covers", "1,2", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada"], { cwd: folder }));
  accepted(box.review("T-002"));
  accepted(box.gate("T-002"));
});

test("anything the builder adds to a restored file puts every rule back on that file only", (t) => {
  const { box, undo, ticketOf } = cleanedProject(t);
  accepted(undo("T-001"));
  const { cwd, submit, commit } = followSteps(box, "T-002", ticketOf("T-002"), "codex");
  commit({ "src/old.mjs": OLD["src/old.mjs"] + "export const four = 4;\n" });
  const result = submit();
  refused(result, /\[silenced-check\] src\/old.mjs[\s\S]*\[empty-catch\] src\/old.mjs/);
  assert.doesNotMatch(result.output, /skipped-test/);
  box.run("chmod", ["+x", "test/old.test.mjs"], { cwd });
  commit({});
  refused(submit(), /\[skipped-test\] test\/old.test.mjs/);
});

test("undo words in the title or text give nothing, even with the exact old code", (t) => {
  const { box, origin } = cleanedProject(t);
  const commit = origin("rev-parse", "main");
  const steps = undoBody(box.main, "origin/main", "T-001", commit);
  const added = steps.replace("\n## Builder", "3. The greeting stays the same.\n\n## Builder");
  const bodies = [`${TICKET.body}\nReference: ${reversalCommand(commit)}\n`, `${TICKET.body}\n${steps}> Undo it\n`, `${added}> Undo it\n`, `${steps}> Undo it\n\nAlso greet Ada.\n`];
  for (const [index, body] of bodies.entries()) {
    const id = `T-00${index + 2}`;
    box.seedTicket(id, { ...CLEANUP, kind: "chore", risk: "high", title: "Undo T-001", body });
    refused(box.build(id, OLD), /\[silenced-check\][\s\S]*\[empty-catch\][\s\S]*\[skipped-test\]/);
  }
});

test("an undo restores a file that was split for being too long", (t) => {
  const { box, undo, land, origin, ticketOf } = project(t);
  const lines = (from, to) => Array.from({ length: to - from }, (_, index) => `export const n${from + index} = 1;\n`).join("");
  box.seedProject({ "src/data.mjs": lines(0, 510) });
  accepted(box.newTicket({ kind: "refactor", verify: "", touch: "src/data.mjs, src/more.mjs", lines: 800 }));
  accepted(box.build("T-001", { "src/data.mjs": lines(0, 400), "src/more.mjs": lines(400, 510) }));
  land("T-001");
  accepted(undo("T-001"));
  const { submit, commit } = submitUndo(box, "T-002", ticketOf("T-002"), "codex");
  assert.equal(origin("show", "factory/T-002:src/data.mjs") + "\n", lines(0, 510));
  commit({ "src/data.mjs": lines(0, 511) });
  refused(submit(), /\[huge-file\] src\/data.mjs/);
});

test("an undo that would bring back a secret or a home folder path creates no ticket, whatever the old or new rules file exempts", (t) => {
  const { box, undo, land, origin, seedUnchecked } = project(t);
  const place = (name, root = "Users") => ["", root, "someone", name].join("/") + "\n";
  const key = `key = ${["AKIA", "IOSFODNN7EXAMPLE"].join("")}\n`;
  const book = origin("show", "main:factory/rules.json");
  const exceptions = [{ rule: "home-path", file: "src/place.mjs", reason: "fixture", expires: "2099-01-01" }];
  const rules = (source, note) => ({ "factory/rules.json": JSON.stringify({ ...JSON.parse(source), exceptions, note }, null, 2) });
  const risky = { "src/key.mjs": key, "yarn.lock": key, "assets/logo.png": "abc\0 " + key, "src/place.mjs": place("old"), "src/house.mjs": place("old", "home"), ...rules(book, place("old")) };
  const safe = { "src/key.mjs": "key = 1;\n", "yarn.lock": "clean\n", "assets/logo.png": "abc\0 clean\n", "src/place.mjs": place("new"), "src/house.mjs": "clean\n", ...rules(book.replace("/home/", "/house/"), "") };
  seedUnchecked(risky);
  const fields = { kind: "chore", verify: "", gates: "yes", touch: Object.keys(risky).join(", ") };
  accepted(box.newTicket(fields));
  accepted(box.build("T-001", safe));
  const commit = land("T-001");
  const result = undo("T-001");
  assert.deepEqual([result.status, origin("branch", "--list", "factory/*")], [1, "factory/T-001"]);
  box.seedTicket("T-002", { ...fields, title: "Undo T-001", risk: "high", body: `${undoBody(box.main, "origin/main", "T-001", commit)}> Undo it\n` });
  const forced = box.build("T-002", risky, { commit: ["--no-verify"] });
  box.write(forced.folder, rules(book.replace("/home/", "/house/"), "weaker"));
  box.as("codex", "builder")("git", ["commit", "-qam", "Weaker rules"], { cwd: forced.folder });
  refused(box.factory("codex", "builder")(["submit", "T-002"], { cwd: forced.folder }), /\[home-path\] src\/house.mjs:1/);
  for (const { output } of [result, forced]) {
    for (const path of ["src/key.mjs", "yarn.lock", "assets/logo.png"]) assert.ok(output.includes(`[secret] ${path}:1`), output);
    assert.match(output, /\[home-path\] factory\/rules.json:\d[\s\S]*\[home-path\] src\/house.mjs:1[\s\S]*\[home-path\] src\/place.mjs:1/);
  }
});

test("undo submits a binary PNG edit with the original bytes restored", (t) => {
  const { box, undo, origin, land } = project(t);
  const path = "assets/logo.png";
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
  box.seedProject({ [path]: png });
  const original = origin("rev-parse", "main:" + path);
  accepted(box.newTicket({ touch: path, kind: "chore", verify: "node --test test/greet.test.mjs" }));
  accepted(box.build("T-001", { [path]: Buffer.concat([png, Buffer.from([1])]) }));
  land("T-001");
  assert.notEqual(origin("rev-parse", "main:" + path), original);
  accepted(undo("T-001"));
  const source = origin("show", "factory/T-002:tickets/T-002.md");
  const ticket = parseTicket(source);
  assert.deepEqual(ticket.touch, [path]);
  submitUndo(box, "T-002", source, ticket.builder);
  assert.equal(origin("rev-parse", "factory/T-002:" + path), original);
});

test("the printed steps submit a reversal, keep later work and allow undoing the undo", (t) => {
  const { box, lead, undo, origin, land } = project(t);
  const original = origin("show", "main:src/greet.mjs");
  accepted(box.newTicket());
  accepted(box.build("T-001"));
  accepted(box.prove("T-001"));
  const commit = land("T-001");
  const later = "\nexport const version = 2;";
  box.seedProject({ "src/greet.mjs": WORK["src/greet.mjs"] + later, "tickets/T-002.md": "later" });
  const before = origin("rev-parse", "main");
  for (const [id, next] of [["T-001", "T-003"], ["T-003", "T-004"]]) {
    const result = undo(id);
    accepted(result);
    assert.ok(result.output.includes("node factory/cli.mjs brief " + next));
    refused(undo(id), new RegExp(next));
    const source = origin("show", "factory/" + next + ":tickets/" + next + ".md");
    const ticket = parseTicket(source);
    assert.deepEqual(ticket.touch.sort(), Object.keys(WORK).sort());
    assert.ok(ticket.changesTests && !ticket.gates);
    assert.ok(source.includes("Please undo " + id));
    if (id === "T-001") assert.ok(source.includes(commit));
    submitUndo(box, next, source, ticket.builder);
    refused(box.gate(next), /evidence/);
    land(next);
    assert.equal(origin("diff", before, "main", "--", "tickets/T-001.md", "proof/T-001"), "");
    if (next === "T-003") {
      assert.equal(origin("show", "main:src/greet.mjs"), original + "\n" + later);
      assert.equal(origin("ls-tree", "main", "test/polite.test.mjs", "docs/features/greeting.md"), "");
    }
  }
  assert.equal(origin("diff", before, "main", "--", ...Object.keys(WORK)), "");
  const report = lead("report").output;
  assert.match(report, /T-001 Greet people politely.*undo T-001 --rex-said/);
  assert.doesNotMatch(report, /undo T-002/);
});

test("refusals leave no new branch and conflicts name the later ticket", (t) => {
  const { box, lead, undo, origin, land } = project(t);
  accepted(box.newTicket());
  refused(undo("T-001"), /not merged/);
  accepted(box.build("T-001"));
  land("T-001");
  refused(lead("undo", "T-001"), /rex-said/);
  accepted(lead("stop"));
  refused(undo("T-001"), /stopped/);
  accepted(lead("resume", "--rex-said", "go"));
  box.seedProject({ "src/greet.mjs": "changed again", "tickets/T-002.md": "later" });
  const result = undo("T-001");
  refused(result, /src\/greet.mjs/);
  assert.match(result.output, /T-002/);
  assert.equal(origin("branch", "--list", "factory/*"), "factory/T-001");
});

test("a two-parent hand merge uses its first parent and budgets protected changes", (t) => {
  const { box, origin, undo } = project(t);
  box.seedTicket("T-001", { gates: "yes", touch: "factory/data.txt" });
  const cwd = box.worktree("manual", "origin/factory/T-001");
  box.write(cwd, { "factory/data.txt": "entry\n".repeat(430) });
  box.run("git", ["add", "factory/data.txt"], { cwd });
  box.as("codex")("git", ["commit", "-qm", "data"], { cwd });
  origin("fetch", cwd, "HEAD:refs/heads/manual");
  const commit = origin("commit-tree", "manual^{tree}", "-p", "main", "-p", "manual", "-m", "Merge pull request #12");
  origin("update-ref", "refs/heads/main", commit);
  accepted(undo("T-001"));
  const source = origin("show", "factory/T-002:tickets/T-002.md");
  const ticket = parseTicket(source);
  assert.ok(source.includes(commit) && ticket.gates && !ticket.changesTests);
  assert.deepEqual(ticket.touch, ["factory/data.txt"]);
  assert.ok(ticket.lines >= 430);
});
