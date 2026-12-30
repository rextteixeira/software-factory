import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, Stop } from "./shell.mjs";

export function stateFolder(cwd = process.cwd()) {
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd });
  const folder = join(common, "factory");
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function record(event, cwd = process.cwd(), now = new Date()) {
  appendFileSync(join(stateFolder(cwd), "ledger.jsonl"), `${JSON.stringify({ at: now.toISOString(), ...event })}\n`);
}

export function readLedger(cwd = process.cwd()) {
  const file = join(stateFolder(cwd), "ledger.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

export function lockLedger(cwd) {
  const file = openSync(join(stateFolder(cwd), "ledger.lock"), "a+");
  const lock = spawnSync("perl", ["-e", "flock(STDIN, 2) or die $!"], { stdio: [file, "ignore", "pipe"], encoding: "utf8" });
  if (lock.status !== 0) throw new Stop(`Cannot lock the ledger, so nothing was changed: ${lock.error?.message ?? lock.stderr}`);
}

export function readFlag(name, cwd = process.cwd()) {
  const file = join(stateFolder(cwd), `${name}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

export function writeFlag(name, value, cwd = process.cwd()) {
  const file = join(stateFolder(cwd), `${name}.json`);
  if (value === null) rmSync(file, { force: true });
  else writeFileSync(file, JSON.stringify(value));
}

export const PARKED = { park: "parked", close: "closed" };

export function historyOf(events, id) {
  const own = events.filter((event) => event.ticket === id);
  const restart = own.findLastIndex((event) => event.type === "unpark");
  const current = own.slice(restart + 1);
  const sinceSubmit = current.slice(current.findLastIndex((event) => event.type === "submit") + 1);
  const taken = sinceSubmit.findLast((event) => event.type === "take" && event.role === "builder") ?? null;
  return {
    failedSubmits: sinceSubmit.filter((event) => event.type === "submit-failed").length,
    taken,
    began: current.find((event) => event.type === "take" && event.role === "builder")?.at,
    reopened: own[restart]?.at,
    bounces: new Set(current.filter((event) => event.type === "bounce").map((event) => event.fingerprint ?? event.at)).size,
    parked: current.findLast((event) => Object.hasOwn(PARKED, event.type)) ?? null,
    finished: current.findLast((event) => event.type === "finish") ?? null,
  };
}

export function buildingNow(events) {
  const open = new Set();
  for (const event of events) {
    if (event.type === "take" && event.role === "builder") open.add(event.ticket);
    if (["submit", "park", "close", "finish"].includes(event.type)) open.delete(event.ticket);
  }
  return [...open];
}

export function openNotes(events) {
  const closed = new Set(events.filter((event) => event.type === "notes-done").flatMap((event) => event.notes));
  return events
    .flatMap(({ ticket, later = [] }) => later.map((text) => ({ ticket, text })))
    .map((note, index) => ({ number: index + 1, ...note }))
    .filter((note) => !closed.has(note.number));
}

export function showNotes(notes) {
  return notes.map(({ number, ticket, text }) => `  ${number}. ${ticket}: ${text}`).join("\n");
}

export function repeatedMistakes(events, minimum = 2) {
  const groups = new Map();
  for (const event of events) {
    for (const mistake of event.mistakes ?? []) {
      const group = groups.get(mistake.class) ?? { class: mistake.class, count: 0, tickets: new Set(), examples: [] };
      group.count += 1;
      if (event.ticket) group.tickets.add(event.ticket);
      if (group.examples.length < 3) group.examples.push(mistake.text);
      groups.set(mistake.class, group);
    }
  }
  return [...groups.values()]
    .filter((group) => group.count >= minimum)
    .sort((a, b) => b.count - a.count)
    .map((group) => ({ ...group, tickets: [...group.tickets] }));
}
