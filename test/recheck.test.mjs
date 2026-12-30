import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, readJson } from "../factory/lib/config.mjs";
import { pullBody } from "../factory/lib/github.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, WORK } from "./helpers/sandbox.mjs";

const id = "T-001";
const greet = "src/greet.mjs";
const page = "docs/features/greeting.md";
const results = ["Running the app with Ada prints Hello Ada!", "Running the app without a name prints a greeting", "The greeting looks right in a terminal", "The greeting works on this Mac"];
const body = `## Outcome\n\nThe greeting ends with an exclamation mark for everyone.\n\n## Done when\n\n${results.map((text, index) => `${index + 1}. ${text}\n`).join("")}`;
const fixed = { [greet]: 'export function greet(name) {\n  return `Hello ${name === "you" ? "friend" : name}!`;\n}\n' };
const whole = ["--summary", "Ran every result and read the whole change.", "--tried", "an empty name prints Hello !"];
const ada = ["--covers", "1", "--run", "node src/main.mjs Ada", "--expect", "Hello Ada!"];

function project(t, work = WORK, fields = { body }) {
  const box = makeSandbox();
  t.after(() => box.close());
  accepted(box.newTicket(fields));
  accepted(box.build(id, work));
  const picture = join(box.root, "shot.png");
  writeFileSync(picture, Buffer.from("89504e47", "hex"));
  const checker = (agent) => {
    const { folder, ...taken } = box.take(id, "checker", agent);
    accepted(taken);
    const command = (name, ...args) => box.factory(agent, "checker")([name, id, ...args], { cwd: folder });
    const proves = (...rows) => rows.forEach((row) => accepted(command("evidence", ...row)));
    const bounce = (why, ...extra) => command("bounce", "--class", "greeting", "--why", why, "--repro", `node src/main.mjs '${why}'`, ...extra);
    return { folder, command, proves, bounce, says: taken.output };
  };
  const byHand = [["--covers", "3", "--picture", picture, "--note", "The greeting"], ["--covers", "4", "--run", "node src/main.mjs Mac", "--expect", "Hello Mac!", "--local", "needs a Mac"]];
  const greets = (word) => ["--covers", "2", "--run", "node src/main.mjs", "--expect", `Hello ${word}!`];
  const records = (folder, type) => readdirSync(join(folder, `proof/${id}`)).filter((name) => name.startsWith(type) && name.endsWith(".json"))
    .map((name) => ({ name, ...readJson(join(folder, `proof/${id}/${name}`)) }));
  const setLane = (fullLane) => box.seedProject({ [CONFIG_FILE]: JSON.stringify({ ...readJson(join(box.main, CONFIG_FILE)), ...fullLane }) });
  const tip = () => box.run("git", ["ls-remote", "origin", `refs/heads/factory/${id}`]).output.split("\t")[0];
  return { box, checker, byHand, greets, records, tip, setLane };
}

function sentBack(t) {
  const all = project(t);
  const first = all.checker("antigravity");
  assert.match(first.says, /Do a full check, because there is no finished check of earlier code/);
  first.proves(ada, all.greets("you"), ...all.byHand);
  accepted(first.bounce("Missing name"));
  accepted(first.bounce("Odd greeting", ...whole));
  accepted(all.box.build(id, fixed));
  return all;
}

