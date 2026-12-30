import { checked } from "./routing.mjs";

const minutes = (ms) => Math.round(ms / 60000);
const show = (value) => Number.isFinite(value) ? `${value} min` : "unknown";

export function timing(events, merged = false, now = Date.now()) {
  let start = NaN;
  let end = merged ? NaN : now;
  let buildStart;
  let checkStart;
  let lastCheck;
  let building = 0;
  let checking = 0;
  let rounds = 0;
  let submitted = false;
  let recorded = false;
  const taken = new Map();
  const pending = new Set();

  function closeChecks() {
    if (lastCheck > checkStart) checking += lastCheck - checkStart;
    pending.clear();
    checkStart = lastCheck = undefined;
  }

  for (const event of events) {
    const { role, by } = event;
    const type = event.type === "close" ? "park" : event.type;
    const at = Date.parse(event.at);
    if (type === "new") start = at;
    if (type === "take" && role === "builder") {
      pending.clear();
      buildStart ??= at;
    } else if (type === "submit") {
      if (submitted && buildStart === undefined) continue;
      recorded = false;
      closeChecks();
      taken.clear();
      building += at - buildStart;
      buildStart = undefined;
      submitted = true;
      rounds++;
    } else if (type === "take" || checked(event)) {
      if (!submitted) building = rounds = NaN;
      if (type === "take") {
        if (!pending.size && ![...taken.values()].includes("verifier")) closeChecks();
        checkStart ??= at;
        taken.set(by, role);
        pending.add(role);
      } else {
        if (!taken.has(by)) checking = NaN;
        lastCheck = at;
        recorded = true;
        if (type !== "evidence" || taken.get(by) !== "checker") pending.delete(taken.get(by));
      }
    } else if (["park", "unpark", "finish", "merge"].includes(type)) {
      if (buildStart !== undefined) building += type === "park" ? at - buildStart : NaN;
      if (["finish", "merge"].includes(type)) {
        if (!submitted || buildStart !== undefined) building = rounds = NaN;
        if (!recorded) checking = NaN;
        closeChecks();
      }
      buildStart = undefined;
      pending.clear();
      if (type === "merge") {
        end = at;
        break;
      }
    }
  }
  if (buildStart !== undefined) building += end - buildStart;
  if (pending.size) lastCheck = end;
  closeChecks();
  const total = minutes(end - start);
  const build = minutes(building);
  const rounded = minutes(checking);
  const check = build + rounded > total ? total - build : rounded;
  const wait = total - build - check;
  const count = Number.isFinite(rounds) ? rounds : "unknown";
  return [`building ${show(build)}, checking ${show(check)}`, `waiting ${show(wait)}, total ${show(total)}, ${count} ${rounds === 1 ? "round" : "rounds"}`];
}

export function timings(events, since, merged, open) {
  const tickets = Map.groupBy(events.filter((event) => event.ticket), (event) => event.ticket);
  return [...tickets]
    .filter(([id, own]) => open.includes(id) || merged.includes(id) || own.some((event) => event.type === "merge"))
    .filter(([, own]) => own.some((event) => Date.parse(event.at) >= since))
    .map(([id, own]) => `- ${id}: ${timing(own, merged.includes(id)).join(", ")}`);
}
