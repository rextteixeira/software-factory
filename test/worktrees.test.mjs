import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accepted } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function project(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  accepted(box.newTicket());
  const built = box.build("T-001");
  accepted(built);
  const list = () => {
    const result = box.factory("claude")(["worktrees"]);
    accepted(result);
    return result.output;
  };
  const origin = (...args) => box.run("git", ["--git-dir", join(box.root, "origin.git"), ...args]);
  return { box, builder: built.folder, list, origin };
}

test("merged worktrees get quoted commands only for clean, submitted code", (t) => {
  const { box, builder, list, origin } = project(t);
  const copy = (name) => {
    const cwd = box.worktree(name);
    box.run("git", ["checkout", "-q", "--detach", "origin/factory/T-001"], { cwd });
    return cwd;
  };
  const spaced = copy("agent's folder");
  const dirty = copy("dirty");
  box.write(dirty, { "src/greet.mjs": "edited", "notes/a": "one", "notes/b": "two" });
  const local = copy("local");
  box.write(local, { "src/greet.mjs": "unsubmitted" });
  box.as("codex")("git", ["commit", "-qam", "extra work"], { cwd: local });
  origin("update-ref", "refs/heads/main", "refs/heads/factory/T-001");
  const snapshot = () => [
    box.run("git", ["worktree", "list"]).output,
    box.run("git", ["branch"]).output,
    ...["src/greet.mjs", "notes/a", "notes/b"].map((file) => readFileSync(join(dirty, file), "utf8")),
  ];
  const before = snapshot();
  const output = list();
  assert.deepEqual(snapshot(), before);
  const [ready, keep] = output.split("Keep these worktrees:");
  assert.match(ready, /remove.*once Rex says yes/i);
  assert.ok(ready.includes(`T-001 merged  ${builder}`));
  assert.ok(ready.includes(`T-001 merged  ${spaced}`));
  const commands = ready.split("\n").filter((line) => line.includes("git worktree remove"));
  assert.equal(commands.length, 2);
  const paths = commands.map((command) => box.run("/bin/sh", ["-c", `git() { printf '%s' "$3"; }; ${command}`]).output);
  assert.deepEqual(paths.sort(), [builder, spaced].sort());
  assert.doesNotMatch(output, /--force/);
  assert.ok(keep.includes(`${dirty}  (3 files`));
  assert.ok(keep.includes(`${local}  (committed work was never submitted)`));
  assert.doesNotMatch(keep, /git worktree remove/);
  assert.ok(!output.includes(box.main));
});

test("only closed tickets appear when origin drops a branch, excluding parked and unrelated trees", (t) => {
  const { box, builder, list, origin } = project(t);
  box.worktree("unrelated");
  assert.equal(list(), "No finished agent worktrees.\n");
  origin("update-ref", "-d", "refs/heads/factory/T-001");
  const output = list();
  assert.ok(output.includes(`T-001 closed  ${builder}`));
  assert.ok(output.includes(`git worktree remove '${builder}'`));
  const head = box.run("git", ["rev-parse", "HEAD"], { cwd: builder }).output.trim();
  origin("update-ref", "refs/heads/factory/T-001", head);
  accepted(box.factory("claude")(["park", "T-001", "--why", "waiting for Rex"]));
  origin("update-ref", "-d", "refs/heads/factory/T-001");
  assert.equal(list(), "No finished agent worktrees.\n");
});
