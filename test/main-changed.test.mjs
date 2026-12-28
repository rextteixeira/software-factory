import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readChange } from "../factory/lib/change.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

const greet = "src/greet.mjs";
const page = "docs/features/greeting.md";
const id = "T-001";
const sameLines = { [greet]: "export function greet(name) {\n  return `Hello ${name}.`;\n}\n" };

function project(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  const prove = (ticket = id) => {
    accepted(box.prove(ticket));
    accepted(box.review(ticket));
    accepted(box.gate(ticket));
  };
  const land = (change) => {
    const cwd = box.worktree("land", "origin/main");
    const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });
    change(cwd, git);
    git("add", "-A");
    git("commit", "-qm", "land");
    git("push", "-q", "origin", "HEAD:main");
  };
  const mainWrites = (files) => land((cwd) => box.write(cwd, files));
  const bringMainIn = ({ ticket = id, conflict = true, settle = {} } = {}) => {
    const { folder: cwd, ...taken } = box.take(ticket, "builder", "codex");
    accepted(taken);
    const git = (...args) => box.as("codex", "builder")("git", args, { cwd, mayFail: true });
    const merge = git("merge", "--no-edit", "origin/main");
    assert.equal(merge.ok, !conflict, merge.output);
    if (conflict) {
      box.write(cwd, settle);
      accepted(git("add", "-A"));
      accepted(git("commit", "--no-edit"));
    }
    accepted(box.factory("codex", "builder")(["submit", ticket], { cwd }));
    return cwd;
  };
  const cancelled = (ticket = id) => {
    const gate = box.gate(ticket);
    assert.equal(gate.status, 1);
    refused(gate, /Older evidence is for different code/);
    refused(gate, /No current review/);
    const status = box.factory("claude", "lead")(["status"]).output;
    assert.match(status.split("\n").find((line) => line.startsWith(ticket)), /next: verifier/);
  };
  accepted(box.newTicket());
  accepted(box.build(id));
  prove();
  return { box, prove, land, mainWrites, bringMainIn, cancelled };
}

test("keeping only the ticket's version cancels evidence and review, every time", (t) => {
  const { box, prove, mainWrites, bringMainIn, cancelled } = project(t);
  mainWrites(sameLines);
  bringMainIn({ settle: WORK });
  cancelled();
  accepted(box.prove(id));
  const reviewless = box.gate(id);
  refused(reviewless, /No current review/);
  assert.doesNotMatch(reviewless.output, /No current evidence/);
  accepted(box.review(id));
  accepted(box.gate(id));
  mainWrites({ [greet]: "export function greet(name) {\n  return `Hello ${name}?`;\n}\n" });
  bringMainIn({ settle: WORK });
  cancelled();
  prove();
  mainWrites({ "NOTE.md": "unrelated\n" });
  bringMainIn({ conflict: false });
  accepted(box.gate(id));
});

const combined = 'export function greet(name) {\n  const word = "Hello";\n  return `${word} ${name}!`;\n}\n';
for (const [name, files, how] of [
  ["combining both versions", { [greet]: combined.replace("!", "") }, { settle: { [greet]: combined } }],
  ["a clean merge of other lines", { [greet]: "export function greet(name) {\n  return `Hello ${name}`;\n}\n\nexport const version = 2;\n" }, { conflict: false }],
  ["keeping the ticket's version of a file both added", { [page]: "# Another greeting\n" }, { settle: WORK }],
]) {
  test(`${name} cancels older proof`, (t) => {
    const { mainWrites, bringMainIn, cancelled } = project(t);
    mainWrites(files);
    bringMainIn(how);
    cancelled();
  });
}

test("main putting its original file back cancels the newer proof without reviving the first", (t) => {
  const { box, prove, mainWrites, bringMainIn, cancelled } = project(t);
  const original = { [greet]: box.run("git", ["show", `origin/main:${greet}`]).output };
  mainWrites(sameLines);
  bringMainIn({ settle: WORK });
  cancelled();
  prove();
  mainWrites(original);
  bringMainIn({ settle: WORK });
  cancelled();
  prove();
  mainWrites(sameLines);
  mainWrites(original);
  bringMainIn({ conflict: false });
  cancelled();
});

