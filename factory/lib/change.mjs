import { createHash } from "node:crypto";
import { git, Stop } from "./shell.mjs";
import { parseTicket } from "./ticket.mjs";
import { matchesAny } from "./glob.mjs";

const EMPTY = /^0+$/;
const TICKET = /^tickets\/(T-\d{3,})\.md$/;
const PROOF_FILE = /^((evidence|review|bounce|overrule)-[a-z0-9]+\.json|evidence-[a-z0-9]+\.(png|jpe?g|webp|gif|webm|mp4))$/;
const SUBMODULE = "160000";

export function isProofFile(path, id) {
  const folder = `proof/${id}/`;
  return Boolean(id) && path.startsWith(folder) && PROOF_FILE.test(path.slice(folder.length));
}

function rawDiff(cwd, base, head) {
  const parts = git(["diff", "--raw", "-z", "--no-renames", "--abbrev=64", base, head], { cwd }).split("\0");
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, mode, oldOid, newOid, status] = parts[i].slice(1).split(" ");
    files.push({ path: parts[i + 1], status, oldMode, mode, oldOid, newOid });
  }
  return files;
}

function readBlob(cwd, oid, mode) {
  if (EMPTY.test(oid)) return "";
  if (mode === SUBMODULE) return null;
  const data = git(["cat-file", "blob", oid], { cwd, binary: true });
  return data.includes(0) ? null : data.toString("utf8");
}

function numstat(cwd, base, head) {
  const counts = new Map();
  for (const row of git(["diff", "--text", "--numstat", "-z", "--no-renames", base, head], { cwd }).split("\0")) {
    const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(row);
    if (match) counts.set(match[3], Number(match[1]) + Number(match[2]));
  }
  return counts;
}

function commitFacts(cwd, commit) {
  const [parents, trailers] = git(
    ["show", "-s", "--format=%P%x00%(trailers:key=Factory-Builder,valueonly)", commit],
    { cwd },
  ).split("\0");
  const merge = parents.split(" ").length > 1;
  const listing = merge
    ? ["show", "--remerge-diff", "--name-only", "-z", "--format=", commit]
    : ["diff-tree", "--root", "-r", "-z", "--no-commit-id", "--name-only", commit];
  const [name = "", session = ""] = trailers.trim().split("\n").at(-1).trim().split(/\s+/);
  return { commit, name, session, paths: git(listing, { cwd }).split("\0").filter(Boolean) };
}

function sharedMainCommits(cwd, start, end, paths) {
  const range = ["rev-list", "--first-parent", `${start}..${end}`];
  return git(["--literal-pathspecs", ...range, "--", ...new Set(paths)], { cwd }).split("\n").filter(Boolean);
}

export function fingerprint(files, id, mainCommits) {
  const rows = files
    .filter((file) => !isProofFile(file.path, id))
    .map((file) => `${file.path}\0${file.mode}\0${file.newOid}`)
    .sort();
  return createHash("sha256").update([...rows, ...mainCommits].join("\n")).digest("hex").slice(0, 16);
}

export function readChange({ cwd = process.cwd(), base, head = "HEAD" }) {
  const headSha = git(["rev-parse", `${head}^{commit}`], { cwd });
  const mergeBase = git(["merge-base", base, headSha], { cwd, allowFail: true });
  if (!mergeBase) throw new Stop(`${head} shares no history with ${base}`);
  const files = rawDiff(cwd, mergeBase, headSha);
  const tickets = files.filter((file) => TICKET.test(file.path) && file.status === "A");
  const ticketFile = tickets.length === 1 ? tickets[0] : null;
  const id = ticketFile ? TICKET.exec(ticketFile.path)[1] : null;
  const ticket = ticketFile ? parseTicket(readBlob(cwd, ticketFile.newOid, ticketFile.mode) ?? "") : null;
  const counts = numstat(cwd, mergeBase, headSha);
  const work = files.filter((file) => file.path !== ticketFile?.path && !isProofFile(file.path, id));
  for (const file of work) {
    file.before = readBlob(cwd, file.oldOid, file.oldMode);
    file.after = readBlob(cwd, file.newOid, file.mode);
    file.changed = counts.get(file.path) ?? 0;
  }
  const newCommits = (...order) => git(["rev-list", ...order, `${mergeBase}..${headSha}`], { cwd }).split("\n").filter(Boolean);
  const [firstCommit = null] = newCommits("--first-parent", "--reverse");
  const commits = newCommits().map((commit) => commitFacts(cwd, commit));
  const ticketPaths = [...files.map((file) => file.path), ...commits.flatMap((commit) => commit.paths)];
  const mainCommits = ticketPaths.length ? sharedMainCommits(cwd, `${firstCommit}^`, mergeBase, ticketPaths) : [];
  return {
    cwd, headSha, mergeBase, work, tickets, ticketFile, id, ticket, commits, firstCommit,
    fingerprint: fingerprint(files, id, mainCommits),
  };
}

export function changedTests(change, config) {
  return change.work.filter((file) => file.status !== "D" && matchesAny(file.path, config.tests));
}

export function leadOf(change) {
  const text = git(
    ["show", "-s", "--format=%(trailers:key=Factory-Lead,valueonly)", change.firstCommit],
    { cwd: change.cwd },
  ).trim();
  const [name = "", session = ""] = text.split(/\s+/);
  return { name, session };
}

export function buildersOf(change) {
  return change.commits
    .filter((item) => item.commit !== change.firstCommit)
    .filter((item) => item.paths.some((path) => !isProofFile(path, change.id)));
}
