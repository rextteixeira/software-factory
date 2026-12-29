import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { readLedger } from "../factory/lib/ledger.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, WORK } from "./helpers/sandbox.mjs";

const id = "T-001";
const GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { pull, runs, land, fail } = JSON.parse(process.env.GITHUB);
const git = (...args) => execFileSync("git", ["--git-dir", process.env.ROOT + "/origin.git", ...args], { encoding: "utf8" }).trim();
const [area, verb, ...rest] = process.argv.slice(2);
if (verb === "list") {
  console.log(JSON.stringify([{ number: 7, url: "https://github.com/owner/app/pull/7", headRefOid: git("rev-parse", "factory/T-001"), ...pull }]));
} else if (area === "api") {
  if (!runs) throw new Error("offline");
  console.log(JSON.stringify([{ check_runs: runs }]));
} else if (verb === "merge") {
  appendFileSync(process.env.ROOT + "/asked", rest.join(" ") + "\\n");
  for (const tree of land) git("update-ref", "refs/heads/main", git("commit-tree", tree + "^{tree}", "-p", "main", "-m", "landed"));
  if (fail) throw new Error("GitHub said no");
}
`;

function project(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  const origin = join(box.root, "origin.git");
  const remote = join(box.root, "github.com/owner/app.git");
  box.write(box.root, { "bin/gh": GH, asked: "", "github.com/owner/folder": "" });
  symlinkSync(origin, remote);
  chmodSync(join(box.root, "bin/gh"), 0o755);
  const run = (name, extra) => ({ name, status: "completed", conclusion: "success", app: { id: 15368 }, ...extra });
  const github = { pull: {}, runs: [run("checks"), run("proof")], land: [`factory/${id}`], fail: false };
  const from = (cwd) => (...args) => {
    box.run("git", ["remote", "set-url", "origin", remote]);
    const extra = { ROOT: box.root, GITHUB: JSON.stringify(github), PATH: `${box.root}/bin:${process.env.PATH}` };
    const result = box.as("claude", "lead")(process.execPath, [join(box.main, "factory/cli.mjs"), ...args], { cwd, extra, mayFail: true });
    box.run("git", ["remote", "set-url", "origin", origin]);
    return result;
  };
  const lead = Object.assign(from(box.main), { from });
  const onGitHub = (...args) => box.run("git", ["--git-dir", origin, ...args]).output.trim();
  const asked = () => readFileSync(join(box.root, "asked"), "utf8").trim().split("\n");
  const untouched = (pattern, result = lead("merge", id)) => {
    refused(result, pattern);
    assert.deepEqual([asked(), onGitHub("tag")], [[""], ""]);
  };
  box.run("git", ["push", "-q", "origin", "main:develop"]);
  box.run("git", ["remote", "set-head", "origin", "develop"]);
  accepted(box.newTicket());
  accepted(box.build(id));
  return { box, origin, github, run, lead, onGitHub, asked, untouched };
}

test("nothing is merged or saved unless the ticket is proven, current and green", (t) => {
  const { box, origin, github, run, lead, onGitHub, untouched } = project(t);
  untouched(/needs proof.*No current evidence/);
  for (const step of [box.prove, box.review]) accepted(step(id));
  untouched(/Not finished/);
  accepted(lead("finish", id));
  const proof = (extra) => ({ runs: [run("checks"), run("proof", extra)] });
  for (const [changes, reason] of [
    [{ pull: { isDraft: true } }, /draft/],
    [{ pull: { headRefOid: "different" } }, /different commit/],
    [{ runs: [run("checks")] }, /still checking: proof/],
    [proof({ status: "in_progress", conclusion: null }), /still checking: proof/],
    [proof({ conclusion: "failure" }), /failed: proof \(failure\)/],
    [proof({ conclusion: "skipped" }), /failed: proof \(skipped\)/],
    [proof({ app: { id: 1 } }), /still checking: proof/],
    [{ runs: null }, /Cannot verify GitHub checks[\s\S]*offline/],
  ]) {
    Object.assign(github, { pull: {} }, changes);
    untouched(reason);
  }
  Object.assign(github, proof());
  renameSync(origin, `${origin}.away`);
  const unreachable = lead("merge", id);
  renameSync(`${origin}.away`, origin);
  untouched(/fetch.*failed/, unreachable);
  untouched(/GitHub project/, box.factory("claude", "lead")(["merge", id]));
  box.write(box.main, { "factory/rules.json": "{}\n" });
  untouched(/factory\/rules\.json[\s\S]*git pull --ff-only/);
  const nested = join(box.main, ".claude/worktrees/agent");
  box.run("git", ["worktree", "add", "-q", "--detach", nested, "origin/main"]);
  untouched(/differs from main/, lead.from(nested)("merge", id));
  box.run("git", ["checkout", "factory/rules.json"]);
  const main = onGitHub("rev-parse", "main");
  onGitHub("update-ref", "refs/heads/main", onGitHub("commit-tree", "main^{tree}", "-p", "main", "-m", "newer"));
  untouched(/behind main/);
  onGitHub("update-ref", "refs/heads/main", main);
  accepted(lead("stop"));
  untouched(/stopped/);
  accepted(lead("resume", "--rex-said", "go"));
  accepted(lead("park", id, "--why", "pick a colour"));
  untouched(/parked.*pick a colour/);
  accepted(lead("unpark", id, "--rex-said", "blue"));
  const { folder } = box.take(id, "reviewer", "claude");
  accepted(box.factory("claude", "reviewer")(["bounce", id, "--class", "greeting", "--why", "wrong name", "--repro", "run it"], { cwd: folder }));
  untouched(/sent back.*wrong name/);
  accepted(box.build(id, { "src/greet.mjs": WORK["src/greet.mjs"].replace("!", "!!") }));
  untouched(/needs proof.*Older evidence/);
});

test("a merge saves both restore points first and reports what main really shows", (t) => {
  const { box, origin, github, lead, onGitHub, asked } = project(t);
  for (const step of [box.prove, box.review]) accepted(step(id));
  assert.match(lead("finish", id).output, /next: lead\. .*merge T-001/);
  const [main, head] = ["main", `factory/${id}`].map((name) => onGitHub("rev-parse", name));
  const tags = [`restore/${id}/main-${main.slice(0, 8)}`, `restore/${id}/branch-${head.slice(0, 8)}`];
  box.write(origin, { "hooks/post-receive": `#!/bin/sh\ngit update-ref refs/tags/${tags[0]} ${head}\n` });
  chmodSync(join(origin, "hooks/post-receive"), 0o755);
  refused(lead("merge", id), /different commit for restore\/T-001\/main-.*No merge was asked for/);
  rmSync(join(origin, "hooks/post-receive"));
  refused(lead("merge", id), /could not be saved[\s\S]*No merge was asked for/);
  assert.deepEqual(asked(), [""]);
  onGitHub("update-ref", `refs/tags/${tags[0]}`, main);
  Object.assign(github, { land: [], fail: true });
  refused(lead("merge", id), /T-001 was not merged[\s\S]*GitHub said no/);
  for (const land of [[main, head], [`${head}~1`]]) {
    Object.assign(github, { land, fail: land.length > 1 });
    refused(lead("merge", id), /T-001 was merged, but something else landed/);
    onGitHub("update-ref", "refs/heads/main", main);
  }
  Object.assign(github, { land: [head], fail: true });
  assert.match(lead("merge", id).output, /GitHub answered with an error[\s\S]*T-001 was merged into main/);
  onGitHub("update-ref", "refs/heads/main", main);
  github.fail = false;
  const { output } = lead("merge", id);
  assert.match(output, /^T-001 was merged into main/);
  for (const tag of tags) assert.ok(output.includes(`${tag} keeps `), output);
  assert.deepEqual(tags.map((tag) => onGitHub("rev-parse", tag)), [main, head]);
  assert.equal(asked().at(-1), `7 -R owner/app --squash --match-head-commit ${head}`);
  const event = readLedger(box.main).findLast((item) => item.type === "merge");
  assert.deepEqual([event.ticket, event.commit, event.restore.map((item) => item.tag)], [id, onGitHub("rev-parse", "main"), tags]);
  refused(lead("merge", id), /already merged/);
  assert.equal(asked().length, 5);
  const push = (...args) => box.as("claude")("git", ["push", ...args], { mayFail: true });
  refused(push("--force", "origin", `${head}:refs/tags/${tags[0]}`), /restore point/);
  refused(push("origin", "--delete", tags[0]), /restore point/);
  assert.equal(onGitHub("rev-parse", tags[0]), main);
});
