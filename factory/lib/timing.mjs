import { checked } from "./routing.mjs";

const minutes = (ms) => Math.round(ms / 60000);
const show = (value) => Number.isFinite(value) ? `${value} min` : "unknown";

function timing(id, events, now, merged) {
  let start = NaN;
  let end = merged ? NaN : now;
  let buildStart;
  let checkStart;
  let lastCheck;
  let building = 0;
  let checking = 0;
  let rounds = 0;
  let submitted = false;
  let finished = false;
  const taken = new Map();
  const pending = new Set();

  function closeChecks() {
    if (checkStart !== undefined) checking += lastCheck - checkStart;
    pending.clear();
    checkStart = lastCheck = undefined;
  }

  for (const event of events) {
    const { type, role, by } = event;
    const at = Date.parse(event.at);
    if (type === "new") start = at;
    if (type === "take" && role === "builder") {
      pending.clear();
      buildStart ??= at;
    } else if (type === "submit") {
      if (submitted && buildStart === undefined) continue;
      finished = false;
      closeChecks();
      taken.clear();
      building += at - buildStart;
      buildStart = undefined;
      submitted = true;
      rounds++;
    } else if (type === "take" || checked(event)) {
      if (!submitted) building = rounds = NaN;
      if (type === "take") {
        finished = false;
        checkStart ??= at;
        taken.set(by, role);
        pending.add(role);
      } else {
        if (!taken.has(by)) checking = NaN;
        lastCheck = at;
        if (type !== "evidence" || taken.get(by) !== "checker") pending.delete(taken.get(by));
      }
    } else if (["park", "unpark", "finish", "merge"].includes(type)) {
      if (buildStart !== undefined) building += type === "park" ? at - buildStart : NaN;
      if (["finish", "merge"].includes(type)) {
        if (!submitted || buildStart !== undefined) building = rounds = NaN;
        if (!finished && lastCheck === undefined) checking = NaN;
        closeChecks();
        finished = true;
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
  return `- ${id}: building ${show(build)}, checking ${show(check)}, waiting ${show(wait)}, total ${show(total)}, ${count} ${rounds === 1 ? "round" : "rounds"}`;
}

export function timings(events, since, merged, open, now = Date.now()) {
  const tickets = Map.groupBy(events.filter((event) => event.ticket), (event) => event.ticket);
  return [...tickets]
    .filter(([id, own]) => open.includes(id) || merged.includes(id) || own.some((event) => event.type === "merge"))
    .filter(([, own]) => own.some((event) => Date.parse(event.at) >= since))
    .map(([id, own]) => timing(id, own, now, merged.includes(id)));
}
