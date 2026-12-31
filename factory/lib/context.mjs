import { spawnSync } from "node:child_process";
import { git, Stop } from "./shell.mjs";
import { readConfig, readRules } from "./config.mjs";
import { readChange } from "./change.mjs";
import { readProof } from "./proof.mjs";
import { leakRules } from "./rules.mjs";
import { proofProblems, sizeWarning, staticProblems } from "./gate.mjs";
import { laneOf } from "./lane.mjs";
import { historyOf, readFlag, readLedger } from "./ledger.mjs";
import { overlap } from "./glob.mjs";
import { listed } from "./ticket.mjs";

export const branchOf = (id) => `factory/${id}`;

export function needId(value) {
  if (!/^T-\d{3,}$/.test(value ?? "")) throw new Stop("Give a ticket id such as T-001.");
  return value;
}

export const mainRef = () => "origin/main";

export function refresh(cwd) {
  const refs = ["main", "factory/*"].map((name) => `+refs/heads/${name}:refs/remotes/origin/${name}`);
  git(["fetch", "-q", "--prune", "--no-tags", "--refmap=", "origin", ...refs], { cwd });
  const names = git(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/main", "refs/remotes/origin/factory/", "refs/replace/"], { cwd }).split("\n");
  const hidden = names.filter((name) => name && !name.startsWith("origin/")).join("\n");
  if (hidden) throw new Stop(`Something local hides what is on GitHub. Look for a branch, tag or file in .git with the same name, or a replaced commit, and rename or remove it:\n${hidden}`);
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
  const lane = laneOf(change, config);
  const missing = change.work.length ? proofProblems(change, proof, lane) : [];
  return { config, book, change, proof, code, missing, lane, warning: sizeWarning(change, config) };
}

export function openTicket(cwd, id) {
  const ref = `origin/${branchOf(needId(id))}`;
  if (mergedIds(cwd).includes(id)) throw new Stop(`${id} is already merged.`);
  if (!git(["rev-parse", "-q", "--verify", ref], { cwd, allowFail: true })) {
    throw new Stop(`${id} has no open branch. Run: node factory/cli.mjs status`);
  }
  return open({ cwd, head: ref });
}

export function claimOf(id, { change }, events) {
  const { began, reopened } = historyOf(events, id);
  const withoutTake = change.work.length ? Date.parse(reopened) || 0 : Infinity;
  return { id, touch: change.ticket?.touch ?? [], added: change.added.map((item) => item.path), began: began ? Date.parse(began) : withoutTake };
}

const addedClash = (one, other) => one.added.some((path) => other.added.includes(path) || listed(path, other.touch));

export function shareFiles(one, other) {
  return overlap(one.touch, other.touch) || addedClash(one, other) || addedClash(other, one);
}

export function blockerOf(claim, claims) {
  const order = (a, b) => a.began - b.began || Number(a.id.slice(2)) - Number(b.id.slice(2));
  return claims.filter((other) => order(other, claim) < 0 && shareFiles(other, claim)).sort(order)[0];
}

export function openIds(cwd) {
  const merged = new Set(mergedIds(cwd));
  const events = readLedger(cwd);
  return git(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/factory/"], { cwd })
    .split("\n")
    .map((name) => /^origin\/factory\/(T-\d+)$/.exec(name)?.[1])
    .filter((id) => id && !merged.has(id) && historyOf(events, id).parked?.type !== "close")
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
