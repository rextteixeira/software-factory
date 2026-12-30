import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, run, shorten } from "./shell.mjs";
import { changedTests } from "./change.mjs";
import { needsFailingTest } from "./ticket.mjs";

const failed = (code, message, output = "") => ({ code, message, fix: output && shorten(output.trim(), 2500) });

export function failedSetup(config, cwd) {
  if (!config.setup) return null;
  const result = run(config.setup, { cwd, minutes: config.limits.commandMinutes });
  return result.exit === 0 ? null : result;
}

export function withTree(cwd, commit, work) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "factory-tree-")));
  const tree = join(folder, "tree");
  git(["worktree", "add", "-q", "--detach", tree, commit], { cwd });
  try {
    return work(tree);
  } finally {
    git(["worktree", "remove", "--force", tree], { cwd, allowFail: true });
    rmSync(folder, { recursive: true, force: true });
  }
}

function withOldCode(change, config, work) {
  return withTree(change.cwd, change.mergeBase, (tree) => {
    const tests = changedTests(change, config).map((file) => file.path);
    if (tests.length) git(["--literal-pathspecs", "checkout", "-q", change.headSha, "--", ...tests], { cwd: tree });
    return work(tree);
  });
}

export function runChecks(change, config, say = () => {}) {
  const { cwd, ticket } = change;
  const minutes = config.limits.commandMinutes;
  const found = [];
  if (config.checks.length === 0) found.push(failed("checks", "factory.config.json lists no checks to run."));
  for (const command of [...config.checks, ticket.verify].filter(Boolean)) {
    say(`running: ${command}`);
    const result = run(command, { cwd, minutes });
    if (result.exit !== 0) {
      found.push(failed("checks", `${command} ${result.timedOut ? `took over ${minutes} minutes` : `failed with exit ${result.exit}`}`, result.output));
    }
  }
  if (found.length === 0 && needsFailingTest(ticket)) {
    say(`running against the old code, where it must fail: ${ticket.verify}`);
    const before = withOldCode(change, config, (tree) => {
      const setup = failedSetup(config, tree);
      return setup ? { setup } : run(ticket.verify, { cwd: tree, minutes });
    });
    if (before.setup) found.push(failed("setup", `${config.setup} failed on the old code`, before.setup.output));
    else if (before.timedOut) found.push(failed("red-green", "The verify command never finished on the old code, so it proves nothing."));
    else if (before.exit === 0) {
      found.push(failed("red-green", "The verify command also passes without this change, so it proves nothing. Make the test check the new behaviour."));
    }
  }
  return found;
}

export function replayEvidence(change, proof, config, say = () => {}) {
  const found = [];
  const current = proof.evidence.filter((entry) => entry.kind === "command" && entry.fingerprint === change.fingerprint && !entry.local);
  for (const entry of current) {
    say(`replaying evidence: ${entry.command}`);
    const result = run(entry.command, { cwd: change.cwd, minutes: config.limits.commandMinutes });
    const missing = entry.expect.find((item) => !result.output.includes(item));
    if (result.exit !== 0) found.push(failed("replay", `${entry.command} failed with exit ${result.exit} when run again`, result.output));
    else if (missing) found.push(failed("replay", `${entry.command} no longer prints: ${missing}`, result.output));
  }
  return found;
}
