import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

test("only successful GitHub checks on the current pull request unlock merge advice", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const id = "T-001";
  accepted(box.newTicket());
  accepted(box.build(id));
  accepted(box.review(id));
  accepted(box.newTicket({ title: "Another greeting" }));
  const git = (...args) => box.run("git", args).output.trim();
  const head = git("rev-parse", "origin/factory/T-001");
  const owner = join(box.root, "github.com/owner");
  mkdirSync(owner, { recursive: true });
  const origin = join(owner, "app.git");
  renameSync(join(box.root, "origin.git"), origin);
  git("remote", "set-url", "origin", origin);
  box.write(box.root, {
    "bin/gh": `#!/bin/sh
case "$1 $2" in
  "pr list") echo "$PULL" ;;
  "pr edit") cat > "$ROOT/body" ;;
  "pr ready") echo "$3" > "$ROOT/ready" ;;
  "api repos/owner/app/commits/$HEAD_SHA/check-runs?"*)
    if [ "$RUNS" = "null" ]; then echo offline >&2; exit 1; fi
    echo "$RUNS" ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
`,
  });
  chmodSync(join(box.root, "bin/gh"), 0o755);
  const url = "https://github.com/owner/app/pull/7";
  const pull = { number: 7, url, headRefOid: head, isDraft: true };
  const checks = { id: 10, name: "checks", status: "completed", conclusion: "success", app: { id: 15368 } };
  const proof = { ...checks, id: 11, name: "proof" };
  let runs = [];
  const lead = (...args) => box.factory("claude", "lead")(args, { extra: {
    ROOT: box.root, PATH: `${box.root}/bin:${process.env.PATH}`, HEAD_SHA: head,
    PULL: JSON.stringify([pull]), RUNS: JSON.stringify(runs && [{ check_runs: runs }]),
  } });
  const expect = (result, pattern) => {
    accepted(result);
    assert.match(result.output, pattern);
    return result.output;
  };
  const unfinished = (reason) => {
    const report = expect(lead("report"), /## Not finished/);
    const [ready, busy] = report.split("## Not finished");
    assert.doesNotMatch(ready, /T-001/);
    assert.match(busy, reason);
  };
  unfinished(/T-001.*finish T-001/);
  const waiting = expect(lead("finish", id), /GitHub is still checking.*checks.*proof/);
  assert.ok(waiting.includes(url));
  assert.equal(readFileSync(join(box.root, "ready"), "utf8").trim(), "7");
  assert.doesNotMatch(waiting, /merge/i);
  assert.match(readFileSync(join(box.root, "body"), "utf8"), /cli\.mjs merge T-001.*Rex can always go back/);
  assert.match(readFileSync(join(box.root, "body"), "utf8"), /What was run, and what happened:\n- empty name prints Hello !/);
  pull.isDraft = false;
  runs = [checks, { ...proof, status: "in_progress", conclusion: null }];
  for (const args of [["status"], ["brief", id]]) {
    const result = expect(lead(...args), /github[\s\S]*GitHub is still checking.*proof/);
    assert.ok(result.includes(url));
    assert.doesNotMatch(result, /merge\b|checking.*checks\b/i);
  }
  unfinished(/T-001.*still checking.*proof/);
  const start = () => box.write(box.main, { ".git/factory/night.json": JSON.stringify({
    queue: [id], started: new Date().toISOString(), until: new Date(Date.now() + 60000).toISOString(),
  }) });
  start();
  expect(lead("night"), /T-001 next: github.*proof/);
  runs = [{ ...proof, id: 15, conclusion: "cancelled" }, checks, proof, { ...checks, id: 14, conclusion: "failure" }];
  refused(lead("finish", id), /checks.*failure.*proof.*cancelled/);
  expect(lead("status"), /next: lead[\s\S]*checks.*proof/);
  expect(lead("night"), /T-001 next: lead.*checks.*proof/);
  unfinished(/T-001.*checks.*proof/);
  runs = [checks, { ...proof, conclusion: "skipped" }];
  refused(lead("finish", id), /proof.*skipped/);
  runs = null;
  expect(lead("status"), /next: lead[\s\S]*offline[\s\S]*T-002/);
  refused(lead("finish", id), /offline/);
  runs = [checks, proof, { ...proof, id: 9, conclusion: "failure" }];
  pull.headRefOid = "different";
  refused(lead("finish", id), /different commit/);
  expect(lead("status"), /next: lead[\s\S]*different commit[\s\S]*T-002/);
  pull.headRefOid = head;
  renameSync(origin, join(owner, "unavailable.git"));
  const cached = expect(lead("status"), /cached branches[\s\S]*T-001.*next: lead[\s\S]*T-002/);
  assert.doesNotMatch(cached, /cli\.mjs merge/);
  renameSync(join(owner, "unavailable.git"), origin);
  start();
  for (const args of [["finish", id], ["status"], ["brief", id], ["night"]]) expect(lead(...args), /next: lead[\s\S]*node factory\/cli\.mjs merge T-001.*https:/);
  expect(lead("report"), /Proven, ready to merge\n- T-001.*next: lead.*cli\.mjs merge T-001.*https:/);
  git("--git-dir", origin, "branch", "-f", "main", head);
  for (const command of ["brief", "finish"]) refused(lead(command, id), /already merged/);
});
