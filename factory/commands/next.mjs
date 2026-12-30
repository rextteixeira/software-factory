import { AGENTS } from "../lib/agent.mjs";
import { checkBuilders } from "../lib/routing.mjs";
import { refresh, refuseIfStopped } from "../lib/context.mjs";
import { buildingNow, readFlag, readLedger } from "../lib/ledger.mjs";
import { allTickets, handoff, progress } from "./lead.mjs";

function running(events, id) {
  const agents = new Map();
  for (const event of events) {
    if (event.ticket !== id) continue;
    if (["submit", "close", "finish"].includes(event.type)) agents.clear();
    if (event.type === "park") agents.delete("builder");
    if (event.type === "take") agents.set(event.role, event);
    if (["review", "bounce"].includes(event.type)) {
      for (const [role, take] of agents) if (take.by === event.by) agents.delete(role);
    }
  }
  return agents;
}

function actions(row, events, busy, all, cutoff) {
  const { id, next, view, detail } = row;
  const line = (reason) => `${id} next: ${next}  ${reason.replace(/\s+/g, " ")}`;
  if (!view?.change.ticket || ["rex", "github", "waiting", "lead"].includes(next)) return [line(detail)];
  const active = running(events, id);
  if (next === "builder" && cutoff && !active.has(next)) return [`${id} next: waiting  Night shift ended.`];
  if (next === "builder" && !busy.has(id)) {
    if (busy.size >= view.config.limits.parallel) return [`${id} next: waiting  Builder limit reached by ${[...busy].join(", ")}.`];
    busy.add(id);
  }
  const builders = next === "builder" ? null : checkBuilders(view);
  const roles = [next];
  if (next === "verifier" && row.state !== "sent back" && view.missing.some((item) => item.code === "review")) roles.push("reviewer");
  return roles.flatMap((role) => {
    const take = active.get(role);
    const lines = take ? [`${id} ${role} ${take.by} ${progress(take.at, view.config.lookInAfterMinutes)}`] : [];
    if (take && (!all || (role === "builder" && cutoff))) return lines;
    const other = active.get(roles.find((item) => item !== role));
    const flags = { as: role, replace: !!take };
    if (other) {
      flags.agent = AGENTS.find((name) => name !== other.by && !builders.has(name));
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
  const late = night ? Date.now() - Date.parse(night.until) : -1;
  const rows = allTickets(cwd, { events });
  const lines = rows.flatMap((row) => {
    try {
      if (late <= 0 && night?.queue.length && !night.queue.includes(row.id) && row.next === "builder" && !busy.has(row.id)) {
        return [`${row.id} next: waiting  Outside the night queue.`];
      }
      return actions(row, events, busy, flags.all, late > 0 && late < 2 * 3600000);
    } catch (error) {
      return [`${row.id} next: lead  ${error.message}`];
    }
  });
  if (!rows.length) lines.push("No open tickets.");
  if (late > 0) lines.push("Night shift ended. Run: node factory/cli.mjs report");
  return lines.join("\n");
}
