import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, rmSync, symlinkSync } from "node:fs";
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
  box.write(box.root, { "bin/gh": GH, asked: "", settings: `[url "${remote}"]\ninsteadOf = ${origin}\n[push]\nfollowTags = true\ngpgSign = true\n[core]\nsparseCheckout = true\n`, "github.com/owner/folder": "" });
  symlinkSync(origin, remote);
  chmodSync(join(box.root, "bin/gh"), 0o755);
  const env = { ROOT: box.root, PATH: `${box.root}/bin:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(box.root, "settings") };
  const run = (name, extra) => ({ name, status: "completed", conclusion: "success", app: { id: 15368 }, ...extra });
  const github = { pull: {}, runs: [run("checks"), run("proof")], land: [`factory/${id}`], fail: false };
  const from = (cwd) => (...args) =>
    box.as("claude", "lead")(process.execPath, [join(box.main, "factory/cli.mjs"), ...args], { cwd, extra: { ...env, GITHUB: JSON.stringify(github) }, mayFail: true });
  const lead = Object.assign(from(box.main), { from });
  const onGitHub = (...args) => box.run("git", ["--git-dir", origin, ...args]).output.trim();
  const asked = () => readFileSync(join(box.root, "asked"), "utf8").trim().split("\n");
  const untouched = (pattern, result = lead("merge", id)) => {
    refused(result, pattern);
    assert.deepEqual([asked(), onGitHub("tag")], [[""], ""]);
  };
  for (const command of ["push -q origin main:develop", "remote set-head origin develop", "config remote.origin.fetch +refs/heads/develop:refs/remotes/origin/develop", "tag -am v1 v1"]) box.run("git", command.split(" "));
  for (const result of [box.newTicket(), box.build(id)]) accepted(result);
  return { box, origin, remote, github, run, lead, onGitHub, asked, untouched };
}

test("nothing is merged or saved unless the ticket is proven, current and green", (t) => {
  const { box, origin, remote, github, run, lead, onGitHub, untouched } = project(t);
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
  rmSync(remote);
  untouched(/fetch.*failed/);
  symlinkSync(origin, remote);
  untouched(/GitHub project/, box.factory("claude", "lead")(["merge", id]));
  for (const ref of ["origin/main", "refs/origin/main", "refs/heads/origin/main", `refs/tags/origin/factory/${id}`, `refs/replace/${onGitHub("rev-parse", "main")}`]) {
    box.run("git", ["update-ref", ref, `refs/remotes/origin/factory/${id}`]);
    for (const args of [["merge", id], ["status"]]) untouched(/hides what is on GitHub[\s\S]*(origin|replace)\//, lead(...args));
    rmSync(join(box.main, ".git", ref));
  }
  const nested = join(box.main, ".claude/worktrees/agent");
  box.run("git", ["worktree", "add", "-q", "--detach", nested, "origin/main"]);
  box.run("/bin/bash", ["-c", `rm -r factory/commands && ln -s ${nested}/factory/commands factory/commands`]);
  box.write(box.main, { "factory/rules.json": "{}\n", ".git/info/sparse-checkout": "/*\n!/factory/rules.json\n", "factory/local.mjs": "export const local = true;\n", ".git/info/exclude": "factory/local.mjs\n" });
  untouched(/factory\/commands\n[\s\S]*factory\/local\.mjs\nfactory\/rules\.json\n[\s\S]*git pull --ff-only/);
  untouched(/differs from main/, lead.from(nested)("merge", id));
  box.run("/bin/bash", ["-c", "rm factory/commands factory/local.mjs && git checkout -q factory"]);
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
  assert.match(lead("merge", id).output, new RegExp(`^T-001 was merged into main[\\s\\S]*${tags[0]} keeps [\\s\\S]*${tags[1]} keeps `));
  assert.equal(onGitHub("tag", "--format=%(objectname) %(refname:short)"), `${head} ${tags[1]}\n${main} ${tags[0]}`);
  const event = readLedger(box.main).findLast((item) => item.type === "merge");
  assert.deepEqual([event.ticket, event.commit, event.restore.map((item) => item.tag)], [id, onGitHub("rev-parse", "main"), tags]);
  refused(lead("merge", id), /already merged/);
  assert.deepEqual(asked(), Array(5).fill(`7 -R owner/app --squash --match-head-commit ${head}`));
  for (const args of [["--force", "origin", `${head}:refs/tags/${tags[0]}`], ["origin", "--delete", tags[0]]]) {
    refused(box.as("claude")("git", ["push", ...args], { mayFail: true }), /restore point/);
  }
  assert.equal(onGitHub("rev-parse", tags[0]), main);
  assert.ok(lead("report").output.includes('T-001 Greet people politely https://github.com/owner/app/pull/7 — node factory/cli.mjs undo T-001 --rex-said "undo T-001"'));
  assert.match(box.factory("claude", "lead")(["undo", id, "--rex-said", "undo T-001"]).output, /brief T-002/);
  assert.equal(onGitHub("rev-parse", tags[1]), head);
});
