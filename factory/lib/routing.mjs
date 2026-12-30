import { laneOf } from "./lane.mjs";
import { buildersOf } from "./change.mjs";
import { Stop } from "./shell.mjs";

export const checked = (event) => ["evidence", "review", "bounce"].includes(event.type);

function leastRecent(names, events, matches) {
  const last = (name) => events.findLastIndex((event) => event.by === name && matches(event));
  return names.sort((a, b) => last(a) - last(b));
}

export function builderFor(ticket, config, events) {
  if (ticket.difficulty === "hard") return { agent: "claude", why: "hard work" };
  if (ticket.difficulty !== "small") return { agent: "codex", why: "normal difficulty" };
  const lane = laneOf({ ticket, work: [] }, config);
  if (lane.name === "full") return { agent: "codex", why: "small job in the full lane" };
  const [agent] = leastRecent(["codex", "antigravity"], events, (event) => event.type === "submit");
  const reason = events.some((event) => event.type === "submit" && event.by === agent)
    ? "built least recently" : "has never built here";
  return { agent, why: `small job in the fast lane, ${agent} ${reason}` };
}

export function pickAgent(role, view, events, requested) {
  if (role === "builder") return requested ?? view.change.ticket.builder;
  const busy = buildersOf(view.change).map((item) => item.name);
  if (busy.includes(requested)) throw new Stop(`${requested} built this ticket and can't check it.`);
  if (view.lane.name === "full") {
    const work = role === "verifier" ? view.proof.reviews : view.proof.evidence;
    const otherRole = [...work, ...view.proof.bounces.filter((item) => item.role !== role)];
    for (const item of otherRole) {
      if (item.fingerprint === view.change.fingerprint) busy.push(item.by);
    }
  }
  if (requested && busy.includes(requested)) throw new Stop(`${requested} already handled the other check on this code.`);
  if (requested) return requested;
  const preferred = {
    verifier: ["antigravity", "codex", "claude"],
    reviewer: ["claude", "codex", "antigravity"],
    checker: ["antigravity", ...leastRecent(["claude", "codex"], events, checked)],
  };
  const free = preferred[role].find((name) => !busy.includes(name));
  if (!free) throw new Stop(`Every agent has already worked on this ticket, so nobody independent is left to be the ${role}. Park it for Rex.`);
  return free;
}
