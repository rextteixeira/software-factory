import { git, Stop } from "../lib/shell.mjs";
import { readConfig, readRules } from "../lib/config.mjs";
import { mainRef, mergedIds, needId, openIds, refresh, refuseIfStopped, show } from "../lib/context.mjs";
import { rawDiff, readTexts } from "../lib/change.mjs";
import { matchesAny } from "../lib/glob.mjs";
import { changesFactoryPart } from "../lib/guide.mjs";
import { restoredLeaks, reversal, undoBody } from "../lib/reversal.mjs";
import { parseTicket, protectedFile } from "../lib/ticket.mjs";
import { createTicket, rexSaid } from "./lead.mjs";

export function mergeHistory(cwd, base) {
  const log = git(["log", "--first-parent", "--diff-filter=A", "--name-only", "--format=%x00%H %ct %s", base, "--", "tickets/"], { cwd });
  return log.split("\0").slice(1).flatMap((entry) => {
    const [subject, ...files] = entry.split("\n");
    const [commit, seconds] = subject.split(" ");
    const pull = /(?:Merge pull request #|\(#)(\d+)/.exec(subject)?.[1];
    return files.flatMap((path) => {
      const id = /^tickets\/(T-\d+)\.md$/.exec(path)?.[1];
      return id ? [{ id, commit, at: Number(seconds) * 1000, pull }] : [];
    });
  });
}

function refuseConflicts(cwd, base, commit, history, files) {
  const details = files.map((path) => {
    const commits = git(["--literal-pathspecs", "rev-list", "--first-parent", `${commit}..${base}`, "--", path], { cwd }).split("\n");
    const later = history.filter((item) => commits.includes(item.commit)).map((item) => item.id);
    return `${path} changed by ${later.join(", ") || commits.join(", ")}`;
  });
  throw new Stop(`Undo conflicts with later changes:\n${details.join("\n")}`);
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
    if (source && parseTicket(source)?.title === `Undo ${id}`) throw new Stop(`${other} is already undoing ${id}.`);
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
  const leaks = restoredLeaks(cwd, base, tree, changed, readRules(cwd, base));
  if (leaks.length) throw new Stop(`Undoing ${id} would bring back something the factory never allows:\n${show(leaks)}`);
  const factoryPart = readTexts(cwd, rawDiff(cwd, base, tree).filter(({ path }) => changed.includes(path))).some(changesFactoryPart);
  return createTicket(cwd, base, `---
title: Undo ${id}
kind: chore
risk: high
gates: ${factoryPart || paths.some((path) => protectedFile(path, config) || path === "package.json") ? "yes" : "no"}
changes_tests: ${paths.some((path) => matchesAny(path, config.tests)) ? "yes" : "no"}
touch: ${paths.join(", ")}
lines: ${Math.min(Math.max(lines, config.limits.lines), config.limits.lines * 2)}
---

${undoBody(cwd, base, id, commit)}${words.split("\n").map((line) => "> " + line).join("\n")}
`);
}
