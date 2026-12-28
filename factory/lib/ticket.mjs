import { AGENTS } from "./agent.mjs";
import { matchesAny } from "./glob.mjs";

const KINDS = ["feature", "fix", "refactor", "chore"];
const VAGUE =
  /\b(better|improved?|nicer|cleaner|faster|properly|correctly|as expected|robust|user[- ]friendly|etc)\b/i;
const YES = /^(yes|true)$/i;

function section(body, heading) {
  const match = new RegExp(`^## ${heading}\\s*$([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "im").exec(body);
  return match ? match[1].trim() : "";
}

export const TICKET_HEADER = /^---\n([\s\S]*?\n)---/;

export function parseTicket(text) {
  const match = TICKET_HEADER.exec(text.replaceAll("\r\n", "\n"));
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split("\n")) {
    const pair = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (pair) fields[pair[1]] = pair[2].trim();
  }
  const body = match.input.slice(match[0].length);
  const risk = fields.risk || "normal";
  return {
    id: fields.id ?? "",
    title: fields.title ?? "",
    kind: fields.kind ?? "",
    risk,
    builder: fields.builder || (risk === "high" ? "claude" : "codex"),
    touch: (fields.touch ?? "").split(/,\s*(?![^{]*\})/).map((item) => item.trim()).filter(Boolean),
    gates: YES.test(fields.gates ?? ""),
    changesTests: YES.test(fields.changes_tests ?? ""),
    lines: fields.lines ? Number(fields.lines) : null,
    verify: fields.verify ?? "",
    outcome: section(body, "Outcome"),
    doneWhen: [...section(body, "Done when").matchAll(/^\d+\.\s+(.+)$/gm)].map((item) => item[1].trim()),
  };
}

export function needsFailingTest(ticket) {
  return ["feature", "fix"].includes(ticket.kind);
}

const plain = (command) => command.replace(/^npm (run )?test\b/, "npm run test");

function runsTests(command, config) {
  const words = command.split(/[\s"'=;|&()]+/).map((word) => word.replace(/^\.\//, ""));
  return words.some((word) => matchesAny(word, config.tests)) || config.checks.some((check) => plain(command).startsWith(plain(check)));
}

export const TEMPLATE = "tickets/TEMPLATE.md";

const RESERVED = "{tickets,proof}/**";

export function factoryOnly(path) {
  return path !== TEMPLATE && matchesAny(path, [RESERVED]);
}

export function protectedFile(path, config) {
  return path === TEMPLATE || matchesAny(path, config.protected);
}

function globStates(glob, end) {
  const states = [];
  const next = () => {
    const state = { skip: [], edges: [] };
    states.push(state);
    return state;
  };
  let current = next();
  const groups = [];
  for (const token of glob.match(/\*\*\/?|./gs) ?? []) {
    const after = next();
    if (token === "{") {
      groups.push({ start: current, end: next() });
      current.skip.push(after);
    } else if (token === "," && groups.length) {
      current.skip.push(groups.at(-1).end);
      groups.at(-1).start.skip.push(after);
    } else if (token === "}" && groups.length) {
      const group = groups.pop();
      current.skip.push(group.end);
      group.end.skip.push(after);
    } else if (token === "**/") {
      const folders = next();
      current.skip.push(after, folders);
      folders.edges.push(["**", folders], ["/", after]);
    } else if (token === "*" || token === "**") {
      current.skip.push(after);
      current.edges.push([token, current]);
    } else current.edges.push([token, after]);
    current = after;
  }
  current.end = end;
  return states;
}

function closure(starts) {
  const reachable = new Set(starts);
  for (const state of reachable) for (const target of state.skip) reachable.add(target);
  return [...reachable].sort((a, b) => a.id - b.id);
}

function restriction(entry, ticket, config) {
  if (!/[*?{]/.test(entry)) {
    if (factoryOnly(entry)) return "reserved";
    return !ticket.gates && protectedFile(entry, config) ? "protected" : null;
  }
  const patterns = [globStates(entry, "entry"), globStates(RESERVED, "reserved")];
  if (!ticket.gates) for (const glob of config.protected ?? []) patterns.push(globStates(glob, "protected"));
  patterns.flat().forEach((state, id) => { state.id = id; });
  const entryStates = new Set(patterns[0]);
  const pending = [{ states: closure(patterns.map(([start]) => start)), atStart: true }];
  const seen = new Set();
  let reason = null;
  while (pending.length) {
    const { states, atStart } = pending.pop();
    const key = atStart + states.map((state) => state.id).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const ends = states.map((state) => state.end);
    if (!atStart && ends.includes("entry")) {
      if (ends.includes("reserved")) reason ??= "reserved";
      else if (ends.includes("protected")) reason = "protected";
      else return null;
    }
    const edges = states.flatMap((state) => state.edges);
    const alphabet = new Set(["/", null, ...edges.map(([token]) => token)]);
    for (const char of alphabet) {
      if (atStart && char === "/") continue;
      const targets = [];
      for (const [token, target] of edges) {
        if (token === char || token === "**" || (char !== "/" && (token === "*" || token === "?"))) targets.push(target);
      }
      if (targets.some((target) => entryStates.has(target))) {
        pending.push({ states: closure(targets), atStart: char === "/" });
      }
    }
  }
  return reason;
}

export function ticketProblems(ticket, config) {
  const problems = existingTicketProblems(ticket, config);
  for (const entry of ticket?.touch ?? []) {
    const reason = restriction(entry, ticket, config);
    if (reason === "reserved") {
      problems.push(`touch: ${entry} is reserved. Only the factory writes to these folders.`);
    } else if (reason === "protected") {
      problems.push(`touch: ${entry} needs gates: yes.`);
    }
  }
  return problems;
}

export function existingTicketProblems(ticket, config) {
  if (!ticket) return ["The ticket needs a header between two --- lines. Copy tickets/TEMPLATE.md."];
  const problems = [];
  const need = (ok, message) => ok || problems.push(message);
  need(ticket.title.length >= 8 && ticket.title.length <= 80, "title: use 8 to 80 characters");
  need(KINDS.includes(ticket.kind), `kind: use one of ${KINDS.join(", ")}`);
  need(["normal", "high"].includes(ticket.risk), "risk: use normal or high");
  need(AGENTS.includes(ticket.builder), `builder: use one of ${AGENTS.join(", ")}`);
  need(ticket.touch.length > 0, "touch: list the files this ticket may change");
  need(!ticket.touch.some((glob) => /^\*\*?(\/\*\*?)?$/.test(glob)), "touch: name real folders or files, not everything");
  need(ticket.outcome.length >= 20, "## Outcome: say what is true when this is finished");
  need(ticket.doneWhen.length > 0, "## Done when: add a numbered list of results someone can check");
  if (needsFailingTest(ticket)) {
    need(ticket.verify !== "", "verify: give the command that fails today and passes when this is done");
    need(ticket.verify === "" || runsTests(ticket.verify, config), "verify: run a test file, or one of the project's own checks. Any other command could fail today for the wrong reason.");
  }
  if (ticket.lines !== null) {
    const max = config.limits.lines * 2;
    need(Number.isInteger(ticket.lines) && ticket.lines > 0, "lines: use a whole number");
    need(ticket.lines <= max, `lines: ${ticket.lines} is too big, split the ticket (limit ${max})`);
  }
  ticket.doneWhen.forEach((item, index) => {
    const word = VAGUE.exec(item)?.[0];
    need(!word, `Done when ${index + 1}: "${word}" can't be checked. Say what a person sees or what a command prints.`);
  });
  return problems;
}
