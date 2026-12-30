import { checked } from "./routing.mjs";

const minutes = (ms) => Math.round(ms / 60000);
const show = (value) => Number.isFinite(value) ? `${value} min` : "unknown";

export function timing(events, merged = false, now = Date.now()) {
  let start = NaN;
  let end = merged ? NaN : now;
  let buildStart;
  let building = 0;
  let checking = 0;
  let rounds = 0;
  let submitted = false;
  let recorded = false;
  const checks = [];

  function stopChecks(final) {
    for (const check of checks) {
      check.open = false;
      check.final ||= final;
    }
  }

  for (const event of events) {
    const { role, by } = event;
    const type = event.type === "close" ? "park" : event.type;
    const at = Date.parse(event.at);
    if (type === "new") start = at;
    if (type === "take" && role === "builder") {
      stopChecks(false);
      buildStart ??= at;
    } else if (type === "submit") {
      if (submitted && buildStart === undefined) continue;
      recorded = false;
      stopChecks(true);
      building += at - buildStart;
      buildStart = undefined;
      submitted = true;
      rounds++;
    } else if (type === "take" || checked(event)) {
      if (!submitted) building = rounds = NaN;
      if (type === "take") {
        const replaced = checks.filter((check) => check.open && (check.role === role || check.by === by));
        for (const check of replaced) Object.assign(check, { open: false, last: at });
        checks.push({ by, role, from: at, last: at, open: true });
      } else {
        recorded = true;
        const check = checks.findLast((item) => item.by === by);
        if (!check) checking = NaN;
        else if (!check.final) {
          check.last = at;
          check.open &&= type === "evidence" && check.role === "checker";
        }
      }
    } else if (["park", "unpark", "finish", "merge"].includes(type)) {
      if (buildStart !== undefined) building += type === "park" ? at - buildStart : NaN;
      const final = ["finish", "merge"].includes(type);
      if (final && (!submitted || buildStart !== undefined)) building = rounds = NaN;
      if (final && !recorded) checking = NaN;
      stopChecks(final);
      buildStart = undefined;
      if (type === "merge") {
        end = at;
        break;
      }
    }
  }
  if (buildStart !== undefined) building += end - buildStart;
  let counted = -Infinity;
  for (const { from, last, open } of checks) {
    const until = Math.max(counted, open ? end : last);
    checking += until - Math.max(counted, from);
    counted = until;
  }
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
