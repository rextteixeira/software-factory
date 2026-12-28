import { git } from "../lib/shell.mjs";
import { readChange } from "../lib/change.mjs";
import { mergedIds, openIds, refresh } from "../lib/context.mjs";
import { historyOf, readLedger } from "../lib/ledger.mjs";

function ticketChange(cwd, head) {
  const start = git([
    "log", "-1", "--first-parent", "--diff-filter=A", "--format=%H%x00%(trailers:key=Factory-Lead,valueonly)",
    head, "--", "tickets/T-*.md",
  ], { cwd });
  const [commit, lead] = start.split("\0");
  if (!lead?.trim()) return null;
  return readChange({ cwd, base: `${commit}^`, head });
}

function reasonsToKeep(cwd, change, events) {
  const status = git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"], { cwd });
  const count = status.split("\0").filter(Boolean).length;
  const reasons = [];
  if (count) reasons.push(`${count} file${count === 1 ? "" : "s"} uncommitted or untracked`);
  const submitted = events.some((event) =>
    event.type === "submit" && event.ticket === change.id && event.fingerprint === change.fingerprint);
  if (!submitted) reasons.push("committed work was never submitted");
  return reasons.join(", ");
}

export function worktrees({ cwd }) {
  refresh(cwd);
  const merged = new Set(mergedIds(cwd));
  const open = new Set(openIds(cwd));
  const events = readLedger(cwd);
  const ready = [];
  const keep = [];
  const trees = git(["worktree", "list", "--porcelain", "-z"], { cwd }).split("\0\0");
  for (const tree of trees.slice(1)) {
    const [location, revision, state] = tree.split("\0");
    if (state !== "detached" || tree.includes("\0prunable ")) continue;
    const path = location.slice("worktree ".length);
    const change = ticketChange(cwd, revision.slice("HEAD ".length));
    const id = change?.id;
    if (!id || open.has(id) || historyOf(events, id).parked) continue;
    const entry = `${id} ${merged.has(id) ? "merged" : "closed"}  ${path}`;
    const reason = reasonsToKeep(path, change, events);
    if (reason) keep.push(`${entry}  (${reason})`);
    else ready.push(`${entry}\n  git worktree remove '${path.replaceAll("'", "'\\''")}'`);
  }
  const sections = [];
  if (ready.length) sections.push("You can remove these once Rex says yes:", ...ready);
  if (keep.length) sections.push("Keep these worktrees:", ...keep);
  return sections.join("\n") || "No finished agent worktrees.";
}
