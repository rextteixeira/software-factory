import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { record } from "../factory/lib/ledger.mjs";
import * as context from "../factory/lib/context.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function project(t, ids) {
  const box = makeSandbox();
  t.after(() => box.close());
  for (const id of ids) {
    accepted(box.newTicket());
    accepted(box.build(id));
    accepted(box.prove(id));
    accepted(box.review(id));
  }
  if (ids.length > 1) refused(box.factory("claude")(["update", ids[0]]), /require a GitHub project/);
  const owner = join(box.root, "github.com/owner");
  mkdirSync(owner, { recursive: true });
  const origin = join(owner, "app.git");
  renameSync(join(box.root, "origin.git"), origin);
  box.run("git", ["remote", "set-url", "origin", origin]);
  box.write(box.root, {
    calls: "",
    "bin/gh": `#!/bin/sh
set -e
case "$1 $2" in
  "pr list")
    number=$(echo "$6" | cut -d- -f2 | sed 's/^0*//')
    head=$(git rev-parse "origin/$6")
    printf '[{"number":%s,"url":"https://github.com/owner/app/pull/%s","headRefOid":"%s","isDraft":false}]' "$number" "$number" "$head" ;;
  "pr edit") cat >/dev/null ;;
  "api "*)
    if [ "$MODE" = green ]; then
      echo '[{"check_runs":[{"name":"checks","status":"completed","conclusion":"success","app":{"id":15368}},{"name":"proof","status":"completed","conclusion":"success","app":{"id":15368}}]}]'
    else echo '[]'; fi ;;
  "pr update-branch")
    echo "$3" >> "$ROOT/calls"
    if [ "$MODE" = refuse ]; then echo denied >&2; exit 1; fi
    if [ "$MODE" = stale ]; then echo updated; exit 0; fi
    cd "$ORIGIN"
    branch=$(printf 'factory/T-%03d' "$3")
    tree=$(git merge-tree --write-tree "$branch" main)
    commit=$(git commit-tree "$tree" -p "$branch" -p main -m sync)
    git update-ref "refs/heads/$branch" "$commit"
    echo already up-to-date ;;
  *) exit 1 ;;
esac
`,
  });
  chmodSync(join(box.root, "bin/gh"), 0o755);
  const extra = { ROOT: box.root, ORIGIN: origin, PATH: `${box.root}/bin:${process.env.PATH}` };
  const lead = (...args) => box.factory("claude", "lead")(args, { extra });
  const expect = (pattern, ...args) => {
    const result = lead(...args);
    accepted(result);
    assert.match(result.output, pattern);
    return result.output;
  };
  const advance = (files) => {
    box.seedProject(files);
    box.run("git", ["remote", "set-head", "origin", "main"]);
    box.run("git", ["--git-dir", origin, "branch", "-f", "main", "fixture"]);
  };
  const night = (queue) => box.write(box.main, { ".git/factory/night.json": JSON.stringify({
    queue, started: new Date().toISOString(), until: new Date(Date.now() + 60000).toISOString(),
  }) });
  const merged = (id) => box.run("git", ["--git-dir", origin, "branch", "-f", "main", `factory/${id}`]);
  return { box, lead, expect, advance, night, extra, merged, calls: () => readFileSync(join(box.root, "calls"), "utf8") };
}

const first = "T-001";
const second = "T-002";

test("only the first behind branch updates, then the others wait for checks and the merge", (t) => {
  const { lead, expect, advance, night, extra, merged, calls } = project(t, [first, second]);
  refused(lead("update", first), /not finished/i);
  advance({ unrelated: "new", "factory.config.json": JSON.stringify({ night: { supervisedRunsFirst: 0 } }) });
  expect(/behind main.*node factory\/cli.mjs update T-002/, "finish", second);
  expect(/behind main.*update T-001/, "finish", first);
  expect(/T-001.*next: lead[\s\S]*behind main.*update T-001/, "status");
  expect(/behind main.*update T-001/, "brief", first);
  expect(/waiting.*T-001/, "brief", second);
  refused(lead("update", second), /T-001/);
  const report = expect(/Not finished[\s\S]*T-001.*behind main[\s\S]*T-002.*T-001/, "report");
  assert.doesNotMatch(report, /cli\.mjs merge/);
  expect(/Queue: T-001, T-002/, "night", "--start");
  night([first, second]);
  assert.doesNotMatch(expect(/T-001 next: lead.*update T-001/, "night"), /T-002/);
  night([second]);
  refused(lead("night"), /queue is done/);
  extra.MODE = "refuse";
  refused(lead("update", first), /denied/);
  extra.MODE = "stale";
  refused(lead("update", first), /still behind main/);
  extra.MODE = "";
  expect(/still proven.*GitHub is checking.*again/, "update", first);
  refused(lead("update", first), /not behind|up to date/);
  for (const next of ["github", "lead[\\s\\S]*merge T-001"]) {
    expect(new RegExp(`T-001.*next: ${next}[\\s\\S]*T-002.*next: waiting[\\s\\S]*T-001`), "status");
    refused(lead("update", second), /T-001/);
    extra.MODE = "green";
  }
  merged(first);
  refused(lead("update", first), /already merged/);
  night([first, second]);
  for (const command of ["status", "night"]) expect(/T-002.*next: lead[\s\S]*update T-002/, command);
  accepted(lead("stop"));
  refused(lead("update", second), /stopped/);
  assert.equal(calls(), "1\n1\n1\n");
});

test("a clean merge changing a proven file needs proof again", (t) => {
  const { expect, advance } = project(t, [first]);
  expect(/checking/, "finish", first);
  advance({ "src/greet.mjs": '\nexport function greet(name) {\n  return `Hello ${name}`;\n}\n' });
  expect(/needs proof again/, "update", first);
  expect(/next: verifier/, "status");
});

test("conflicts go to the builder before requesting an update", (t) => {
  const { box, lead, expect, advance, night, calls } = project(t, [first]);
  expect(/checking/, "finish", first);
  advance({ "src/greet.mjs": "different\n", "docs/features/greeting.md": "other\n" });
  const files = /conflict.*docs\/features\/greeting.md.*src\/greet.mjs/i;
  refused(lead("update", first), files);
  assert.match(expect(/next: builder/, "status"), files);
  assert.match(expect(/"role": "builder"/, "brief", first), files);
  accepted(box.take(first, "builder", "codex"));
  assert.match(expect(/started 0 min ago/, "status"), files);
  record({ type: "take", ticket: first, role: "builder" }, box.main, new Date(Date.now() - 600 * 60_000));
  night([first]);
  for (const command of ["status", "night"]) {
    assert.match(expect(/started 600 min ago, worth a look/, command), files);
  }
  assert.equal(calls(), "");
});

test("a split directory rename conflicts even without unmerged files", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const cwd = box.worktree("split");
  const git = (...args) => box.run("git", args, { cwd });
  for (const name of ["main", "greet"]) {
    mkdirSync(join(cwd, name));
    git("mv", `src/${name}.mjs`, `${name}/`);
  }
  git("commit", "-qm", "split src");
  box.seedProject({ "src/new.mjs": "new\n" });
  assert.match(context.conflictsWithMain({ cwd, headSha: "HEAD" }), /Merge conflicts with main/);
});
