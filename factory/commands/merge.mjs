import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { git, Stop } from "../lib/shell.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { readLedger, record } from "../lib/ledger.mjs";
import { mainRef, mergedIds, openTicket, refresh, refuseIfStopped } from "../lib/context.mjs";
import { gh, repoSlug } from "../lib/github.mjs";
import { describe } from "./lead.mjs";

function requireRulesFromMain(cwd) {
  const root = resolve(process.argv[1], "../..");
  const here = readdirSync(join(root, "factory"), { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => `${entry.isFile() ? git(["hash-object", "--no-filters", join(entry.parentPath, entry.name)], { cwd }) : "link"} ${relative(root, join(entry.parentPath, entry.name))}`);
  const onMain = git(["ls-tree", "-r", "-z", "--full-tree", "--format=%(objectname) %(path)", mainRef(cwd), "factory/"], { cwd }).split("\0").filter(Boolean);
  const changed = [...new Set(here).symmetricDifference(new Set(onMain))].map((file) => file.slice(file.indexOf(" ") + 1));
  if (changed.length) throw new Stop(`Nothing was merged. This folder's copy of the factory differs from main:\n${[...new Set(changed)].sort().join("\n")}\nUpdate the main folder with git pull --ff-only, remove edits and extra files there, then run merge in that folder.`);
}

function errorFrom(action) {
  try {
    action();
  } catch (error) {
    return error.message;
  }
}

function saveRestorePoints(cwd, points) {
  const failure = errorFrom(() => git(["push", "-q", "--atomic", "--no-follow-tags", "--no-signed", "origin", ...points.map(({ tag, commit }) => `${commit}:refs/tags/${tag}`)], { cwd }));
  if (failure) throw new Stop(`The restore points could not be saved. ${failure}\nNo merge was asked for.`);
  const live = git(["ls-remote", "origin", ...points.map(({ tag }) => `refs/tags/${tag}`)], { cwd, allowFail: true })?.split("\n") ?? [];
  const wrong = points.find(({ tag, commit }) => !live.includes(`${commit}\trefs/tags/${tag}`));
  if (wrong) throw new Stop(`GitHub shows a different commit for ${wrong.tag}, or could not show it. No merge was asked for.`);
}

export function merge({ cwd, args: [id] }) {
  refuseIfStopped(cwd);
  const slug = repoSlug(cwd);
  if (!slug) throw new Stop("The merge command requires a GitHub project.");
  refresh(cwd);
  if (mergedIds(cwd).includes(id)) throw new Stop(`${id} is already merged.`);
  requireRulesFromMain(cwd);
  const view = openTicket(cwd, id);
  const row = describe(cwd, id, view, readLedger(cwd));
  if (!row.mergePull) throw new Stop(`${id} can't be merged: ${row.state}, next: ${row.next}. ${row.detail}`);
  const { headSha: head, mergeBase: main } = view.change;
  const restore = [
    { tag: `restore/${id}/main-${main.slice(0, 8)}`, commit: main, keeps: "main just before this merge" },
    { tag: `restore/${id}/branch-${head.slice(0, 8)}`, commit: head, keeps: "the ticket branch with every commit" },
  ];
  saveRestorePoints(cwd, restore);
  const saved = `Restore points on GitHub:\n${restore.map(({ tag, keeps }) => `  ${tag} keeps ${keeps}`).join("\n")}`;
  const failure = errorFrom(() => gh(["pr", "merge", String(row.mergePull), "-R", slug, "--squash", "--match-head-commit", head]));
  const answer = failure ? `GitHub answered with an error: ${failure}\n` : "";
  const unread = errorFrom(() => refresh(cwd));
  if (unread) throw new Stop(`${answer}GitHub was asked to merge ${id}, but main can't be read, so the result is unknown. ${unread}\nRun: node factory/cli.mjs status\n${saved}`);
  if (!mergedIds(cwd).includes(id)) throw new Stop(`${id} was not merged. Main does not contain it.\n${answer}${saved}`);
  const commit = git(["rev-parse", mainRef(cwd)], { cwd });
  const exact = git(["rev-parse", `${commit}^@`, `${commit}^{tree}`], { cwd }) === git(["rev-parse", main, `${head}^{tree}`], { cwd });
  record({ type: "merge", ticket: id, by: whoAmI().name, commit, exact, restore }, cwd);
  if (!exact) throw new Stop(`${answer}${id} was merged, but something else landed on main at the same moment. Main is not exactly the code that was proven, so check it before the next merge.\n${saved}`);
  return `${answer}${id} was merged into main as ${commit.slice(0, 8)}.\n${saved}\nNext: run git pull --ff-only in the main folder, then node factory/cli.mjs status`;
}