test("after a fix the checker proves again only what the script could not repeat", (t) => {
  const { box, checker, byHand, greets, records, tip, setLane } = sentBack(t);
  const second = checker("claude");
  const [reason, check] = records(second.folder, "bounce").sort((a) => (a.summary ? 1 : -1));
  assert.deepEqual([reason.summary, check.role, check.tried], [undefined, "checker", [whole[3]]]);
  assert.match(second.says, new RegExp(`builds on the whole check antigravity saved as ${check.name}\\..*: 1 of 2\\.`));
  assert.match(second.says, /First repeat each problem[\s\S]*Missing name Shown by: node src\/main\.mjs 'Missing name'[\s\S]*Then read/);
  assert.match(second.says, /could not be saved as evidence again:\n- node src\/main\.mjs\n {2}Not saved as evidence\. It did not print: Hello you!/);
  assert.match(second.says, /still need proof by hand:\n- 2\. Running.*\n- 3\. The.*\n- 4\. The/);
  const difference = box.run("/bin/bash", ["-c", /^git diff .*$/m.exec(second.says)[0]], { cwd: second.folder }).output;
  assert.deepEqual(difference.match(/^diff .*$/gm), [`diff --git a/${greet} b/${greet}`]);
  const mine = records(second.folder, "evidence").filter((item) => item.by === "claude");
  assert.deepEqual(mine.map((item) => [item.command, item.covers, item.follows]), [[ada[3], [1], check.name]]);
  accepted(second.command("review", ...whole));
  const early = box.gate(id);
  refused(early, /No current evidence for "Running the app without a name/);
  assert.doesNotMatch(early.output, /\[review\]|"Running the app with Ada/);
  second.proves(greets("friend"), ...byHand);
  accepted(box.gate(id));
  const [review] = records(second.folder, "review");
  assert.equal(review.follows, check.name);
  const change = { ticket: { outcome: "", doneWhen: [] }, id, headSha: "", fingerprint: review.fingerprint };
  const proof = { evidence: [], reviews: [review], overrules: [] };
  assert.ok(pullBody({ change, proof, lane: { name: "fast" }, problems: [], slug: "a/b", builders: [] }).includes(`builds on the whole check in \`${check.name}\``));
  setLane({ fullLane: { greetings: "hello" } });
  accepted(second.command("review", ...whole));
  assert.deepEqual(records(second.folder, "review").map((item) => item.follows), [check.name, check.name]);
  refused(box.gate(id), /the ticket is in the full lane now\. A full check is needed/);
  refused(box.take(id, "checker", "claude"), /full lane/);
  setLane();
  accepted(box.gate(id));
  const approved = tip();
  box.seedProject({ [page]: "# Another greeting\n" });
  refused(box.gate(id), /main changed the ticket's files since review-.*A full check is needed/);
  assert.equal(tip(), approved);
  const third = checker("claude");
  assert.match(third.says, /Do a full check, because main changed the ticket's files since bounce-/);
  accepted(third.command("review", ...whole));
  refused(box.gate(id), /"Running the app with Ada prints Hello Ada!"\. What the script repeated after a fix no longer counts, because main changed/);
  third.proves(ada);
  accepted(box.gate(id));
});

test("a check of a fix can be built on again, but only for the code that was taken", (t) => {
  const { box, checker, byHand, greets } = sentBack(t);
  const second = checker("claude");
  second.proves(greets("friend"), ...byHand);
  for (const half of [[], ["--tried", ""]]) refused(second.bounce("Half a story", "--summary", whole[1], ...half), /Add --tried/);
  accepted(second.bounce("Still odd", ...whole));
  accepted(box.build(id, { [page]: "# Greeting\n\nIt greets.\n" }));
  const third = checker("antigravity");
  assert.match(third.says, /whole check claude saved[\s\S]*: 2 of 2\.[\s\S]*by hand:\n- 3\. .*\n- 4\. /);
  third.proves(...byHand);
  accepted(third.command("review", ...whole));
  accepted(box.gate(id));
  const fix = (...args) => box.as("codex", "builder")("git", args, { cwd: third.folder });
  box.write(third.folder, { [page]: "# Greeting\n\nIt greets everyone.\n" });
  fix("commit", "-qam", "fix");
  fix("push", "-q", "origin", `HEAD:refs/heads/factory/${id}`);
  refused(third.command("review", ...whole), /did not load this code for you\. Run take again/);
  assert.match(checker("claude").says, /whole check antigravity saved as review-/);
});

test("the gate refuses a review that builds on a check it can't trust", (t) => {
  const { box, checker, byHand, greets, records, tip } = sentBack(t);
  const second = checker("claude");
  second.proves(greets("friend"), ...byHand);
  const start = tip();
  const check = records(second.folder, "bounce").find((item) => item.summary);
  accepted(second.command("review", ...whole));
  const [review] = records(second.folder, "review");
  accepted(box.gate(id));
  const cwd = box.worktree("attempt", start);
  const git = (...args) => box.run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });
  const commit = (by, session, { name, ...entry }) => {
    box.write(cwd, { [`proof/${id}/${name}`]: `${JSON.stringify(entry)}\n` });
    git("add", "-A");
    git("commit", "-qm", `record\n\nFactory-Builder: ${by} ${session}`);
  };
  const attempt = (pattern, follows, ...made) => {
    git("reset", "-q", "--hard", start);
    made.forEach((record) => commit(...record));
    commit(review.by, review.session, { ...review, follows });
    const result = box.run(process.execPath, ["factory/cli.mjs", "gate", "--base", "origin/main", "--head", "HEAD"], { cwd, mayFail: true });
    if (!pattern) return accepted(result);
    refused(result, pattern);
    refused(result, /The review covers only a fix, and .* A full check is needed/);
  };
  const name = "bounce-made.json";
  const codex = box.run("git", ["log", "-1", "--format=%(trailers:key=Factory-Builder,valueonly)", start, "--", greet]).output.trim().split(" ");
  const mine = [check.by, check.session];
  const { summary, tried, ...silent } = check;
  const own = { ...check, name, fingerprint: review.fingerprint };
  attempt(null, check.name);
  attempt(/was not made for the code in its commit/, name, [...mine, { ...check, name }]);
  attempt(/was edited or is not signed/, check.name, [...mine, { ...check, why: "Nothing much" }]);
  attempt(/was edited or is not signed/, name, [...codex, own]);
  for (const follows of ["bounce-nowhere.json", null]) attempt(/the check it builds on does not exist/, follows);
  attempt(/codex built or planned this ticket/, name, [...codex, { ...own, by: codex[0], session: codex[1] }]);
  attempt(/does not say that a checker checked the whole ticket/, records(second.folder, "bounce").find((item) => !item.summary).name);
  attempt(/does not say that a checker/, name, [...mine, { ...silent, name, fingerprint: review.fingerprint }]);
  attempt(/does not say that a checker/, name, [...mine, { ...own, role: "verifier" }]);
  attempt(/does not exist/, name, [...mine, { ...own, follows: "bounce-nowhere.json" }]);
  attempt(/is not an earlier part of this branch/, name, [...mine, { ...own, follows: name }]);
  attempt(/is not an earlier part of this branch/, review.name);
  git("reset", "-q", "--hard", start);
  commit(...mine, { ...silent, name, fingerprint: "newer" });
  git("push", "-q", "--force", "origin", `HEAD:refs/heads/factory/${id}`);
  assert.match(checker("claude").says, /Do a full check, because bounce-made.json does not say that a checker checked the whole ticket/);
});

test("commands run again in their own folder, so nothing in the checker's worktree is lost or wrongly counted", (t) => {
  const { box, checker, records, setLane } = project(t);
  setLane({ setup: 'touch "$(git rev-parse --git-dir)/ready"' });
  box.write(box.root, { "edit.sh": `cd "${box.root}"/${id}-checker-claude-* && echo draft >> src/main.mjs && git add src/main.mjs\n` });
  const inside = ["--covers", "1", "--run", `test -e "$(git rev-parse --git-dir)/ready" && pwd && ${ada[3]}`, "--expect", "Hello Ada!"];
  const first = checker("antigravity");
  const afterFix = (action, name) => ["--covers", "1", "--run", `if grep -q friend ${greet}; then ${action}; fi; node src/main.mjs ${name}`, "--expect", `Hello ${name}!`];
  first.proves(afterFix(`echo more >> ${page}; sh "$(git rev-parse --git-common-dir)/../../edit.sh"`, "Cy"), inside, afterFix("kill -9 $PPID", "Di"));
  accepted(first.bounce("Odd greeting", ...whole));
  accepted(box.build(id, fixed));
  const { folder, ok } = box.take(id, "checker", "claude");
  assert.equal(ok, false);
  assert.deepEqual(records(folder, "evidence").filter((item) => item.by === "claude").map((item) => item.output), [".\nHello Ada!\n"]);
  assert.match(box.run("git", ["diff", "--cached"], { cwd: folder }).output, /^\+draft$/m);
  box.run("git", ["reset", "-q", "--hard"], { cwd: folder });
  accepted(box.factory("claude", "checker")(["review", id, ...whole], { cwd: folder }));
  assert.equal(records(folder, "review")[0].follows, records(folder, "bounce")[0].name);
});

test("a builder's own command is never repeated as somebody else's evidence", (t) => {
  const { box, checker, records } = project(t);
  const first = checker("antigravity");
  first.proves(ada);
  accepted(first.bounce("Odd greeting", ...whole));
  const [real] = records(first.folder, "evidence");
  const leaky = { [greet]: fixed[greet].replace("}!`", "}! /Users/${\"someone\"}/notes`") };
  const { folder } = box.build(id, { ...leaky, [`proof/${id}/evidence-easy.json`]: JSON.stringify({ ...real, covers: [2], command: "node src/main.mjs Easy", expect: ["Hello"], output: "Hello" }) });
  box.run("git", ["push", "-q", "origin", `HEAD:refs/heads/factory/${id}`], { cwd: folder });
  const { says } = checker("claude");
  assert.doesNotMatch(says, /Easy/);
  assert.match(says, /: 0 of 1\.[\s\S]*Not saved, because it contains something the home-path rule blocks[\s\S]*by hand:\n- 1\. .*\n- 2\. /);
});

test("what the script repeated after a fix is no proof once main moves the ticket to the full lane", (t) => {
  const { box, checker, setLane } = project(t, WORK, {});
  const first = checker("antigravity");
  first.proves(ada);
  accepted(first.bounce("Odd page", ...whole));
  accepted(box.build(id, { [page]: "# Hello Ada!\n" }));
  assert.match(checker("claude").says, /: 1 of 1\./);
  setLane({ fullLane: { greetings: "hello" } });
  accepted(box.review(id, "antigravity"));
  refused(box.gate(id), /\[evidence\] No current evidence for "Running the app with Ada.*because the ticket is in the full lane now/);
  accepted(box.prove(id, "antigravity"));
  refused(box.gate(id), /\[second-agent\]/);
  assert.match(box.factory("claude", "lead")(["brief", id, "--as", "reviewer"]).output, /"agent": ?"claude"/);
  accepted(box.review(id, "claude"));
  accepted(box.gate(id));
});

test("nothing carries over from a check in the full lane", (t) => {
  const risky = { ...WORK, [greet]: `${WORK[greet]}export const payment = 1;\n` };
  const { box, checker, records } = project(t, risky);
  refused(box.take(id, "checker", "antigravity"), /full lane/);
  const { folder } = box.take(id, "reviewer", "antigravity");
  accepted(box.factory("antigravity", "reviewer")(["bounce", id, "--class", "greeting", "--why", "Odd", "--repro", "node src/main.mjs", ...whole], { cwd: folder }));
  const [bounce] = records(folder, "bounce");
  assert.deepEqual([bounce.role, bounce.summary, bounce.tried], ["reviewer", undefined, undefined]);
  const { name, ...entry } = { ...bounce, name: "bounce-made.json", role: "checker", summary: whole[1], tried: [whole[3]] };
  box.write(folder, { [`proof/${id}/${name}`]: JSON.stringify(entry) });
  const git = (...args) => box.as("antigravity", "reviewer")("git", args, { cwd: folder });
  git("add", "-A");
  git("commit", "-qm", "made up");
  git("push", "-q", "origin", `HEAD:refs/heads/factory/${id}`);
  accepted(box.build(id, WORK));
  const second = checker("claude");
  assert.match(second.says, /Do a full check, because the ticket was in the full lane at bounce-made/);
  assert.doesNotMatch(second.says, /running again|git diff/);
});
