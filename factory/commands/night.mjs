import { AGENTS } from "../lib/agent.mjs";
import { timings } from "../lib/timing.mjs";
import { checked } from "../lib/routing.mjs";
import { git, Stop } from "../lib/shell.mjs";
import { readConfig } from "../lib/config.mjs";
import { openNotes, readFlag, readLedger, record, repeatedMistakes, showNotes, writeFlag } from "../lib/ledger.mjs";
import { mainRef, mergedIds, refresh, showLines } from "../lib/context.mjs";
import { allTickets } from "./lead.mjs";
import { mergeHistory } from "../lib/reversal.mjs";
import { gh, repoSlug } from "../lib/github.mjs";
import { parseTicket } from "../lib/ticket.mjs";
import { readProof } from "../lib/proof.mjs";

export function nextStop(clock, now = new Date()) {
  const [hours, minutes] = clock.split(":").map(Number);
  const until = new Date(now);
  until.setHours(hours, minutes, 0, 0);
  if (until <= now) until.setDate(until.getDate() + 1);
  return until;
}

function provenRuns(cwd) {
  const base = mainRef(cwd);
  return mergedIds(cwd, base).filter((id) => {
    const proof = readProof({ cwd, ref: base, id });
    return proof.evidence.length > 0 && proof.reviews.length > 0 && proof.overrules.length === 0;
  }).length;
}

export function night({ cwd, flags }) {
  refresh(cwd);
  const config = readConfig(cwd, mainRef(cwd));
  const { stopAt, tickets, supervisedRunsFirst } = config.night;
  const reasons = [];
  const stop = readFlag("STOP", cwd);
  if (stop) reasons.push(`The factory is stopped: ${stop.why}.`);
  const proven = provenRuns(cwd);
  if (proven < supervisedRunsFirst) reasons.push(`Only ${proven} of ${supervisedRunsFirst} supervised tickets have been proven and merged. Run the rest while you watch.`);
  const active = readFlag("night", cwd);
  if (flags.start) {
    if (active) throw new Stop(`A night shift is already on until ${new Date(active.until).toLocaleString()}. End it with: node factory/cli.mjs report`);
    if (reasons.length) throw new Stop(`No night shift tonight:\n${showLines(reasons)}`);
    const queue = allTickets(cwd).filter((row) => row.next !== "rex").sort((a, b) => (a.next === "waiting") - (b.next === "waiting")).slice(0, tickets).map((row) => row.id);
    if (!queue.length) throw new Stop("There are no tickets to work on. Write some with Rex first.");
    const until = nextStop(stopAt).toISOString();
    writeFlag("night", { started: new Date().toISOString(), until, queue }, cwd);
    record({ type: "night-start", until, queue }, cwd);
    return `Night shift is on until ${new Date(until).toLocaleString()}.\nQueue: ${queue.join(", ")}`;
  }
  if (!active) return reasons.length ? `Night shift is locked:\n${showLines(reasons)}` : "Ready. Start it with: node factory/cli.mjs night --start";
  if (stop) throw new Stop(reasons[0]);
  if (Date.now() > Date.parse(active.until)) throw new Stop("Time is up. Start nothing new. Finish what is running, then run: node factory/cli.mjs report");
  const rows = allTickets(cwd).filter((row) => active.queue.includes(row.id) && (row.waitsFor || !["rex", "waiting"].includes(row.next)));
  const steps = rows.map((row) => `${row.id} next: ${row.next}  ${row.state}${row.detail ? `, ${row.detail}` : ""}`);
  if (rows.every((row) => row.waitsFor)) throw new Stop([...steps, "The queue is done. Run: node factory/cli.mjs report"].join("\n"));
  return steps.join("\n");
}

function workload(events, since) {
  const agents = new Map(AGENTS.map((name) => [name, { built: new Set(), checks: new Set(), returns: 0 }]));
  const submissions = new Map();
  const latest = new Map();
  const rejected = new Set();
  for (const event of events) {
    const { ticket, type, by, fingerprint } = event;
    if (type === "submit") {
      submissions.set(`${ticket}/${fingerprint}`, by);
      latest.set(ticket, event);
    }
    if (Date.parse(event.at) < since) continue;
    const agent = agents.get(by);
    if (type === "submit") agent?.built.add(ticket);
    if (checked(event)) agent?.checks.add(ticket);
    if (type !== "bounce") continue;
    const last = latest.get(ticket);
    const key = `${ticket}/${fingerprint ?? last?.fingerprint ?? last?.at ?? event.at}`;
    if (!rejected.has(key)) {
      rejected.add(key);
      const builder = agents.get(submissions.get(key) ?? last?.by);
      if (builder) builder.returns += 1;
    }
  }
  const lines = [...agents].map(([name, { built, checks, returns }]) =>
    `- ${name}: ${built.size} built, ${checks.size} checked, ${returns} sent back`);
  return { lines, bounces: rejected.size };
}

