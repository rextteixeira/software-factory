import { AGENTS } from "./agent.mjs";
import { matchesAny } from "./glob.mjs";

const KINDS = ["feature", "fix", "refactor", "chore"];
const VAGUE =
  /\b(better|improved?|nicer|cleaner|faster|properly|correctly|as expected|robust|user[- ]friendly|etc)\b/i;
const YES = /^(yes|true)$/i;
const CLEAR =
  /^(risk:[ \t]*(normal|high)?|(gates|changes_tests):[ \t]*([Yy]es|[Tt]rue|[Nn]o|[Ff]alse)?|(id|title|kind|difficulty|builder|builder_why|touch|verify|lines):.*)[ \t]*$/;

function unclearLine(lines) {
  const filled = lines.filter((line) => line.trim());
  const names = filled.map((line) => line.split(":")[0]);
  return filled.find((line, index) => !CLEAR.test(line) || names.indexOf(names[index]) !== index) ?? null;
}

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
    difficulty: fields.difficulty ?? "normal",
    namedBuilder: fields.builder,
    builderWhy: fields.builder_why,
    builder: fields.builder || (fields.difficulty === undefined && risk === "high" ? "claude" : "codex"),
    touch: (fields.touch ?? "").split(/,\s*(?![^{]*\})/).map((item) => item.trim()).filter(Boolean),
    gates: YES.test(fields.gates ?? ""),
    unclear: unclearLine(match[1].split("\n")),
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

export function factoryOnly(path) {
  return path !== TEMPLATE && (path.startsWith("tickets/") || path.startsWith("proof/"));
}

export function listed(path, touch) {
  return path === TEMPLATE ? touch.includes(path) : matchesAny(path, touch);
}

export function protectedFile(path, config) {
  return path === TEMPLATE || matchesAny(path, config.protected);
}

function samplePaths(glob) {
  if (!/[*?]/.test(glob)) return [glob];
  const samples = [["", "x"], ["sample-dir/", "sample-file"], ["a/b/c/", "another-name"]];
  return samples.map(([folders, name]) =>
    glob.replaceAll("**/", folders).replaceAll("**", folders + name)
      .replaceAll("*", name).replaceAll("?", name[0])
  );
}

function restriction(entry, ticket, config) {
  const pending = [entry];
  let reason = "reserved";
  let expansions = 0;
  while (pending.length) {
    const glob = pending.pop();
    const list = /\{([^{}]*)\}/.exec(glob);
    if (list) {
      if (++expansions > 256) return null;
      for (const part of list[1].split(",")) pending.push(glob.replace(list[0], () => part));
      continue;
    }
    for (const path of samplePaths(glob)) {
      if (factoryOnly(path) || (path === TEMPLATE && entry !== TEMPLATE)) continue;
      if (ticket.gates || !protectedFile(path, config)) return null;
      reason = "protected";
    }
  }
  return reason;
}

export function ticketProblems(ticket, config) {
  const problems = existingTicketProblems(ticket, config);
  if (ticket && !["small", "normal", "hard"].includes(ticket.difficulty)) problems.push("difficulty: use small, normal or hard");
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
