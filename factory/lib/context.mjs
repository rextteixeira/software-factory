import { spawnSync } from "node:child_process";
import { git, Stop } from "./shell.mjs";
import { readConfig, readRules } from "./config.mjs";
import { readChange } from "./change.mjs";
import { readProof } from "./proof.mjs";
import { leakRules } from "./rules.mjs";
import { proofProblems, staticProblems } from "./gate.mjs";
import { readFlag } from "./ledger.mjs";

export const branchOf = (id) => `factory/${id}`;

export function needId(value) {
  if (!/^T-\d{3,}$/.test(value ?? "")) throw new Stop("Give a ticket id such as T-001.");
  return value;
}

export function mainRef(cwd) {
  const name = git(["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], { cwd, allowFail: true });
  return name || "origin/main";
}

export function refresh(cwd) {
  git(["fetch", "-q", "--prune", "origin"], { cwd });
}

export function behindMain({ cwd, mergeBase }) {
  return mergeBase !== git(["rev-parse", mainRef(cwd)], { cwd });
}

export function conflictsWithMain({ cwd, headSha }) {
  const args = ["merge-tree", "--write-tree", "--name-only", "-z", headSha, mainRef(cwd)];
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status === 0) return null;
  if (result.status !== 1) throw new Stop(`Cannot check for conflicts: ${result.error?.message ?? result.stderr}`);
  const files = result.stdout.split("\0\0")[0].split("\0").slice(1);
  return files.length ? `Merge conflicts with main in ${files.join(", ")}.` : "Merge conflicts with main.";
}

export function open({ cwd, base = mainRef(cwd), head = "HEAD" }) {
  const config = readConfig(cwd, base);
  const book = readRules(cwd, base);
  const change = readChange({ cwd, base, head });
  const proof = readProof({ cwd, ref: change.headSha, id: change.id, maxMegabytes: config.limits.proofMegabytes, leakRules: leakRules(book) });
  const code = staticProblems(change, config, book);
  const missing = change.work.length ? proofProblems(change, proof) : [];
  return { config, book, change, proof, code, missing };
}

export function openTicket(cwd, id) {
  const ref = `origin/${branchOf(needId(id))}`;
  if (!git(["rev-parse", "-q", "--verify", ref], { cwd, allowFail: true })) {
    throw new Stop(`${id} has no open branch. Run: node factory/cli.mjs status`);
  }
  return open({ cwd, head: ref });
}

export function openIds(cwd) {
  const merged = new Set(mergedIds(cwd));
  return git(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/factory/"], { cwd })
    .split("\n")
    .map((name) => /^origin\/factory\/(T-\d+)$/.exec(name)?.[1])
    .filter((id) => id && !merged.has(id))
    .sort();
}

export function mergedIds(cwd, base = mainRef(cwd)) {
  const names = git(["ls-tree", "--name-only", base, "tickets/"], { cwd });
  return names.split("\n").map((name) => /T-\d+/.exec(name)?.[0]).filter(Boolean);
}

export function refuseIfStopped(cwd) {
  const stop = readFlag("STOP", cwd);
  if (stop) throw new Stop(`The factory is stopped: ${stop.why}. Only Rex can restart it.`);
}

export function showLines(lines) {
  return lines.map((line) => `  x ${line}`).join("\n");
}

export function show(problems) {
  return showLines(problems.map(({ code, message, fix }) => {
    const indented = fix ? `\n${fix}`.replaceAll("\n", "\n      ") : "";
    return `[${code}] ${message}${indented}`;
  }));
}
