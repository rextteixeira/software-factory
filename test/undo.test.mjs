import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parseTicket } from "../factory/lib/ticket.mjs";
import { makeSandbox, WORK } from "./helpers/sandbox.mjs";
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
  return { box, lead, undo, origin, land };
}

function submitUndo(box, next, source, builder) {
  const taken = box.take(next, "builder", builder);
  accepted(taken);
  const cwd = taken.folder;
  const script = source.split("```sh\n")[1].split("```")[0];
  box.as(builder, "builder")("/bin/bash", ["-ec", script], { cwd });
  accepted(box.factory(builder, "builder")(["submit", next], { cwd }));
}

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
