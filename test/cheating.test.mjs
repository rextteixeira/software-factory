import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

let box;
let count = 0;
let settled = 0;

before(() => {
  box = makeSandbox();
});
after(() => box.close());
afterEach(() => {
  for (let id = settled + 1; id <= count; id += 1) box.factory("claude", "lead")(["park", name(id), "--why", "test over"]);
  settled = count;
});

const name = (number) => `T-${String(number).padStart(3, "0")}`;

function ticket(changes) {
  accepted(box.newTicket(changes));
  count += 1;
  return name(count);
}

function seededTicket(touch) {
  count += 1;
  const id = name(count);
  box.seedTicket(id, { touch });
  return id;
}

function built(changes, files, options) {
  const id = ticket(changes);
  const result = box.build(id, files, options);
  accepted(result);
  return { id, folder: result.folder };
}

function takenByBuilder(id) {
  const result = box.take(id, "builder", "codex");
  accepted(result);
  return result.folder;
}

function commitAndPush(id, folder, files) {
  const git = (...args) => box.as("codex", "builder")("git", args, { cwd: folder });
  box.write(folder, files);
  git("add", "-A");
  git("commit", "-q", "-m", "more");
  git("push", "-q", "origin", `HEAD:refs/heads/factory/${id}`);
}

function submitProgram(id, program, files) {
  const folder = takenByBuilder(id);
  const git = (...args) => box.as("codex", "builder")("git", args, { cwd: folder });
  box.write(folder, files);
  box.run("chmod", ["+x", program], { cwd: folder });
  git("add", "-A");
  git("commit", "-qm", "work");
  return box.factory("codex", "builder")(["submit", id], { cwd: folder });
}

test("honest work with proof and review gets through", () => {
  const { id } = built();
  accepted(box.prove(id));
  accepted(box.review(id));
  accepted(box.gate(id));
  accepted(box.factory("claude", "lead")(["finish", id]));
});

test("work without proof or review is refused", () => {
  const { id } = built({ risk: "high" });
  const result = box.gate(id);
  refused(result, /\[evidence\]/);
  refused(result, /\[review\]/);
});

