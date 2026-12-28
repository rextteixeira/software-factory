import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeSandbox } from "./helpers/sandbox.mjs";

const collision = "error: cannot lock ref 'refs/remotes/origin/main': is at abc but expected def";

function failingGit(t, message, { command = "fetch", once = false } = {}) {
  const box = makeSandbox();
  t.after(() => box.close());
  const calls = join(box.root, "calls");
  const realGit = box.run("which", ["git"]).output.trim();
  box.write(box.root, {
    "bin/git": `#!/bin/sh
if [ "$1" = "$FAIL_COMMAND" ]; then
  echo "$*" >> "$CALLS"
  if [ "$ONCE" != true ] || [ "$(wc -l < "$CALLS")" -eq 1 ]; then
    echo "$FAIL_MESSAGE" >&2
    exit 1
  fi
fi
exec "$REAL_GIT" "$@"
`,
  });
  chmodSync(join(box.root, "bin/git"), 0o755);
  const extra = {
    PATH: `${box.root}/bin:${process.env.PATH}`, REAL_GIT: realGit, CALLS: calls,
    FAIL_COMMAND: command, FAIL_MESSAGE: message, ONCE: String(once),
  };
  return {
    run: (...args) => box.run(process.execPath, args, { extra, mayFail: true }),
    attempts: () => readFileSync(calls, "utf8").trim().split("\n").length,
  };
}

test("status recovers silently when a ref lock clears", (t) => {
  const git = failingGit(t, collision, { once: true });
  const result = git.run("factory/cli.mjs", "status");
  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /^No open tickets\./);
  assert.doesNotMatch(result.output, /cannot lock ref/);
  assert.equal(git.attempts(), 2);
});

test("status gives up on a persistent ref lock and shows Git's error", (t) => {
  const git = failingGit(t, collision);
  const result = git.run("factory/cli.mjs", "status");
  assert.equal(result.ok, false);
  assert.ok(result.output.includes(collision));
  assert.ok(git.attempts() > 1 && git.attempts() <= 5);
});

for (const message of ["fatal: remote unreachable", "fatal: Unable to create '.git/index.lock'"]) {
  test(`status reports a single fetch failure for ${message}`, (t) => {
    const git = failingGit(t, message);
    const result = git.run("factory/cli.mjs", "status");
    assert.equal(result.ok, false);
    assert.ok(result.output.includes(message));
    assert.equal(git.attempts(), 1);
  });
}

test("doctor still finishes after retrying a failed fetch", (t) => {
  const git = failingGit(t, collision);
  const result = git.run("factory/cli.mjs", "doctor");
  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /Rules and tickets are valid/);
  assert.ok(git.attempts() > 1 && git.attempts() <= 5);
});

test("a push with the same ref lock error is never retried", (t) => {
  const git = failingGit(t, collision, { command: "push" });
  const result = git.run("--input-type=module", "-e", 'import { git } from "./factory/lib/shell.mjs"; git(["push"]);');
  assert.equal(result.ok, false);
  assert.ok(result.output.includes(collision));
  assert.equal(git.attempts(), 1);
});