test("taking main's version of a file does not revive proof from before the ticket changed it", (t) => {
  const { box, mainWrites, bringMainIn, cancelled } = project(t);
  const main = "src/main.mjs";
  const { folder: cwd } = box.take(id, "builder", "codex");
  box.write(cwd, { [main]: 'import { greet } from "./greet.mjs";\n\nconsole.log(greet(process.argv[2] ?? "friend"));\n' });
  box.as("codex", "builder")("git", ["commit", "-qam", "more work"], { cwd });
  box.as("codex", "builder")("git", ["push", "-q", "origin", `HEAD:factory/${id}`], { cwd });
  const theirs = { [main]: 'import { greet } from "./greet.mjs";\n\nconsole.log(greet(process.argv[2] ?? "world"));\n' };
  mainWrites(theirs);
  bringMainIn({ settle: theirs });
  cancelled();
});

test("keeping a file main deleted cancels older proof", (t) => {
  const { land, bringMainIn, cancelled } = project(t);
  land((cwd) => rmSync(join(cwd, greet)));
  bringMainIn({ settle: WORK });
  cancelled();
});

test("updates that leave the ticket's files alone keep today's exact fingerprint", (t) => {
  const { box, land, mainWrites, bringMainIn } = project(t);
  const sha = (kind, text) => createHash(kind).update(text).digest("hex");
  const blob = (text) => sha("sha1", `blob ${Buffer.byteLength(text)}\0${text}`);
  const expected = (rows) => sha("sha256", rows.map((row) => row.join("\0")).sort().join("\n")).slice(0, 16);
  const ticketPath = `tickets/${id}.md`;
  const ticket = box.run("git", ["show", `origin/factory/${id}:${ticketPath}`]).output;
  const rows = Object.entries({ ...WORK, [ticketPath]: ticket }).map(([path, text]) => [path, "100644", blob(text)]);
  const proven = () => assert.ok(box.gate(id).output.includes(`is proven for code ${expected(rows)}.`));
  proven();
  mainWrites({ "NOTE.md": "one\n" });
  proven();
  bringMainIn({ conflict: false });
  proven();
  land((cwd) => {
    rmSync(join(cwd, "NOTE.md"));
    box.write(cwd, { "src/other.mjs": "export const other = 1;\n" });
  });
  const cwd = bringMainIn({ conflict: false });
  proven();
  chmodSync(join(cwd, greet), 0o755);
  rmSync(join(cwd, "src/main.mjs"));
  box.as("codex", "builder")("git", ["commit", "-qam", "mode and deletion"], { cwd });
  const changed = rows.map((row) => (row[0] === greet ? [greet, "100755", row[2]] : row));
  const { fingerprint } = readChange({ cwd, base: "origin/main" });
  assert.equal(fingerprint, expected([...changed, ["src/main.mjs", "000000", "0".repeat(40)]]));
});

test("two proven, merged tickets still count for the night shift", (t) => {
  const { box, land, prove, bringMainIn, cancelled } = project(t);
  const second = "T-002";
  const louder = "test/louder.test.mjs";
  const work = {
    [greet]: WORK[greet].replace("!", "!!"),
    [louder]: WORK["test/polite.test.mjs"].replace("/!$/", "/!!$/"),
    "docs/features/louder.md": "# Louder\n\nIt prints Hello Ada!!\n",
  };
  accepted(box.newTicket({ title: "Greet louder", touch: `${TICKET.touch}, ${louder}`, verify: `node --test ${louder}` }));
  accepted(box.build(second, work));
  prove(second);
  const merge = (ticket) => land((_, git) => git("merge", "-q", "--squash", `origin/factory/${ticket}`));
  const night = () => box.factory("claude", "lead")(["night"]).output;
  merge(id);
  assert.match(night(), /Only 1 of 2/);
  bringMainIn({ ticket: second, settle: work });
  cancelled(second);
  prove(second);
  merge(second);
  assert.match(night(), /Ready\. Start it with/);
});
