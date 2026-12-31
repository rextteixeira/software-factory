import { matchesAny } from "./glob.mjs";
import { changesFactoryPart } from "./guide.mjs";
import { restoredWork } from "./reversal.mjs";
import { countMatches, leakRules, ruleProblems } from "./rules.mjs";
import { existingTicketProblems, factoryOnly, listed, needsFailingTest, protectedFile, TEMPLATE } from "./ticket.mjs";
import { buildersOf, changedTests, leadOf } from "./change.mjs";
import { AGENTS } from "./agent.mjs";

const TEST_LINE = /\b(assert|expect)\b|\.should\b|\b(test|it)\s*\(/;
const CODE_FILE = /\.(m?[jt]sx?|cjs|py|go|rs|rb|java|swift|kt|css|vue|svelte)$/;

const ASSET = /\.(png|jpe?g|webp|gif|ico|avif|woff2?|ttf|otf|pdf|mp3|mp4|wav|webm|zip|gz|xlsx|docx|sqlite)$/i;
const ORDINARY = ["100644", "100755", "000000"];

const problem = (code, message, fix = "") => ({ code, message, fix });
const isKnown = (name) => AGENTS.includes(name) || name === "rex";
const lineCount = (text) => (text === "" ? 0 : text.replace(/\n$/, "").split("\n").length);
const trimmedLines = (text) => text.split("\n").map((line) => line.trim());

function ticketRules(change, config) {
  if (change.tickets.length !== 1) {
    return [problem("ticket", `Found ${change.tickets.length} new tickets in this change.`, "Every change starts from exactly one ticket. Run: node factory/cli.mjs new <draft.md>")];
  }
  const found = existingTicketProblems(change.ticket, config).map((message) => problem("ticket", message));
  if (change.ticket?.id !== change.id) found.push(problem("ticket", "The ticket id and its file name differ."));
  const touching = change.commits.filter((item) => item.paths.includes(change.ticketFile.path));
  const first = change.commits.find((item) => item.commit === change.firstCommit);
  if (touching.length !== 1 || touching[0].commit !== change.firstCommit || first.paths.length !== 1) {
    found.push(problem("ticket-edited", "The ticket changed after work began, or was not the first commit.", "Tickets are fixed once work starts. Ask the lead for a new ticket."));
  }
  if (!isKnown(leadOf(change).name)) {
    found.push(problem("ticket", "The ticket was not created by the factory.", "Run: node factory/cli.mjs new <draft.md>"));
  }
  return found;
}

function scopeRules(change, config) {
  const { ticket, work, id, added } = change;
  const found = [];
  for (const file of work) {
    const { path, mode, after, status } = file;
    if (!ORDINARY.includes(mode)) {
      found.push(problem("link", `${path} is a link or a nested repo, so its contents can't be checked.`, "Add a normal file."));
    } else if (after === null && !ASSET.test(path)) {
      found.push(problem("hidden-text", `${path} contains a hidden zero character, which switches the text checks off.`, "Remove it. Only pictures, fonts and similar files may be binary."));
    }
    const template = path === TEMPLATE;
    if (!listed(path, ticket.touch) && !added.some((item) => item.path === path)) {
      const fix = template || factoryOnly(path) ? "Undo that change." : `Undo that change. If this ticket needs it, commit the reason: git commit --allow-empty -m "Add a file" --trailer 'Factory-Adds: ${path.replaceAll("'", "'\\''")} because ...'`;
      found.push(problem("scope", `${path} is not listed under touch.`, fix));
    }
    if (protectedFile(path, config) && !ticket.gates) {
      found.push(problem("protected", `${path} is part of the factory's own rules.`, "Only a ticket with gates: yes may change it."));
    } else if (changesFactoryPart(file) && !ticket.gates) {
      found.push(problem("protected", `${path} has a part that belongs to the factory, and this changes, moves, hides or removes it.`, "Put that part back exactly where it was. If you only added notes above it, move them below, or keep them to plain text and closed ``` blocks indented by at most three spaces, with an empty line before the part. To mention @AGENTS.md, put it in backticks that open and close on the same line. Only a ticket with gates: yes may do more."));
    }
    if (template) {
      if (status !== "M") found.push(problem("scope", `${path} may only be edited.`, "Keep the existing template in place."));
    } else if (factoryOnly(path)) {
      found.push(problem("scope", `${path} is not part of ${id}'s ticket or proof.`, "Only the factory writes to these folders."));
    }
  }
  return found;
}

export function sizeWarning({ ticket, work }, config) {
  const total = work
    .filter((file) => !matchesAny(file.path, config.uncounted))
    .reduce((sum, file) => sum + file.changed, 0);
  const limit = ticket?.lines ?? config.limits.lines;
  return total > limit ? `Warning: ${total} changed lines, the limit is ${limit}. This does not block the ticket.` : null;
}

function weakenedTests(textFiles, work, config) {
  const isTest = (file) => matchesAny(file.path, config.tests);
  const kept = new Set(work.filter(isTest).flatMap((file) => trimmedLines(file.after ?? "")));
  const found = [];
  for (const file of textFiles.filter((item) => item.status !== "A" && isTest(item))) {
    const lost = trimmedLines(file.before).find((line) => TEST_LINE.test(line) && !kept.has(line));
    if (lost) found.push(problem("weakened-test", `${file.path} lost: ${lost.slice(0, 90)}`, "Put the old check back. Changing one needs a ticket with changes_tests: yes."));
  }
  return found;
}

function scriptsIn(source) {
  try {
    return JSON.stringify(JSON.parse(source).scripts ?? {});
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function codeRules(change, config, book) {
  const { ticket, work } = change;
  const { restored, leaks } = restoredWork(change, book);
  const textFiles = work.filter((file) => file.before !== null && file.after !== null).map((file) => ({ ...file, restored: restored.includes(file.path) }));
  const found = [...ruleProblems(textFiles, book), ...leaks];
  for (const file of textFiles) {
    const before = lineCount(file.before);
    const after = lineCount(file.after);
    const counted = CODE_FILE.test(file.path) && !matchesAny(file.path, config.uncounted);
    if (counted && !file.restored && after > config.limits.fileLines && after > before) {
      found.push(problem("huge-file", `${file.path} grew to ${after} lines.`, `Split it. ${config.limits.fileLines} lines is the most a file may have.`));
    }
  }
  if (!ticket.changesTests) found.push(...weakenedTests(textFiles, work, config));
  const manifest = work.find((file) => file.path === "package.json" && file.before && file.after);
  if (manifest && !ticket.gates) {
    const after = scriptsIn(manifest.after);
    if (after === null) found.push(problem("scripts", "package.json is not valid JSON.", "Fix the file. Nothing can run without it."));
    else if (after !== scriptsIn(manifest.before)) {
      found.push(problem("scripts", "package.json scripts changed.", "Scripts decide what a check runs, so changing them needs gates: yes."));
    }
  }
  if (needsFailingTest(ticket) && changedTests(change, config).length === 0) {
    found.push(problem("no-test", "No test was added or changed.", "Add a test that fails without this change."));
  }
  if (ticket.kind === "feature" && !work.some((file) => file.path.startsWith(`${config.featureMap}/`))) {
    found.push(problem("feature-map", "The feature map was not updated.", `Describe how a user reaches the feature in ${config.featureMap}/.`));
  }
  return found;
}

export function staticProblems(change, config, book) {
  const found = ticketRules(change, config);
  if (!change.ticket) return found;
  if (change.work.length === 0) return [...found, problem("empty", "Nothing has been built yet.")];
  return [...found, ...scopeRules(change, config), ...codeRules(change, config, book), ...reasonLeaks(change, book), ...builderRules(change)];
}

function reasonLeaks({ commits }, book) {
  const leaked = ({ adds }) => leakRules(book).find((rule) => countMatches(rule, adds.join("\n")) > 0);
  const oldest = commits.findLast(leaked);
  if (!oldest) return [];
  const { id, fix } = leaked(oldest);
  const short = oldest.commit.slice(0, 12);
  return [problem(id, `A Factory-Adds line in commit ${short} contains something this rule blocks.`, `A newer commit would still publish it, so take that commit apart: git reset --soft ${short}^ keeps your files. Then commit again, with every Factory-Adds line you still need, and merge main again if you had merged it since. ${fix}`)];
}

function builderRules(change) {
  const lead = leadOf(change);
  const found = [];
  for (const item of buildersOf(change)) {
    const short = item.commit.slice(0, 8);
    if (!isKnown(item.name)) {
      found.push(problem("unsigned", `Commit ${short} does not say who built it.`, "The commit hook adds this. It is missing when a commit skips the hooks."));
    } else if (item.name !== "rex" && item.session !== "none" && item.session === lead.session) {
      found.push(problem("lead-built", `Commit ${short} was written by the lead.`, "The lead never writes the code. Give the ticket to a builder in its own thread."));
    }
  }
  return found;
}

export function independent(record, builders) {
  return !builders.some(
    (item) => item.name === record.by || (record.session !== "none" && item.session === record.session),
  );
}

function signedByItsAuthor(change, record) {
  const path = `proof/${change.id}/${record.name}`;
  const touching = change.commits.filter((item) => item.paths.includes(path));
  return touching.length === 1 && touching[0].name === record.by && touching[0].session === record.session;
}

export function proofProblems(change, proof, lane) {
  const { ticket, fingerprint } = change;
  if (!ticket) return [];
  const builders = buildersOf(change);
  const lead = leadOf(change);
  const found = proof.broken.map((message) => problem("broken-proof", message));
  for (const record of [...proof.evidence, ...proof.reviews, ...proof.bounces, ...proof.overrules]) {
    if (!signedByItsAuthor(change, record)) {
      found.push(problem("forged-proof", `${record.name} says ${record.by} made it, but its commit is not signed by that agent, or it was edited later.`, "Remove it and record the proof again with the factory command."));
    }
  }
  const usable = (record) => isKnown(record.by) && record.fingerprint === fingerprint && independent(record, builders);
  const isOld = (record) => isKnown(record.by) && record.fingerprint !== fingerprint;
  const reviews = proof.reviews.filter((record) => usable(record) && (record.session === "none" || record.session !== lead.session));
  if (lane.name === "full") {
    const evidence = proof.evidence.filter(usable);
    const why = proof.evidence.some(isOld) ? " Older evidence is for different code." : "";
    const unproven = (records) => ticket.doneWhen.map((_, index) => index + 1).filter((number) => !records.some((record) => record.covers.includes(number)));
    for (const number of unproven(evidence)) {
      found.push(problem("evidence", `No current evidence for "${ticket.doneWhen[number - 1]}".${why}`, `A verifier runs: node factory/cli.mjs evidence ${change.id} --covers ${number} ...`));
    }
    if (reviews.length > 0 && reviews.every((review) => unproven(evidence.filter((record) => record.by !== review.by)).length > 0)) {
      found.push(problem("second-agent", "The full lane needs every result proven by a different agent than the one that reviewed it."));
    }
  }
  if (reviews.length === 0) {
    const why = proof.reviews.some(isOld) ? " The older review is for different code." : "";
    found.push(problem("review", `No current review by an agent that did not build or plan it.${why}`, `A reviewer or checker runs: node factory/cli.mjs review ${change.id} ...`));
  }
  const cleared = new Set(proof.overrules.filter((record) => record.fingerprint === fingerprint).flatMap((record) => record.clears));
  for (const bounce of proof.bounces.filter((record) => record.fingerprint === fingerprint)) {
    if (!cleared.has(bounce.name)) found.push({ ...problem("bounced", `${bounce.by} sent it back: ${bounce.why}`, "Fix the code. Only new code or Rex can clear this."), role: bounce.role });
  }
  return found;
}
