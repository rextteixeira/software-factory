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
  const parts = git(["diff", "--raw", "-O/dev/null", "-z", "--no-renames", "--abbrev=64", base, head], { cwd }).split("\0");
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, mode, oldOid, newOid, status] = parts[i].slice(1).split(" ");
    files.push({ path: parts[i + 1], status, oldMode, mode, oldOid, newOid });
  }
  return files;
}

function readBlobs(cwd, work, ticketFile) {
  const ids = new Set();
  function include(oid, mode) {
    if (!EMPTY.test(oid) && mode !== SUBMODULE) ids.add(oid);
  }
  if (ticketFile) include(ticketFile.newOid, ticketFile.mode);
  for (const file of work) {
    include(file.oldOid, file.oldMode);
    include(file.newOid, file.mode);
  }
  const data = git(["cat-file", "--batch"], { cwd, binary: true, input: [...ids].map(id => id + "\n").join("") });
  const blobs = new Map();
  let offset = 0;
  for (const id of ids) {
    const end = data.indexOf(10, offset);
    const [oid, type, size] = data.toString("ascii", offset, end).split(" ");
    if (end < 0 || oid !== id || type !== "blob" || !/^\d+$/.test(size)) throw new Stop(`Invalid or missing blob ${id}`);
    offset = end + 1 + Number(size);
    if (data[offset] !== 10) throw new Stop(`Incomplete blob ${id}`);
    const bytes = data.subarray(end + 1, offset);
    offset++;
    blobs.set(id, bytes.includes(0) ? null : bytes.toString("utf8"));
  }
  return (oid, mode) => EMPTY.test(oid) ? "" : mode === SUBMODULE ? null : blobs.get(oid);
}

function numstat(cwd, base, head) {
  const counts = new Map();
  for (const row of git(["diff", "--text", "--numstat", "-O/dev/null", "-z", "--no-renames", base, head], { cwd }).split("\0")) {
    const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(row);
    if (match) counts.set(match[3], Number(match[1]) + Number(match[2]));
  }
  return counts;
}

function commitFacts(cwd, range) {
  function log(...options) {
    const format = "--format=%x00%H%x00%(trailers:key=Factory-Builder,valueonly)";
    const fields = git([
      "-c", "diff.renames=true", "-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict",
      "log", "-O/dev/null", "--no-show-signature", "--no-color", "--name-only", "-z", format, ...options, range,
    ], { cwd }).split("\0");
    const records = new Map();
    for (let i = 0; i < fields.length - 1;) {
      if (fields[i++] !== "") throw new Stop("Invalid git log record");
      const commit = fields[i++];
      const trailers = fields[i++];
      const [name = "", session = ""] = trailers.trim().split("\n").at(-1).trim().split(/\s+/);
      const paths = [];
      if (fields[i]) paths.push(fields[i++].replace(/^\n/, ""));
      while (fields[i]) paths.push(fields[i++]);
      records.set(commit, { commit, name, session, paths });
    }
    return records;
  }
  const commits = log("--root", "--no-diff-merges", "--no-renames");
  for (const [commit, facts] of log("--merges", "--remerge-diff", "--find-renames")) commits.set(commit, facts);
  return [...commits.values()];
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
  const work = files.filter((file) => file.path !== ticketFile?.path && !isProofFile(file.path, id));
  const readBlob = readBlobs(cwd, work, ticketFile);
  const ticket = ticketFile ? parseTicket(readBlob(ticketFile.newOid, ticketFile.mode) ?? "") : null;
  const counts = numstat(cwd, mergeBase, headSha);
  for (const file of work) {
    file.before = readBlob(file.oldOid, file.oldMode);
    file.after = readBlob(file.newOid, file.mode);
    file.changed = counts.get(file.path) ?? 0;
  }
  const range = `${mergeBase}..${headSha}`;
  const [firstCommit = null] = git(["rev-list", "--first-parent", "--reverse", range], { cwd }).split("\n").filter(Boolean);
  const commits = commitFacts(cwd, range);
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
