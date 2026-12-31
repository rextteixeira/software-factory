import { createHash } from "node:crypto";
import { git, Stop } from "./shell.mjs";
import { factoryOnly, listed, parseTicket, TEMPLATE } from "./ticket.mjs";
import { matchesAny } from "./glob.mjs";

const EMPTY = /^0+$/;
const TICKET = /^tickets\/(T-\d{3,})\.md$/;
const PROOF_FILE = /^((evidence|review|bounce|overrule)-[a-z0-9]+\.json|evidence-[a-z0-9]+\.(png|jpe?g|webp|gif|webm|mp4))$/;
const SUBMODULE = "160000";
const ADDS = /^(.+?) because (.*[\p{L}\p{N}].*)$/u;

export function isProofFile(path, id) {
  const folder = `proof/${id}/`;
  return Boolean(id) && path.startsWith(folder) && PROOF_FILE.test(path.slice(folder.length));
}

export function rawDiff(cwd, base, head) {
  const parts = git(["diff", "--raw", "-O/dev/null", "--ignore-submodules=none", "-z", "--no-renames", "--abbrev=64", base, head], { cwd }).split("\0");
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode, mode, oldOid, newOid, status] = parts[i].slice(1).split(" ");
    files.push({ path: parts[i + 1], status, oldMode, mode, oldOid, newOid });
  }
  return files;
}

export function readTexts(cwd, files) {
  const ids = new Set();
  for (const file of files) {
    if (!EMPTY.test(file.oldOid) && file.oldMode !== SUBMODULE) ids.add(file.oldOid);
    if (!EMPTY.test(file.newOid) && file.mode !== SUBMODULE) ids.add(file.newOid);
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
  const text = (oid, mode) => EMPTY.test(oid) ? "" : mode === SUBMODULE ? null : blobs.get(oid);
  for (const file of files) {
    file.before = text(file.oldOid, file.oldMode);
    file.after = text(file.newOid, file.mode);
  }
  return files;
}

function numstat(cwd, base, head) {
  const counts = new Map();
  for (const row of git(["diff", "--text", "--numstat", "-O/dev/null", "--diff-algorithm=myers", "--ignore-submodules=none", "-z", "--no-renames", base, head], { cwd }).split("\0")) {
    const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(row);
    if (match) counts.set(match[3], Number(match[1]) + Number(match[2]));
  }
  return counts;
}

function commitFacts(cwd, range) {
  const commits = new Map();
  function log(...options) {
    const format = "--format=%x00%x00commit %H%x00%(trailers:key=Factory-Builder,valueonly)%x00%(trailers:key=Factory-Adds,valueonly,unfold)%x00";
    const output = git([
      "-c", "diff.renames=true", "-c", "merge.renames=true", "-c", "diff.renameLimit=1000", "-c", "merge.renameLimit=7000",
      "-c", "merge.directoryRenames=conflict", "-c", "merge.renormalize=false", "-c", "diff.algorithm=histogram", "-c", "trailer.separators=:",
      "log", "-O/dev/null", "--ignore-submodules=none", "--no-show-signature", "--no-color", "--name-only", "-z", format, ...options, range,
    ], { cwd });
    for (const record of output.split("\0\0commit ").slice(1)) {
      const match = /^([0-9a-f]+)\0([^\0]*)\0([^\0]*)\0([\s\S]*)$/.exec(record);
      if (!match) throw new Stop("Invalid git log record");
      const [, commit, trailers, reasons, listing] = match;
      const [name = "", session = ""] = trailers.trim().split("\n").at(-1).trim().split(/\s+/);
      const paths = listing.replace(/^\0?\n/, "").replace(/\n$/, "").split("\0").filter(Boolean);
      const adds = reasons.split("\n").filter(Boolean).reverse();
      commits.set(commit, { commit, name, session, paths, adds });
    }
  }
  log("--root", "--no-diff-merges", "--no-renames");
  log("--merges", "--remerge-diff", "--find-renames");
  return [...commits.values()];
}

function sharedMainCommits(cwd, start, end, paths) {
  const range = ["rev-list", "--first-parent", `${start}..${end}`];
  return git(["--literal-pathspecs", ...range, "--", ...new Set(paths)], { cwd }).split("\n").filter(Boolean);
}

function addedFiles(work, ticket, commits) {
  const reasons = commits.flatMap((commit) => commit.adds).map((line) => ADDS.exec(line)).filter(Boolean).map(([, path, reason]) => ({ path, reason: reason.trim() }));
  const forgotten = work.filter(({ path }) => ticket && path !== TEMPLATE && !factoryOnly(path) && !listed(path, ticket.touch));
  return forgotten.map(({ path }) => reasons.find((item) => item.path === path)).filter(Boolean);
}

export function fingerprint(files, id, mainCommits, added) {
  const rows = files
    .filter((file) => !isProofFile(file.path, id))
    .map((file) => `${file.path}\0${file.mode}\0${file.newOid}`)
    .sort();
  return createHash("sha256").update([...rows, ...mainCommits, ...added.map(({ path, reason }) => `${path}\0${reason}`)].join("\n")).digest("hex").slice(0, 16);
}

export function readChange({ cwd = process.cwd(), base, head = "HEAD" }) {
  const headSha = git(["rev-parse", `${head}^{commit}`], { cwd });
  const mergeBase = git(["merge-base", base, headSha], { cwd, allowFail: true });
  if (!mergeBase) throw new Stop(`${head} shares no history with ${base}`);
  const files = rawDiff(cwd, mergeBase, headSha);
  const tickets = files.filter((file) => TICKET.test(file.path) && file.status === "A");
  const ticketFile = tickets.length === 1 ? tickets[0] : null;
  const id = ticketFile ? TICKET.exec(ticketFile.path)[1] : null;
  const counts = numstat(cwd, mergeBase, headSha);
  const work = files.filter((file) => file.path !== ticketFile?.path && !isProofFile(file.path, id));
  readTexts(cwd, ticketFile ? [...work, ticketFile] : work);
  const ticket = ticketFile ? parseTicket(ticketFile.after ?? "") : null;
  for (const file of work) file.changed = counts.get(file.path) ?? 0;
  const range = `${mergeBase}..${headSha}`;
  const [firstCommit = null] = git(["rev-list", "--first-parent", "--reverse", range], { cwd }).split("\n").filter(Boolean);
  const commits = commitFacts(cwd, range);
  const ticketPaths = [...files.map((file) => file.path), ...commits.flatMap((commit) => commit.paths)];
  const mainCommits = ticketPaths.length ? sharedMainCommits(cwd, `${firstCommit}^`, mergeBase, ticketPaths) : [];
  const added = addedFiles(work, ticket, commits);
  return {
    cwd, headSha, mergeBase, work, tickets, ticketFile, id, ticket, commits, firstCommit, added,
    fingerprint: fingerprint(files, id, mainCommits, added),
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
    .filter((item) => item.adds.length > 0 || item.paths.some((path) => !isProofFile(path, change.id)));
}