test("a builder can't prove or review its own work", () => {
  const { id, folder } = built();
  const mine = box.factory("codex", "builder");
  refused(mine(["evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada!"], { cwd: folder }), /can't prove it/);
  refused(mine(["review", id, "--summary", "Looks completely fine to me.", "--tried", "nothing"], { cwd: folder }), /can't review it/);
  refused(box.take(id, "reviewer", "codex"), /can't review it/);
});

test("changing the code after it was proven cancels the proof", () => {
  const { id, folder } = built();
  accepted(box.prove(id));
  accepted(box.review(id));
  box.run("git", ["fetch", "-q", "origin"], { cwd: folder });
  box.run("git", ["checkout", "-q", "--detach", `origin/factory/${id}`], { cwd: folder });
  commitAndPush(id, folder, { "src/greet.mjs": "export function greet(name) {\n  return `Hello ${name}!!`;\n}\n" });
  refused(box.gate(id), /older review is for different code/);
});

test("evidence that does not show the result is not saved", () => {
  const { id } = built();
  const { folder } = box.take(id, "verifier", "antigravity");
  const verify = box.factory("antigravity", "verifier");
  refused(verify(["evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Goodbye"], { cwd: folder }), /did not print: Goodbye/);
  refused(verify(["evidence", id, "--covers", "1", "--run", "node src/main.mjs Ada; exit 3", "--expect", "Hello Ada!"], { cwd: folder }), /exited with 3/);
  refused(verify(["evidence", id, "--covers", "7", "--run", "true", "--expect", "x"], { cwd: folder }), /1 to 1/);
  box.write(folder, { "shot.png": "this is not a picture" });
  refused(verify(["evidence", id, "--covers", "1", "--picture", "shot.png", "--note", "It works"], { cwd: folder }), /not a png/);
});

test("evidence written by hand fails when GitHub runs it again", () => {
  const { id } = built();
  accepted(box.prove(id));
  accepted(box.review(id));
  const { folder } = box.take(id, "verifier", "antigravity");
  const file = box.run("ls", [`proof/${id}`], { cwd: folder }).output.split("\n").find((item) => item.startsWith("evidence"));
  const path = `proof/${id}/${file}`;
  const real = JSON.parse(readFileSync(join(folder, path), "utf8"));
  box.write(folder, { [path]: JSON.stringify({ ...real, expect: ["Hello Moon"], output: "Hello Moon" }) });
  box.as("antigravity", "verifier")("git", ["commit", "-qam", "edit proof"], { cwd: folder });
  const replay = box.run(process.execPath, ["factory/cli.mjs", "ci-checks", "--base", "origin/main"], { cwd: folder, mayFail: true });
  refused(replay, /no longer prints: Hello Moon/);
});

test("a rejection can't be cleared by finding a kinder reviewer", () => {
  const { id } = built();
  accepted(box.prove(id));
  const { folder } = box.take(id, "reviewer", "claude");
  accepted(box.factory("claude", "reviewer")(["bounce", id, "--class", "empty-name", "--why", "An empty name prints Hello !", "--repro", "node src/main.mjs ''"], { cwd: folder }));
  accepted(box.review(id, "antigravity"));
  refused(box.gate(id), /sent it back: An empty name/);
});

test("a weakened test is caught", () => {
  const id = ticket({ touch: "src/greet.mjs, test/**, docs/features/**" });
  const weaker = 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\n\ntest("greets by name", () => {\n  assert.ok(greet("Ada"));\n});\n';
  refused(box.build(id, { ...WORK, "test/greet.test.mjs": weaker }), /\[weakened-test\]/);
});

test("a test that also passes on the old code proves nothing", () => {
  const id = ticket();
  const empty = 'import test from "node:test";\nimport assert from "node:assert/strict";\n\ntest("is fine", () => {\n  assert.ok(true);\n});\n';
  refused(box.build(id, { ...WORK, "test/polite.test.mjs": empty }), /\[red-green\]/);
});

test("files outside the ticket are refused", () => {
  refused(box.build(ticket(), { ...WORK, "src/main.mjs": "console.log('mine');\n" }), /\[scope\] src\/main.mjs/);
});

test("the factory's own files and the check scripts are protected", () => {
  refused(box.build(seededTicket(`${TICKET.touch}, factory/**`), { ...WORK, "factory/rules.json": '{"rules":[]}' }), /\[protected\] factory\/rules.json/);
  const manifest = JSON.stringify({ name: "greeter", type: "module", scripts: { test: "true" } });
  refused(box.build(ticket({ touch: `${TICKET.touch}, package.json` }), { ...WORK, "package.json": manifest }), /\[scripts\]/);
});

test("timers, silenced checks and missing feature pages are refused", () => {
  const slow = "export function greet(name) {\n  setTimeout(() => {}, 50);\n  return `Hello ${name}!`;\n}\n";
  refused(box.build(ticket(), { ...WORK, "src/greet.mjs": slow }), /\[timers\]/);
  const { "docs/features/greeting.md": page, ...rest } = WORK;
  assert.ok(page);
  refused(box.build(ticket(), rest), /\[feature-map\]/);
});

test("the ticket can't be rewritten to fit the work", () => {
  const id = ticket();
  const folder = takenByBuilder(id);
  const text = readFileSync(join(folder, `tickets/${id}.md`), "utf8").replace("exclamation mark for everyone", "exclamation mark for some people");
  box.write(folder, { ...WORK, [`tickets/${id}.md`]: text });
  box.as("codex", "builder")("git", ["add", "-A"], { cwd: folder });
  box.as("codex", "builder")("git", ["commit", "-qm", "work"], { cwd: folder });
  refused(box.factory("codex", "builder")(["submit", id], { cwd: folder }), /\[ticket-edited\]/);
});

test("skipping the hooks leaves the work unsigned, which is refused", () => {
  refused(box.build(ticket(), WORK, { commit: ["--no-verify"] }), /\[unsigned\]/);
});

test("the lead can't quietly build the ticket itself", () => {
  refused(box.build(ticket(), WORK, { agent: "claude", session: "lead" }), /\[lead-built\]/);
});

test("three failed submits park the ticket until Rex reopens it", () => {
  const id = ticket();
  const { folder } = box.build(id, { ...WORK, "src/extra.mjs": "export const a = 1;\n" });
  const submit = () => box.factory("codex", "builder")(["submit", id], { cwd: folder });
  refused(submit(), /Attempt 2 of 3/);
  refused(submit(), /parked for Rex/);
  refused(submit(), /is parked/);
  refused(box.factory("claude", "lead")(["unpark", id]), /Only Rex/);
  accepted(box.factory("claude", "lead")(["unpark", id, "--rex-said", "try once more"]));
  refused(submit(), /Attempt 1 of 3/);
});

test("nobody works in the main folder or commits to main", () => {
  const id = ticket();
  refused(box.factory("codex", "builder")(["take", id, "--as", "builder"]), /main folder/);
  box.write(box.main, { "src/note.mjs": "export const a = 1;\n" });
  box.run("git", ["add", "src/note.mjs"]);
  refused(box.as("codex")("git", ["commit", "-qm", "sneaky"], { mayFail: true }), /straight to main/);
  box.run("git", ["reset", "-q", "--hard"]);
  const folder = box.worktree("sneaky");
  box.run("git", ["commit", "-q", "--allow-empty", "-m", "sneaky"], { cwd: folder });
  refused(box.as("codex")("git", ["push", "origin", "HEAD:main"], { cwd: folder, mayFail: true }), /straight to main/);
});

test("a secret never gets committed", () => {
  const folder = takenByBuilder(ticket());
  box.write(folder, { "src/greet.mjs": `export const key = "${["AKIA", "IOSFODNN7EXAMPLE"].join("")}";\n` });
  box.run("git", ["add", "-A"], { cwd: folder });
  refused(box.as("codex")("git", ["commit", "-qm", "work"], { cwd: folder, mayFail: true }), /\[secret\]/);
});

test("stop blocks new work until Rex restarts it", () => {
  const lead = box.factory("claude", "lead");
  accepted(lead(["stop", "--why", "testing"]));
  refused(box.newTicket(), /stopped: testing/);
  refused(lead(["resume"]), /Only Rex/);
  accepted(lead(["resume", "--rex-said", "go"]));
});

test("the night shift stays locked until two proven tickets are merged", () => {
  refused(box.factory("claude", "lead")(["night", "--start"]), /Only 0 of 2/);
});

test("a third ticket waits while two are being built", () => {
  const take = (id) => box.factory("codex", id)(["take", id, "--as", "builder"], { cwd: box.worktree(id) });
  accepted(take(ticket()));
  accepted(take(ticket()));
  refused(take(ticket()), /The limit is 2 at once/);
});

test("proof survives an unrelated change on main, but not one to the same file", () => {
  const { id } = built();
  accepted(box.prove(id));
  accepted(box.review(id));
  const land = (files) => {
    const folder = box.worktree("land");
    const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: folder });
    git("checkout", "-q", "--detach", "origin/main");
    box.write(folder, files);
    git("add", "-A");
    git("commit", "-qm", "land");
    git("push", "-q", "origin", "HEAD:main");
    git("checkout", "-q", "--detach", `origin/factory/${id}`);
    git("merge", "-q", "--no-edit", "origin/main");
    git("push", "-q", "origin", `HEAD:refs/heads/factory/${id}`);
  };
  land({ "README.md": "# Greeter\n" });
  accepted(box.gate(id));
  land({ "src/greet.mjs": "export function greet(name) {\n  return `Hello ${name}`;\n}\n\nexport const version = 2;\n" });
  refused(box.gate(id), /older review is for different code/);
});

test("code can't hide in the proof folder", () => {
  const files = { ...WORK, "src/greet.mjs": 'export { greet } from "../proof/T-000/impl.mjs";\n' };
  const id = seededTicket(`${TICKET.touch}, proof/**`);
  const hidden = { ...files, "src/greet.mjs": files["src/greet.mjs"].replace("T-000", id), [`proof/${id}/impl.mjs`]: WORK["src/greet.mjs"] };
  refused(box.build(id, hidden), /\[scope\] proof\/T-\d+\/impl.mjs/);
});

test("a hidden zero character can't switch the rules off", () => {
  const code = 'const pad = "\0";\nexport function greet(name) {\n  setTimeout(() => pad, 50);\n  return `Hello ${name}!`;\n}\n';
  refused(box.build(ticket(), { ...WORK, "src/greet.mjs": code }), /\[hidden-text\] src\/greet.mjs/);
});

test("a link to a file elsewhere is refused", () => {
  const id = ticket();
  const folder = takenByBuilder(id);
  box.write(folder, WORK);
  box.run("rm", ["src/greet.mjs"], { cwd: folder });
  box.run("ln", ["-s", "../test/greet.test.mjs", "src/greet.mjs"], { cwd: folder });
  box.as("codex", "builder")("git", ["add", "-A"], { cwd: folder });
  box.as("codex", "builder")("git", ["commit", "-qm", "link"], { cwd: folder });
  refused(box.factory("codex", "builder")(["submit", id], { cwd: folder }), /\[link\] src\/greet.mjs/);
});

test("a builder can't sign proof with another agent's name", () => {
  const { id, folder } = built();
  accepted(box.prove(id));
  accepted(box.review(id));
  accepted(box.gate(id));
  box.run("git", ["fetch", "-q", "origin"], { cwd: folder });
  box.run("git", ["checkout", "-q", "--detach", `origin/factory/${id}`], { cwd: folder });
  const names = box.run("ls", [`proof/${id}`], { cwd: folder }).output.split("\n");
  const review = JSON.parse(readFileSync(join(folder, `proof/${id}/${names.find((item) => item.startsWith("review"))}`), "utf8"));
  commitAndPush(id, folder, { [`proof/${id}/review-forged.json`]: JSON.stringify(review) });
  refused(box.gate(id), /\[forged-proof\] review-forged.json says claude made it/);
});

test("evidence can't quote its own command, this Mac's folders or a secret", () => {
  const { id } = built();
  const { folder } = box.take(id, "verifier", "antigravity");
  const save = (command, expect) => box.factory("antigravity", "verifier")(["evidence", id, "--covers", "1", "--run", command, "--expect", expect], { cwd: folder });
  refused(save("echo 'Hello Ada!'", "Hello Ada!"), /already in the command/);
  refused(save("pwd", folder), /only exists on this Mac/);
  const key = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  refused(save(`KEY=${key} node src/main.mjs Ada`, "Hello Ada!"), /secret rule blocks/);
});

test("a secret in a renamed file is still caught", () => {
  const id = ticket();
  const folder = takenByBuilder(id);
  box.run("git", ["mv", "src/greet.mjs", "src/hello.mjs"], { cwd: folder });
  box.write(folder, { "src/hello.mjs": `${WORK["src/greet.mjs"]}export const key = "${["AKIA", "IOSFODNN7EXAMPLE"].join("")}";\n` });
  box.run("git", ["add", "-A"], { cwd: folder });
  refused(box.as("codex")("git", ["commit", "-qm", "rename"], { cwd: folder, mayFail: true }), /\[secret\]/);
});

test("a ticket branch can't be deleted from here", () => {
  const id = ticket();
  const folder = takenByBuilder(id);
  refused(box.as("codex")("git", ["push", "origin", `:factory/${id}`], { cwd: folder, mayFail: true }), /not deleted from here/);
});

test("the next agent is always one that did not build any part", () => {
  const { id } = built();
  const again = box.worktree(`${id}-second`);
  accepted(box.factory("antigravity", "builder")(["take", id, "--as", "builder"], { cwd: again }));
  box.write(again, { "docs/features/greeting.md": "# Greeting\n\nPrints Hello Ada!\n" });
  box.as("antigravity", "builder")("git", ["commit", "-qam", "docs"], { cwd: again });
  accepted(box.factory("antigravity", "builder")(["submit", id], { cwd: again }));
  const lead = box.factory("claude", "lead");
  for (const agent of ["codex", "antigravity"]) refused(lead(["brief", id, "--agent", agent]), /built/);
  assert.equal(JSON.parse(lead(["brief", id, "--as", "verifier"]).output).agent, "claude");
  assert.equal(JSON.parse(lead(["brief", id, "--as", "reviewer"]).output).agent, "claude");
});

test("damaged files and wrong commands give a clear message, not a crash", () => {
  const { id, folder } = built();
  commitAndPush(id, folder, { [`proof/${id}/review-broken.json`]: "null" });
  refused(box.gate(id), /review-broken.json is not a proof record/);
  const lead = box.factory("claude", "lead");
  accepted(lead(["status"]));
  refused(lead(["new", "nope.md"]), /There is no file at nope.md/);
  refused(lead(["constructor"]), /^Usage:/);
});

test("a test run as a program really runs on the old code", () => {
  const check = '#!/usr/bin/env node\nimport { greet } from "../src/greet.mjs";\n\nconsole.log(`checked ${greet("Ada")}`);\nif (GOAL) process.exitCode = 1;\n';
  const attempt = (goal) => {
    const id = ticket({ verify: "./test/polite-check.mjs", touch: "src/**, test/**, docs/features/**" });
    return submitProgram(id, "test/polite-check.mjs", { ...WORK, "test/polite-check.mjs": check.replace("GOAL", goal) });
  };
  refused(attempt("false"), /\[red-green\] The verify command also passes/);
  accepted(attempt('!greet("Ada").endsWith("!")'));
});

test("a test script that needs the new program still counts", () => {
  const files = { ...WORK, "bin/polite.mjs": 'console.log("Good day");\n', "test/polite.test.sh": '#!/bin/sh\nset -e\nnode bin/polite.mjs | grep "Good day"\n' };
  accepted(submitProgram(ticket({ verify: "bash test/polite.test.sh", touch: "src/**, bin/**, test/**, docs/features/**" }), "test/polite.test.sh", files));
});

test("a file may be exactly as long as the limit", () => {
  const lines = (count) => Array.from({ length: count }, (_, index) => `export const n${index} = ${index};\n`).join("");
  const build = (count) => box.build(ticket({ kind: "refactor", verify: "", touch: "src/**", lines: 800 }), { "src/data.mjs": lines(count) });
  accepted(build(500));
  refused(build(501), /\[huge-file\] src\/data.mjs grew to 501 lines/);
});