function mergedSince(cwd, events, since) {
  const slug = repoSlug(cwd);
  const lines = [];
  for (const { id, commit, at, pull } of mergeHistory(cwd, mainRef(cwd))) {
    const merged = events.findLast((event) => event.type === "merge" && event.ticket === id && event.commit === commit);
    if ((merged ? Date.parse(merged.at) : at) < since) continue;
    const title = parseTicket(git(["show", `${commit}:tickets/${id}.md`], { cwd }))?.title;
    if (!title) continue;
    const finished = events.findLast((event) => event.type === "finish" && event.ticket === id && event.url);
    let url = finished?.url;
    if (!url && slug) {
      url = pull ? `https://github.com/${slug}/pull/${pull}` :
        gh(["api", `repos/${slug}/commits/${commit}/pulls`, "--jq", ".[0].html_url // empty"], { allowFail: true });
    }
    lines.push(`- ${id} ${title} ${url || "PR link unavailable"} — node factory/cli.mjs undo ${id} --rex-said "undo ${id}"`);
  }
  return lines.join("\n") || "None.";
}

export function report({ cwd, flags }) {
  refresh(cwd);
  const events = readLedger(cwd);
  const active = readFlag("night", cwd);
  const since = active ? Date.parse(active.started) : Date.now() - Number(flags.hours ?? 24) * 3_600_000;
  const split = workload(events, since);
  const merged = mergedSince(cwd, events, since);
  const recent = events.filter((event) => Date.parse(event.at) >= since);
  const rows = allTickets(cwd);
  const pick = (state) => rows.filter((row) => row.state === state);
  const list = (items, line, none) => (items.length ? items.map(line).join("\n") : none);
  const ready = pick("proven").filter((row) => row.next === "rex" || row.mergePull);
  const busy = rows.filter((row) => row.state !== "parked" && !ready.includes(row));
  const count = (type) => recent.filter((event) => event.type === type).length;
  if (active) {
    writeFlag("night", null, cwd);
    record({ type: "night-end" }, cwd);
  }
  return [
    "## Needs your decision",
    list(pick("parked"), (row) => `- ${row.id} ${row.title}: ${row.detail}`, "Nothing."),
    "\n## Proven, ready to merge",
    list(ready, (row) => `- ${row.id} ${row.title}, next: ${row.next}. ${row.detail}`, "Nothing."),
    "\n## Not finished",
    list(busy, (row) => `- ${row.id} ${row.title}: ${row.state}${row.state === "proven" ? `, ${row.detail}` : ""}`, "Nothing."),
    "\n## Merged", merged,
    "\n## Notes for later",
    showNotes(openNotes(events)) || "None.",
    "\n## Mistakes made more than once",
    list(repeatedMistakes(events), (item) => `- ${item.class}, ${item.count} times: ${item.examples[0]}`, "None."),
    `\nSince ${new Date(since).toLocaleString()}: ${count("submit")} submitted, ${count("submit-failed")} failed attempts, ${split.bounces} sent back, ${count("park")} parked.`,
    ...split.lines,
    "\n## Time by ticket",
    ...timings(events, since, mergedIds(cwd), rows.map((row) => row.id)),
  ].join("\n");
}

export function mistakes({ cwd, flags }) {
  if (flags.class) {
    if (!flags.why) throw new Stop('Add --why "what went wrong".');
    record({ type: "mistake", ticket: flags.ticket, mistakes: [{ class: flags.class, text: flags.why }] }, cwd);
    return "Recorded.";
  }
  const found = repeatedMistakes(readLedger(cwd));
  if (!found.length) return "No mistake has happened twice.";
  return found.map((item) => `${item.class}, ${item.count} times${item.tickets.length ? ` in ${item.tickets.join(", ")}` : ""}\n${item.examples.map((text) => `  - ${text}`).join("\n")}`).join("\n");
}
