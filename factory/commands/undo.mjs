import { git, Stop } from "../lib/shell.mjs";
import { readConfig, readRules } from "../lib/config.mjs";
import { mainRef, mergedIds, needId, openIds, refresh, refuseIfStopped, show } from "../lib/context.mjs";
import { matchesAny } from "../lib/glob.mjs";
import { mergeHistory, reversal, reversalCommand, undoTitle } from "../lib/reversal.mjs";
import { returningLeaks } from "../lib/rules.mjs";
import { parseTicket, protectedFile } from "../lib/ticket.mjs";
import { createTicket, rexSaid } from "./lead.mjs";

function refuseConflicts(cwd, base, commit, history, conflicts) {
  const details = conflicts.map((path) => {
    const commits = git(["--literal-pathspecs", "rev-list", "--first-parent", `${commit}..${base}`, "--", path], { cwd }).split("\n");
    const later = history.filter((item) => commits.includes(item.commit)).map((item) => item.id);
    return `${path} changed by ${later.join(", ") || commits.join(", ")}`;
  });
  throw new Stop(`Undo conflicts with later changes:\n${details.join("\n")}`);
}

function textIn(cwd, tree, path) {
  const data = git(["cat-file", "blob", `${tree}:${path}`], { cwd, binary: true, allowFail: true });
  return !data || data.includes(0) ? "" : data.toString("utf8");
}

function requireNoLeaks(cwd, base, tree, id, paths) {
  const files = paths.map((path) => ({ path, before: textIn(cwd, base, path), after: textIn(cwd, tree, path), restored: true }));
  const problems = returningLeaks(files, readRules(cwd, base));
  if (problems.length) throw new Stop(`Undoing ${id} would bring back something the factory never allows:\n${show(problems)}`);
}

export function undo({ cwd, args: [id], flags }) {
  needId(id);
  const words = rexSaid(flags);
  refuseIfStopped(cwd);
  refresh(cwd);
  const base = git(["rev-parse", mainRef(cwd)], { cwd });
  const history = mergeHistory(cwd, base);
  const target = history.find((item) => item.id === id);
  if (!target || !mergedIds(cwd, base).includes(id)) throw new Stop(`${id} is not merged.`);
  const { commit } = target;
  for (const other of openIds(cwd)) {
    const source = git(["show", `origin/factory/${other}:tickets/${other}.md`], { cwd, allowFail: true });
    if (source && parseTicket(source)?.title === undoTitle(id)) throw new Stop(`${other} is already undoing ${id}.`);
  }
  const { tree, clean, conflicts } = reversal(cwd, base, commit);
  if (!clean) refuseConflicts(cwd, base, commit, history, conflicts);
  const config = readConfig(cwd, base);
  const scope = ["--", ".", ":(exclude)tickets/", ":(exclude)proof/"];
  const paths = git(["diff", "--name-only", "--no-renames", "-z", commit + "^", commit, ...scope], { cwd }).split("\0").filter(Boolean);
  const stats = git(["diff", "--text", "--numstat", "--no-renames", "-z", base, tree, ...scope], { cwd }).split("\0").filter(Boolean);
  if (!stats.length) throw new Stop(`${id} has no remaining changes to undo.`);
  const changed = [];
  let lines = 0;
  for (const row of stats) {
    const [, added = 0, removed = 0, path] = /^(?:(\d+)\t(\d+)|-\t-)\t([\s\S]+)$/.exec(row);
    if (!paths.includes(path)) throw new Stop(`Later changes moved work to ${path}. Check it before undoing ${id}.`);
    changed.push(path);
    if (!matchesAny(path, config.uncounted)) lines += Number(added) + Number(removed);
  }
  for (const path of paths) {
    if (/[,{}*?\r\n]/.test(path) || path.trim() !== path) throw new Stop(`Cannot list this path exactly in a ticket: ${path}`);
  }
  requireNoLeaks(cwd, base, tree, id, changed);
  const files = changed.map((path) => `'${path.replaceAll("'", "'\\''")}'`).join(" ");
  return createTicket(cwd, base, `---
title: ${undoTitle(id)}
kind: chore
risk: high
gates: ${paths.some((path) => protectedFile(path, config) || path === "package.json") ? "yes" : "no"}
changes_tests: ${paths.some((path) => matchesAny(path, config.tests)) ? "yes" : "no"}
touch: ${paths.join(", ")}
lines: ${Math.max(lines, config.limits.lines)}
---

## Outcome

Reverse ${id} (${commit}) while keeping later work.

## Done when

1. The files match the inverse of ${commit} applied to main, with later unrelated edits intact.
2. The original ticket, proof and restore points remain unchanged.

## Builder

After take, run in the clean worktree and stop on any error.

\`\`\`sh
tree=$(${reversalCommand(commit)}) &&
git --literal-pathspecs restore --source="$tree" --staged --worktree -- ${files} &&
git commit -m "Undo ${id}"
\`\`\`

## Rex said

${words.split("\n").map((line) => "> " + line).join("\n")}
`);
}
