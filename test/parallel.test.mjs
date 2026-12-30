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
    ["src/**", "src/greet.mjs", true],
    ["src/a.mjs", "src/b.mjs", false],
    ["src/a.mjs", "src/a.mjs", true],
    ["src/**", "test/**", false],
    ["src/**", "src-old/a.mjs", false],
    ["src/*", "src/deep/a.mjs", false],
    ["src/*.mjs", "src/a*", true],
    ["src/*.mjs", "src/*.md", false],
    ["**/*.md", "docs/features/**", true],
    ["**/a.mjs", "a.mjs", true],
    ["**/a.mjs", "src/ba.mjs", false],
    ["src/?.js", "src/ab.js", false],
    ["{src,lib}/**", "lib/a.mjs", true],
    ["{src,lib}/*.{js,ts}", "test/a.js", false],
    ["{a,b}".repeat(9), "z", true],
  ];
  for (const [one, other, expected] of cases) {
    for (const [left, right] of [[one, other], [other, one]]) {
      assert.equal(glob.overlap(["x", left], [right, "y"]), expected, `${left} ${right}`);
    }
  }
});

test("four builders work at once by default, and the fifth hears who they are", (t) => {
  const { box, take } = sandbox(t);
  for (const config of [DEFAULTS, readJson(CONFIG_FILE), readJson(join(box.main, CONFIG_FILE))]) assert.equal(config.limits.parallel, 4);
  const start = (number) => {
    accepted(box.newTicket({ touch: `src/part-${number}.mjs` }));
    return take(`T-00${number}`);
  };
  for (const number of [1, 2, 3, 4]) accepted(start(number));
  refused(start(5), /T-001, T-002, T-003, T-004 are already being built\. The limit is 4 at once/);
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
  assert.match(next("T-002"), /next: builder/);
  box.run("git", ["--git-dir", join(box.root, "origin.git"), "update-ref", "refs/heads/main", "refs/heads/factory/T-002"]);
  accepted(lead(["status"]));
  accepted(take("T-001", "claude"));
});

const MEET = 'if [ -d ../meet ]; then touch "../meet/$$"; until [ "$(ls ../meet | wc -l)" -ge 2 ]; do sleep 0.05; done; fi';

test("builders who take tickets at the same moment are let in one at a time", async (t) => {
  const cases = [
    { name: "one place left", touch: [1, 2, 3, 4, 5].map((number) => `src/${number}.mjs`), first: ["T-001", "T-002", "T-003"], atOnce: ["T-004", "T-005"], building: 4, why: /T-001, T-002, T-003, T-00[45] are already being built\. The limit is 4 at once/ },
    { name: "the same file", touch: ["src/greet.mjs", "src/greet.mjs"], first: [], atOnce: ["T-001", "T-002"], building: 1, why: /T-00[12] waits for T-00[12], which changes the same files/ },
    { name: "the same ticket", touch: ["src/greet.mjs"], first: [], atOnce: ["T-001", "T-001"], building: 1, why: /Another builder has had T-001 since/ },
  ];
  for (const { name, touch, first, atOnce, building, why } of cases) {
    await t.test(name, async (t) => {
      const { box, take } = sandbox(t);
      box.seedProject({ [CONFIG_FILE]: JSON.stringify({ ...readJson(join(box.main, CONFIG_FILE)), setup: MEET }) });
      touch.forEach((files, index) => box.seedTicket(`T-00${index + 1}`, { touch: files }));
      for (const id of first) accepted(take(id));
      box.write(box.root, { "meet/.keep": "" });
      const results = await box.takeAtOnce(atOnce);
      const output = results.map((result) => result.output).join("\n");
      assert.equal(results.filter((result) => result.ok).length, 1, output);
      refused(results.find((result) => !result.ok), why);
      assert.equal(buildingNow(readLedger(box.main)).length, building);
    });
  }
});
