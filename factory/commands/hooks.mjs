import { readFileSync } from "node:fs";
import { git, Stop } from "../lib/shell.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { leakRules, ruleProblems } from "../lib/rules.mjs";
import { RULES_FILE } from "../lib/config.mjs";
import { show } from "../lib/context.mjs";

const hookGit = (args, options) => git(args, { ...options, insideHook: true });

function preCommit(cwd) {
  const branch = hookGit(["symbolic-ref", "-q", "--short", "HEAD"], { cwd, allowFail: true });
  const started = hookGit(["rev-parse", "-q", "--verify", "HEAD"], { cwd, allowFail: true });
  if (branch === "main" && started) throw new Stop("Nothing is committed straight to main. Start from a ticket.");
  const book = JSON.parse(readFileSync(RULES_FILE, "utf8"));
  const names = hookGit(["diff", "--cached", "--name-only", "-z", "--no-renames", "--diff-filter=ACMT"], { cwd }).split("\0").filter(Boolean);
  const files = names.map((path) => ({
    path,
    before: (started && hookGit(["show", `HEAD:${path}`], { cwd, allowFail: true })) || "",
    after: hookGit(["show", `:${path}`], { cwd }),
  }));
  const problems = ruleProblems(files, { ...book, rules: leakRules(book), ignore: [RULES_FILE] });
  if (problems.length) throw new Stop(`Commit refused:\n${show(problems)}`);
}

function commitMessage(cwd, file) {
  const me = whoAmI();
  hookGit(["interpret-trailers", "--in-place", "--if-exists", "replace", "--trailer", `Factory-Builder: ${me.name} ${me.session}`, file], { cwd });
}

function prePush(cwd) {
  for (const line of readFileSync(0, "utf8").split("\n").filter(Boolean)) {
    const [, local, target, remote] = line.split(" ");
    if (target === "refs/heads/main") throw new Stop("Nothing is pushed straight to main. Proven work gets there with: node factory/cli.mjs merge <id>. Rex can always go back.");
    if (target.startsWith("refs/tags/restore/") && !/^0+$/.test(remote)) throw new Stop(`${target.slice(10)} is a restore point. It is never moved or deleted, so Rex can always go back.`);
    if (!target.startsWith("refs/heads/factory/")) continue;
    if (/^0+$/.test(local)) throw new Stop(`${target.slice(11)} is not deleted from here. GitHub removes it after the merge.`);
    if (/^0+$/.test(remote)) continue;
    if (hookGit(["merge-base", "--is-ancestor", remote, local], { cwd, allowFail: true }) === null) {
      throw new Stop(`This push would erase work on ${target.slice(11)}. Fetch it and build on top.`);
    }
  }
}

export function hook({ cwd, args: [name, file] }) {
  if (name === "pre-commit") preCommit(cwd);
  else if (name === "commit-msg") commitMessage(cwd, file);
  else if (name === "pre-push") prePush(cwd);
  else throw new Stop(`Unknown hook ${name}`);
  return "";
}
