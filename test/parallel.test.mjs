import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { CONFIG_FILE, DEFAULTS, readJson } from "../factory/lib/config.mjs";
import * as glob from "../factory/lib/glob.mjs";
import { buildingNow, readLedger } from "../factory/lib/ledger.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET } from "./helpers/sandbox.mjs";

function sandbox(t) {
  const box = makeSandbox({ limits: {} });
  t.after(() => box.close());
  const lead = box.factory("claude", "lead");
  const next = (id) => lead(["status"]).output.split(/\n(?=T-)/).find((row) => row.includes(`${id}  `));
  const take = (id, agent = "codex", folder = box.worktree(id)) =>
    ({ folder, ...box.factory(agent, "builder")(["take", id, "--as", "builder"], { cwd: folder }) });
  return { box, lead, next, take };
}

test("two touch lists overlap when one file could match both", () => {
  const cases = [
    ["src/a.mjs", "src/b.mjs", false],
    ["src/**", "src-old/a.mjs", false],
    ["src/*", "src/deep/a.mjs", false],
    ["src/*.mjs", "src/a*", true],
    ["src/*.mjs", "src/*.md", false],
    ["**/*.md", "docs/features/**", true],
    ["**/a.mjs", "a.mjs", true],
    ["**/a.mjs", "src/ba.mjs", false],
    ["src/?.js", "src/ab.js", false],
    ["{src,lib}/**", "lib/a.mjs", true],
    ["{a,{b,c}}/x", "c/*", true],
  ];
  for (const [one, other, expected] of cases) {
    const bothWays = [glob.overlap(["x", one], [other, "y"]), glob.overlap(["x", other], [one, "y"])];
    assert.deepEqual(bothWays, [expected, expected], `${one} ${other}`);
  }
});

test("a ticket waits for the one that changes the same files, until that is merged or parked", (t) => {
  const { box, lead, next, take } = sandbox(t);
  accepted(box.newTicket({ touch: `${TICKET.touch}, src/**` }));
  accepted(box.newTicket({ touch: "src/greet.mjs" }));
  accepted(box.newTicket({ touch: "lib/**" }));
  const unreadable = box.run("git", ["commit-tree", "main^{tree}", "-m", "no shared history"]).output.trim();
  box.run("git", ["push", "-q", "--no-verify", "origin", `${unreadable}:refs/heads/factory/T-050`]);
  const waiting = /next: waiting[\s\S]*T-001/;
  assert.match(next("T-001"), /next: builder/);
  assert.match(next("T-002"), waiting);
  assert.match(next("T-003"), /next: builder/);
  refused(take("T-002"), /T-002 waits for T-001/);
  accepted(box.build("T-001"));
  refused(take("T-002"), /T-002 waits for T-001/);
  const night = (queue) => {
    box.write(box.main, { ".git/factory/night.json": JSON.stringify({ queue, started: new Date().toISOString(), until: new Date(Date.now() + 600_000).toISOString() }) });
    return lead(["night"]);
  };
  assert.match(night(["T-001", "T-002"]).output, /T-001 next: verifier[\s\S]*T-002 next: waiting.*T-001/);
  refused(night(["T-002"]), /T-002 next: waiting.*T-001[\s\S]*queue is done/);
  for (const extra of [[], ["--as", "builder"]]) {
    const brief = lead(["brief", "T-002", ...extra]);
    accepted(brief);
    assert.match(brief.output, waiting);
  }
  accepted(lead(["park", "T-001", "--why", "pick a colour"]));
  assert.match(next("T-002"), /next: builder/);
  const second = take("T-002");
  accepted(second);
  accepted(lead(["unpark", "T-001", "--rex-said", "blue"]));
  refused(take("T-001", "claude"), /T-001 waits for T-002/);
  accepted(take("T-002", "codex", second.folder));
  box.run("git", ["--git-dir", join(box.root, "origin.git"), "update-ref", "refs/heads/main", "refs/heads/factory/T-002"]);
  accepted(take("T-001", "claude"));
});

test("a failed setup leaves the ticket free for a fresh builder", (t) => {
  const { box, next, take } = sandbox(t);
  box.seedProject({ [CONFIG_FILE]: JSON.stringify({ ...readJson(join(box.main, CONFIG_FILE)), setup: "test -f ../ready" }) });
  accepted(box.newTicket());
  refused(take("T-001"), /test -f \.\.\/ready failed/);
  assert.match(next("T-001"), /not started/);
  box.write(box.root, { ready: "" });
  accepted(take("T-001", "claude"));
});

test("four builders work at once by default, even when more take tickets at the same moment", (t) => {
  const { box } = sandbox(t);
  for (const config of [DEFAULTS, readJson(CONFIG_FILE), readJson(join(box.main, CONFIG_FILE))]) assert.equal(config.limits.parallel, 4);
  const together = (ids) => {
    const takes = ids.map((id, index) => `(cd "${box.worktree(id)}"; CLAUDECODE=1 T3CODE_THREAD_ID=${id}-${index} "${process.execPath}" factory/cli.mjs take ${id} --as builder) &`);
    const { output } = box.run("/bin/bash", ["-c", `${takes.join(" ")} wait`]);
    return { output, started: output.match(/You are the builder/g)?.length, building: buildingNow(readLedger(box.main)).length };
  };
  for (const number of [1, 2, 3, 4, 5, 6, 7, 8]) box.seedTicket(`T-00${number}`, { touch: number < 4 ? "src/greet.mjs" : `src/${number}.mjs` });
  const same = together(["T-001", "T-001", "T-002", "T-003"]);
  assert.deepEqual([same.started, same.building], [1, 1], same.output);
  assert.equal(same.output.match(/T-00[23] waits for T-001, which changes the same files/g)?.length, 2, same.output);
  const apart = together(["T-004", "T-005", "T-006", "T-007", "T-008"]);
  assert.deepEqual([apart.started, apart.building], [3, 4], apart.output);
  assert.equal(apart.output.match(/(T-00\d, ){3}T-00\d are already being built\. The limit is 4 at once/g)?.length, 2);
});
