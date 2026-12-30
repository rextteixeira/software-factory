import { spawnSync } from "node:child_process";
import { git, Stop } from "./shell.mjs";

const TITLE = /^Undo (T-\d{3,})$/;

export const undoTitle = (id) => `Undo ${id}`;

export const reversalCommand = (commit) => `git merge-tree --write-tree --merge-base=${commit} HEAD ${commit}^`;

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

export function reversal(cwd, base, commit) {
  const args = ["merge-tree", "--write-tree", "--name-only", "-z", `--merge-base=${commit}`, base, `${commit}^`];
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (![0, 1].includes(result.status)) throw new Stop(`Cannot check the reversal: ${result.error?.message ?? result.stderr}`);
  const [tree, ...conflicts] = result.stdout.split("\0\0")[0].split("\0").filter(Boolean);
  return { tree, conflicts, clean: result.status === 0 };
}

export function bothSides(cwd, base, tree, paths) {
  const read = (side, path) => git(["cat-file", "blob", `${side}:${path}`], { cwd, allowFail: true }) ?? "";
  return paths.map((path) => ({ path, before: read(base, path), after: read(tree, path) }));
}

export function restoredPaths({ cwd, mergeBase, headSha, ticket, ticketFile, work }) {
  const id = ticket.risk === "high" && TITLE.exec(ticket.title)?.[1];
  const target = id && mergeHistory(cwd, mergeBase).find((item) => item.id === id);
  if (!target) return new Set();
  const text = git(["cat-file", "blob", ticketFile.newOid], { cwd });
  if (!text.includes(reversalCommand(target.commit))) return new Set();
  const { tree, clean } = reversal(cwd, mergeBase, target.commit);
  if (!clean) return new Set();
  const different = new Set(git(["diff-tree", "-r", "-z", "--name-only", "--no-renames", tree, headSha], { cwd }).split("\0"));
  return new Set(work.map((file) => file.path).filter((path) => !different.has(path)));
}
