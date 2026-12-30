import { AGENTS } from "../lib/agent.mjs";
import { buildersOf } from "../lib/change.mjs";
import { refresh, refuseIfStopped } from "../lib/context.mjs";
import { buildingNow, readFlag, readLedger } from "../lib/ledger.mjs";
import { allTickets, handoff, progress } from "./lead.mjs";

function running(events, id) {
  const agents = new Map();
  for (const event of events) {
    if (event.ticket !== id) continue;
    if (["submit", "park", "unpark", "finish"].includes(event.type)) agents.clear();
    if (event.type === "take") agents.set(event.role, event);
    if (["review", "bounce"].includes(event.type)) {
      for (const [role, take] of agents) if (take.by === event.by) agents.delete(role);
    }
  }
  return agents;
}

function actions(row, events, busy, all) {
  const { id, next, view, detail } = row;
  const line = (reason) => `${id} next: ${next}  ${reason.replace(/\s+/g, " ")}`;
  if (!view?.change.ticket || ["rex", "github", "waiting", "lead"].includes(next)) return [line(detail)];
  const active = running(events, id);
  if (next === "builder" && !busy.has(id)) {
    if (busy.size >= view.config.limits.parallel) return [`${id} next: waiting  Builder limit reached by ${[...busy].join(", ")}.`];
    busy.add(id);
  }
  const roles = [next];
  if (next === "verifier" && row.state !== "sent back" && view.missing.some((item) => item.code === "review")) roles.push("reviewer");
  return roles.flatMap((role) => {
    const take = active.get(role);
    const lines = take ? [`${id} ${role} ${take.by} ${progress(take.at, view.config.lookInAfterMinutes)}`] : [];
    if (take && !all) return lines;
    const other = active.get(roles.find((item) => item !== role));
    const flags = { as: role, replace: !!take };
    if (other) {
      const builders = buildersOf(view.change);
      flags.agent = AGENTS.find((name) => name !== other.by && !builders.some((builder) => builder.name === name));
      if (!flags.agent) return [...lines, `${id} next: rex  No independent ${role} available.`];
    }
    lines.push(handoff(row, view, events, flags));
    return lines;
  });
}

export function next({ cwd, flags }) {
  refuseIfStopped(cwd);
  refresh(cwd);
  const events = readLedger(cwd);
  const busy = new Set(buildingNow(events));
  const night = readFlag("night", cwd);
  const rows = allTickets(cwd, { events });
  if (!rows.length) return "No open tickets.";
  return rows.flatMap((row) => {
    if (night && (!night.queue.includes(row.id) || Date.now() > Date.parse(night.until))) {
      return [`${row.id} next: waiting  Outside the night shift.`];
    }
    try {
      return actions(row, events, busy, flags.all);
    } catch (error) {
      return [`${row.id} next: lead  ${error.message}`];
    }
  }).join("\n");
}
