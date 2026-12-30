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
  let hasCheck = false;
  const taken = new Map();
  const pending = new Set();

  function closeChecks(until, ongoing = false) {
    if (checkStart !== undefined) {
      const stop = pending.size && ongoing ? until : lastCheck;
      checking += pending.size && !ongoing ? NaN : stop - checkStart;
    }
    taken.clear();
    pending.clear();
    checkStart = lastCheck = undefined;
  }

  for (const event of events) {
    const { type, role, by } = event;
    const at = Date.parse(event.at);
    if (type === "new") start = at;
    if (type === "take" && role === "builder") {
      closeChecks(at);
      buildStart ??= at;
      submitted = false;
    } else if (type === "submit") {
      closeChecks(at);
      building += at - buildStart;
      buildStart = undefined;
      submitted = true;
      hasCheck = false;
      rounds++;
    } else if (type === "take" || checked(event)) {
      if (!submitted) building = rounds = NaN;
      if (type === "take") {
        checkStart ??= at;
        taken.set(by, role);
        pending.add(by);
      } else {
        if (!taken.has(by)) checking = NaN;
        hasCheck = true;
        lastCheck = at;
        if (type !== "evidence" || taken.get(by) !== "checker") pending.delete(by);
      }
    } else if (["park", "unpark", "finish", "merge"].includes(type)) {
      if (buildStart !== undefined) building = NaN;
      buildStart = undefined;
      if (["finish", "merge"].includes(type)) {
        if (!submitted) building = rounds = NaN;
        if (!hasCheck) checking = NaN;
      }
      closeChecks(at);
      if (type === "merge") {
        end = at;
        break;
      }
    }
  }
  if (buildStart !== undefined) building += end - buildStart;
  closeChecks(end, true);
  const total = minutes(end - start);
  const build = minutes(building);
  const rounded = minutes(checking);
  const check = build + rounded > total ? total - build : rounded;
  const wait = total - build - check;
  const count = Number.isFinite(rounds) ? rounds : "unknown";
  return `- ${id}: building ${show(build)}, checking ${show(check)}, waiting ${show(wait)}, total ${show(total)}, ${count} ${rounds === 1 ? "round" : "rounds"}`;
}

export function timings(events, since, merged, now = Date.now()) {
  const tickets = Map.groupBy(events.filter((event) => event.ticket), (event) => event.ticket);
  return [...tickets].filter(([, own]) => own.some((event) => Date.parse(event.at) >= since))
    .map(([id, own]) => timing(id, own, now, merged.includes(id)));
}
