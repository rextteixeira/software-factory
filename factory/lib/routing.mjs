import { AGENTS } from "./agent.mjs";
import { laneOf } from "./lane.mjs";
import { buildersOf } from "./change.mjs";
import { Stop } from "./shell.mjs";

export const checked = (event) => ["evidence", "review", "bounce"].includes(event.type);

function leastRecent(names, events, agentOf) {
  const last = (name) => events.findLastIndex((event) => agentOf(event) === name);
  return names.sort((a, b) => last(a) - last(b));
}

export function builderFor(ticket, config, events) {
  if (ticket.difficulty === "hard") return { agent: "claude", why: "hard work" };
  if (ticket.difficulty !== "small") return { agent: "codex", why: "normal difficulty" };
  const lane = laneOf({ ticket, work: [] }, config);
  if (lane.name === "full") return { agent: "codex", why: "small job in the full lane" };
  const submitted = new Set(events.filter((event) => event.type === "submit").map((event) => event.ticket));
  const builder = (event) => {
    if (event.type === "submit") return event.by;
    if (event.type === "new" && !submitted.has(event.ticket)) return event.builder;
  };
  const [agent] = leastRecent(["codex", "antigravity"], events, builder);
  const reason = events.some((event) => builder(event) === agent) ? "had work least recently" : "has had no work here";
  return { agent, why: `small job in the fast lane, ${agent} ${reason}` };
}

export function checkBuilders(view) {
  const builders = new Set(buildersOf(view.change).map((item) => item.name).filter((name) => AGENTS.includes(name)));
  if (view.lane.name === "full" && builders.size >= 2) {
    throw new Stop("Nobody independent is left for the second check. Park this ticket for Rex.");
  }
  return builders;
}

export function lastLook(role, { change, proof }) {
  if (!["checker", "reviewer"].includes(role)) return null;
  const { id, fingerprint, commits } = change;
  const sentBack = proof.bounces.filter((record) => role === "checker" || record.role === role);
  const look = [...proof.reviews, ...sentBack].filter((record) => record.fingerprint !== fingerprint).sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1);
  const seen = look && commits.find((item) => item.paths.includes(`proof/${id}/${look.name}`));
  if (!seen) return null;
  const findings = proof.bounces.filter((record) => record.fingerprint === look.fingerprint && !proof.overrules.some((item) => item.clears.includes(record.name)));
  return { by: look.by, findings, diff: `git diff ${seen.commit.slice(0, 12)} HEAD -- . ":(exclude)proof"` };
}

export function pickAgent(role, view, events, requested) {
  if (role === "builder") return requested ?? view.change.ticket.builder;
  const busy = checkBuilders(view);
  if (busy.has(requested)) throw new Stop(`${requested} built this ticket and can't check it.`);
  if (view.lane.name === "full") {
    const work = role === "verifier" ? view.proof.reviews : view.proof.evidence;
    const otherRole = [...work, ...view.proof.bounces.filter((item) => item.role !== role)];
    for (const item of otherRole) {
      if (item.fingerprint === view.change.fingerprint) busy.add(item.by);
    }
  }
  if (requested && busy.has(requested)) throw new Stop(`${requested} already handled the other check on this code.`);
  if (requested) return requested;
  const preferred = {
    verifier: ["antigravity", "codex", "claude"],
    reviewer: ["claude", "codex", "antigravity"],
    checker: ["antigravity", ...leastRecent(["claude", "codex"], events, (event) => checked(event) && event.by)],
  };
  const last = role === "checker" ? lastLook(role, view)?.by : null;
  const free = [last, ...preferred[role]].find((name) => AGENTS.includes(name) && !busy.has(name));
  if (!free) throw new Stop(`Every agent has already worked on this ticket, so nobody independent is left to be the ${role}. Park it for Rex.`);
  return free;
}
