import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { git, Stop } from "./shell.mjs";
import { countMatches } from "./rules.mjs";

const PICTURE = /\.(png|jpe?g|webp|gif|webm|mp4)$/i;
const SIGNATURES = {
  ".png": (data) => data.subarray(0, 4).toString("hex") === "89504e47",
  ".jpg": (data) => data.subarray(0, 3).toString("hex") === "ffd8ff",
  ".jpeg": (data) => data.subarray(0, 3).toString("hex") === "ffd8ff",
  ".gif": (data) => data.subarray(0, 4).toString("latin1") === "GIF8",
  ".webp": (data) => data.subarray(8, 12).toString("latin1") === "WEBP",
  ".webm": (data) => data.subarray(0, 4).toString("hex") === "1a45dfa3",
  ".mp4": (data) => data.subarray(4, 8).toString("latin1") === "ftyp",
};

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const text = (value) => typeof value === "string" && value.trim() !== "";
const texts = (value) => Array.isArray(value) && value.length > 0 && value.every(text);

export function looksLikePicture(name, data) {
  return SIGNATURES[extname(name).toLowerCase()]?.(data) ?? false;
}

function evidenceProblem(record, readFile) {
  if (!Array.isArray(record.covers) || !record.covers.every(Number.isInteger) || record.covers.length === 0) return "covers no result";
  if (record.kind === "command") {
    if (!text(record.command)) return "has no command";
    if (record.exit !== 0) return "records a command that failed";
    if (!texts(record.expect)) return "says nothing about what the command should print";
    if (record.expect.some((item) => record.command.includes(item))) return "expects text that is already in the command";
    return record.expect.every((item) => String(record.output).includes(item)) ? null : "does not contain the text it expects";
  }
  if (record.kind === "picture") {
    if (!text(record.note)) return "does not say what the picture shows";
    if (!text(record.file) || record.file.includes("/") || !PICTURE.test(record.file)) return "names no picture";
    const data = readFile(record.file);
    if (!data) return `is missing ${record.file}`;
    if (!looksLikePicture(record.file, data)) return `has a file that is not a picture: ${record.file}`;
    return sha256(data) === record.sha256 ? null : `has a picture that changed after it was recorded: ${record.file}`;
  }
  return "has an unknown kind";
}

export function reviewProblem(record) {
  if (!text(record.summary) || record.summary.trim().length < 20) return "needs a summary of what was checked";
  if (!texts(record.tried)) return "lists no attempts to break the change";
  return null;
}

function entryProblem(type, entry, readFile) {
  if (type === "evidence") return evidenceProblem(entry, readFile);
  if (type === "review") return reviewProblem(entry);
  if (type === "overrule" && !texts(entry.clears)) return "does not name the rejections it clears";
  return text(entry.why) ? null : "gives no reason";
}

export function readProof({ cwd = process.cwd(), ref, id, maxMegabytes = 5, leakRules = [] }) {
  const proof = { evidence: [], reviews: [], bounces: [], overrules: [], broken: [], bytes: 0 };
  if (!id) return proof;
  const folder = `proof/${id}/`;
  const listing = git(["ls-tree", "-r", "-l", "-z", ref, folder], { cwd }).split("\0").filter(Boolean);
  const entries = new Map();
  let bytes = 0;
  for (const row of listing) {
    const [meta, path] = row.split("\t");
    const [, , oid, size] = meta.split(/\s+/);
    entries.set(path.slice(folder.length), oid);
    bytes += Number(size);
  }
  proof.bytes = bytes;
  if (bytes > maxMegabytes * 1024 * 1024) {
    proof.broken.push(`Proof takes ${(bytes / 1024 / 1024).toFixed(1)} MB, the limit is ${maxMegabytes} MB.`);
  }
  const readFile = (name) => entries.has(name) ? git(["cat-file", "blob", entries.get(name)], { cwd, binary: true }) : null;
  const leaks = (value) => leakRules.some((rule) => countMatches(rule, value) > 0);
  const kinds = { evidence: proof.evidence, review: proof.reviews, bounce: proof.bounces, overrule: proof.overrules };
  for (const name of [...entries.keys()].filter((item) => item.endsWith(".json"))) {
    const type = /^(evidence|review|bounce|overrule)-/.exec(name)?.[1];
    if (!type) {
      proof.broken.push(`${name} is not a proof file.`);
      continue;
    }
    const source = readFile(name).toString("utf8");
    if (leaks(source)) proof.broken.push(`${name} contains a secret or a home folder path.`);
    let entry;
    try {
      entry = JSON.parse(source);
    } catch (error) {
      proof.broken.push(`${name} can't be read: ${error.message}`);
      continue;
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      proof.broken.push(`${name} is not a proof record.`);
      continue;
    }
    const wrong = entryProblem(type, entry, readFile);
    if (wrong) proof.broken.push(`${name} ${wrong}.`);
    else kinds[type].push({ ...entry, name });
  }
  return proof;
}

export function requireClean(cwd = process.cwd()) {
  const dirty = git(["status", "--porcelain", "--untracked-files=no"], { cwd });
  if (dirty) throw new Stop(`These files have uncommitted changes, so proof would describe different code:\n${dirty}`);
}

function commitOrUndo(root, paths, message) {
  try {
    git(["add", "-f", "--", ...paths], { cwd: root });
    git(["commit", "-q", "-m", message, "--", ...paths], { cwd: root });
  } catch (error) {
    git(["reset", "-q", "--", ...paths], { cwd: root, allowFail: true });
    for (const path of paths) rmSync(join(root, path), { force: true });
    throw error;
  }
}

function readPicture(picture, room) {
  if (!existsSync(picture)) throw new Stop(`There is no file at ${picture}.`);
  const data = readFileSync(picture);
  if (!looksLikePicture(picture, data)) throw new Stop(`${picture} is not a png, jpg, gif, webp, webm or mp4 file.`);
  if (data.length > room) throw new Stop(`${picture} is ${(data.length / 1024 / 1024).toFixed(1)} MB and this ticket has room for ${(room / 1024 / 1024).toFixed(1)} MB. Save a smaller one.`);
  return data;
}

export function saveProof({ cwd = process.cwd(), id, type, entry, picture, branch, room = Infinity }) {
  const root = git(["rev-parse", "--show-toplevel"], { cwd });
  const data = picture ? readPicture(picture, room) : null;
  const folder = join(root, "proof", id);
  mkdirSync(folder, { recursive: true });
  const stamp = `${type}-${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
  const saved = { ...entry };
  const paths = [`proof/${id}/${stamp}.json`];
  if (data) {
    saved.file = `${stamp}${extname(picture).toLowerCase()}`;
    saved.sha256 = sha256(data);
    writeFileSync(join(folder, saved.file), data);
    paths.push(`proof/${id}/${saved.file}`);
  }
  writeFileSync(join(folder, `${stamp}.json`), `${JSON.stringify(saved, null, 2)}\n`);
  commitOrUndo(root, paths, `${id}: add ${type}`);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (git(["push", "-q", "origin", `HEAD:refs/heads/${branch}`], { cwd: root, allowFail: true }) !== null) return stamp;
    git(["fetch", "-q", "origin", branch], { cwd: root });
    git(["rebase", "-q", "FETCH_HEAD"], { cwd: root });
  }
  throw new Stop(`Could not save proof to ${branch}, because others keep saving at the same time. Run take again, then repeat this command.`);
}
