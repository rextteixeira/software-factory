import { matchesAny } from "./glob.mjs";
import { ruleProblems } from "./rules.mjs";
import { existingTicketProblems, factoryOnly, needsFailingTest, protectedFile, TEMPLATE } from "./ticket.mjs";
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
  const { ticket, work, id } = change;
  const found = [];
  for (const { path, mode, after, status } of work) {
    if (!ORDINARY.includes(mode)) {
      found.push(problem("link", `${path} is a link or a nested repo, so its contents can't be checked.`, "Add a normal file."));
    } else if (after === null && !ASSET.test(path)) {
      found.push(problem("hidden-text", `${path} contains a hidden zero character, which switches the text checks off.`, "Remove it. Only pictures, fonts and similar files may be binary."));
    }
    const template = path === TEMPLATE;
    const listed = template ? ticket.touch.includes(path) : matchesAny(path, ticket.touch);
    if (!listed) {
      found.push(problem("scope", `${path} is not listed under touch.`, "Undo that change, or ask the lead for a ticket that covers it."));
    }
    if (protectedFile(path, config) && !ticket.gates) {
      found.push(problem("protected", `${path} is part of the factory's own rules.`, "Only a ticket with gates: yes may change it."));
    }
    if (template) {
      if (status !== "M") found.push(problem("scope", `${path} may only be edited.`, "Keep the existing template in place."));
    } else if (factoryOnly(path)) {
      found.push(problem("scope", `${path} is not part of ${id}'s ticket or proof.`, "Only the factory writes to these folders."));
    }
  }
  const total = work
    .filter((file) => !matchesAny(file.path, config.uncounted))
    .reduce((sum, file) => sum + file.changed, 0);
  const limit = ticket.lines ?? config.limits.lines;
  if (total > limit) {
    found.push(problem("size", `${total} changed lines, the limit is ${limit}.`, "Do less in this ticket and ask the lead to split the rest."));
  }
  return found;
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
  const textFiles = work.filter((file) => file.before !== null && file.after !== null);
  const found = ruleProblems(textFiles, book);
  for (const file of textFiles) {
    const before = lineCount(file.before);
    const after = lineCount(file.after);
    const counted = CODE_FILE.test(file.path) && !matchesAny(file.path, config.uncounted);
    if (counted && after > config.limits.fileLines && after > before) {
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
  return [...found, ...scopeRules(change, config), ...codeRules(change, config, book), ...builderRules(change)];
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

export function canReview(change, record) {
  const planned = record.session !== "none" && record.session === leadOf(change).session;
  return isKnown(record.by) && !planned && independent(record, buildersOf(change));
}

export function commitOf(change, record) {
  const path = `proof/${change.id}/${record.name}`;
  const touching = change.commits.filter((item) => item.paths.includes(path));
  const signed = touching.length === 1 && touching[0].name === record.by && touching[0].session === record.session;
  return signed ? touching[0].commit : null;
}

export function proofProblems(change, proof, lane, recheckProblem) {
  const { ticket, fingerprint } = change;
  if (!ticket) return [];
  const builders = buildersOf(change);
  const found = proof.broken.map((message) => problem("broken-proof", message));
  for (const record of [...proof.evidence, ...proof.lapsed, ...proof.reviews, ...proof.bounces, ...proof.overrules]) {
    if (!commitOf(change, record)) {
      found.push(problem("forged-proof", `${record.name} says ${record.by} made it, but its commit is not signed by that agent, or it was edited later.`, "Remove it and record the proof again with the factory command."));
    }
  }
  const current = (record) => isKnown(record.by) && record.fingerprint === fingerprint;
  const usable = (record) => current(record) && independent(record, builders);
  const evidence = proof.evidence.filter(usable);
  const stale = proof.evidence.some((record) => isKnown(record.by) && record.fingerprint !== fingerprint);
  const own = proof.evidence.some((record) => current(record) && !independent(record, builders));
  ticket.doneWhen.forEach((text, index) => {
    if (evidence.some((record) => record.covers.includes(index + 1))) return;
    const lapsed = proof.lapsed.find((record) => record.covers.includes(index + 1));
    const why = own ? " The builder can't prove its own work." : lapsed ? ` What the script repeated after a fix no longer counts, because ${lapsed.reason}.` : stale ? " Older evidence is for different code." : "";
    found.push({ ...problem("evidence", `No current evidence for "${text}".${why}`, `A verifier or checker runs: node factory/cli.mjs evidence ${change.id} --covers ${index + 1} ...`), result: index + 1 });
  });
  const approvals = proof.reviews.filter((record) => current(record) && canReview(change, record));
  const refusals = approvals.map((record) => (record.follows === undefined ? null : recheckProblem(record)));
  const reviews = approvals.filter((_, index) => refusals[index] === null);
  if (reviews.length === 0) {
    const [refusal] = refusals;
    const why = refusal ? `The review covers only a fix, and ${refusal}. A full check is needed.` : "No current review by an agent that did not build or plan it.";
    found.push(problem("review", why, `A reviewer or checker runs: node factory/cli.mjs review ${change.id} ...`));
  }
  const provenWithout = (reviewer) =>
    ticket.doneWhen.every((_, index) => evidence.some((record) => record.by !== reviewer && record.covers.includes(index + 1)));
  if (lane.name === "full" && reviews.length > 0 && !reviews.some((review) => provenWithout(review.by))) {
    found.push(problem("second-agent", "The full lane needs every result proven by a different agent than the one that reviewed it."));
  }
  const cleared = new Set(proof.overrules.filter((record) => record.fingerprint === fingerprint).flatMap((record) => record.clears));
  for (const bounce of proof.bounces.filter((record) => record.fingerprint === fingerprint)) {
    if (!cleared.has(bounce.name)) found.push({ ...problem("bounced", `${bounce.by} sent it back: ${bounce.why}`, "Fix the code. Only new code or Rex can clear this."), role: bounce.role });
  }
  return found;
}
