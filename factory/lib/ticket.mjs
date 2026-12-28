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

export function parseTicket(text) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"));
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split("\n")) {
    const pair = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (pair) fields[pair[1]] = pair[2].trim();
  }
  const body = match[2];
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
    minutes: fields.minutes ? Number(fields.minutes) : null,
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

export function ticketProblems(ticket, config) {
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
  for (const [name, value] of [["lines", ticket.lines], ["minutes", ticket.minutes]]) {
    if (value === null) continue;
    need(Number.isInteger(value) && value > 0, `${name}: use a whole number`);
    need(value <= config.limits[name] * 2, `${name}: ${value} is too big, split the ticket (limit ${config.limits[name] * 2})`);
  }
  ticket.doneWhen.forEach((item, index) => {
    const word = VAGUE.exec(item)?.[0];
    need(!word, `Done when ${index + 1}: "${word}" can't be checked. Say what a person sees or what a command prints.`);
  });
  return problems;
}
