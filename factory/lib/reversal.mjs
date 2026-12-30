import { spawnSync } from "node:child_process";
import { readRules } from "./config.mjs";
import { returningLeaks } from "./rules.mjs";
import { git, Stop } from "./shell.mjs";
import { TICKET_HEADER } from "./ticket.mjs";

const TITLE = /^Undo (T-\d{3,})$/;

export const reversalCommand = (commit) => `git merge-tree --write-tree --merge-base=${commit} HEAD ${commit}^`;

export function reversal(cwd, base, commit) {
  const args = ["merge-tree", "--write-tree", "--name-only", "-z", `--merge-base=${commit}`, base, `${commit}^`];
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (![0, 1].includes(result.status)) throw new Stop(`Cannot check the reversal: ${result.error?.message ?? result.stderr}`);
  const [tree, ...conflicts] = result.stdout.split("\0\0")[0].split("\0").filter(Boolean);
  return { tree, conflicts, clean: result.status === 0 };
}

export function undoBody(cwd, base, id, commit) {
  const { tree } = reversal(cwd, base, commit);
  const listing = git(["diff-tree", "-r", "-z", "--name-only", "--no-renames", base, tree, "--", ".", ":(exclude)tickets/", ":(exclude)proof/"], { cwd });
  const files = listing.split("\0").filter(Boolean).map((path) => `'${path.replaceAll("'", "'\\''")}'`).join(" ");
  return `## Outcome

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

`;
}

export function restoredLeaks(cwd, base, tree, paths, book) {
  const read = (side, path) => git(["cat-file", "blob", `${side}:${path}`], { cwd, allowFail: true }) ?? "";
  const files = paths.map((path) => ({ path, before: read(base, path), after: read(tree, path) }));
  return [readRules(cwd, tree), book].map((rules) => returningLeaks(files, rules)).find((found) => found.length) ?? [];
}

export function restoredWork({ cwd, mergeBase, headSha, firstCommit, ticket, ticketFile, work }, book) {
  const id = ticket.kind === "chore" && ticket.risk === "high" && TITLE.exec(ticket.title)?.[1];
  const landed = ["log", "--no-show-signature", "--first-parent", "--min-parents=1", "--diff-filter=A", "--format=%H", mergeBase, "--", `tickets/${id}.md`];
  const commit = id && git(landed, { cwd }).split("\n")[0];
  if (!commit) return { restored: [], leaks: [] };
  const body = git(["cat-file", "blob", ticketFile.newOid], { cwd }).replace(TICKET_HEADER, "");
  const steps = `\n\n${undoBody(cwd, `${firstCommit}^`, id, commit)}`;
  const onlySteps = body.startsWith(steps) && body.slice(steps.length).split("\n").every((line) => line.startsWith("> "));
  const { tree, clean } = reversal(cwd, mergeBase, commit);
  if (!onlySteps || !clean) return { restored: [], leaks: [] };
  const different = new Set(git(["diff-tree", "-r", "-z", "--name-only", "--no-renames", tree, headSha], { cwd }).split("\0"));
  const restored = work.map((file) => file.path).filter((path) => !different.has(path));
  return { restored, leaks: restoredLeaks(cwd, mergeBase, tree, restored, book) };
}
