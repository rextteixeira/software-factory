import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../lib/shell.mjs";
import { leadOf, readChange } from "../lib/change.mjs";
import { mainRef, mergedIds, openIds, refresh } from "../lib/context.mjs";
import { historyOf, readLedger } from "../lib/ledger.mjs";

function sameFile(cwd, main, path) {
  const files = [cwd, main].map((folder) => join(folder, path));
  return files.every((file) => lstatSync(file, { throwIfNoEntry: false })?.isFile())
    && readFileSync(files[0]).equals(readFileSync(files[1]));
}

function reasonsToKeep(cwd, main, change, events) {
  const status = git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"], { cwd });
  const count = status.split("\0").filter(Boolean).length;
  const reasons = [];
  if (count) reasons.push(`${count} file${count === 1 ? "" : "s"} uncommitted or untracked`);
  const ignored = git(["--no-optional-locks", "status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=normal"], { cwd });
  for (const entry of ignored.split("\0")) {
    if (!entry.startsWith("!! ") || entry.endsWith("/")) continue;
    const path = entry.slice(3);
    if (!sameFile(cwd, main, path)) reasons.push(`ignored file differs from main: ${path}`);
  }
  const submitted = events.some((event) =>
    event.type === "submit" && event.ticket === change.id && event.fingerprint === change.fingerprint);
  if (change.work.length && !submitted) reasons.push("committed work was never submitted");
  return reasons.join(", ");
}

export function worktrees({ cwd, flags }) {
  refresh(cwd);
  const base = mainRef(cwd);
  const merged = new Set(mergedIds(cwd, base));
  const open = new Set(openIds(cwd));
  const events = readLedger(cwd);
  const ready = [];
  const keep = [];
  const trees = git(["worktree", "list", "--porcelain", "-z"], { cwd }).split("\0\0");
  const main = trees[0].split("\0")[0].slice("worktree ".length);
  for (const tree of trees.slice(1)) {
    const [location, revision, state] = tree.split("\0");
    if (state !== "detached" || tree.includes("\0prunable ")) continue;
    const path = location.slice("worktree ".length);
    const head = revision.slice("HEAD ".length);
    if (!git(["merge-base", base, head], { cwd, allowFail: true })) continue;
    const change = readChange({ cwd, base, head });
    const { id } = change;
    if (!id || !leadOf(change).name) continue;
    const active = historyOf(events, id).parked?.type === "park" ? "parked" : open.has(id) ? "open" : null;
    const entry = `${id} ${active ?? (merged.has(id) ? "merged" : "closed")}  ${path}`;
    if (active) {
      keep.push(entry);
      continue;
    }
    try {
      const reason = reasonsToKeep(path, main, change, events);
      if (reason) keep.push(`${entry}  (${reason})`);
      else if (flags.remove) {
        git(["worktree", "remove", path], { cwd });
        ready.push(`Removed ${entry}`);
      } else ready.push(`${entry}\n  git worktree remove '${path.replaceAll("'", "'\\''")}'`);
    } catch (error) {
      keep.push(`Could not remove ${entry}: ${error.message}`);
    }
  }
  const sections = [];
  if (ready.length) sections.push(...(flags.remove ? [] : ["Ready to remove:"]), ...ready);
  if (keep.length) sections.push("Keep these worktrees:", ...keep);
  return sections.join("\n") || "No finished agent worktrees.";
}
