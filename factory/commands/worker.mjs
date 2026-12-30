import { git, redact, run, shorten, Stop } from "../lib/shell.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { buildersOf, leadOf } from "../lib/change.mjs";
import { independent } from "../lib/gate.mjs";
import { showLane, unfinishedChecker } from "../lib/lane.mjs";
import { countMatches, leakRules } from "../lib/rules.mjs";
import { buildingNow, historyOf, lockLedger, openNotes, PARKED, readFlag, readLedger, record } from "../lib/ledger.mjs";
import { requireClean, saveProof } from "../lib/proof.mjs";
import { failedSetup, runChecks } from "../lib/runner.mjs";
import { findPull, gh, pullBody, repoSlug } from "../lib/github.mjs";
import { blockerOf, branchOf, claimOf, mainRef, needId, open, openIds, openTicket, refresh, refuseIfStopped, shareFiles, show } from "../lib/context.mjs";

const NIGHT_IS_OVER_MS = 2 * 60 * 60 * 1000;
const VERBS = { verifier: "prove", reviewer: "review", checker: "check" };
const ROLES = ["builder", ...Object.keys(VERBS)];

function requireWorktree(cwd) {
  const [own, shared] = git(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], { cwd }).split("\n");
  if (own === shared) {
    throw new Stop("This is the main folder. Work happens in a separate worktree so agents can't overwrite each other. In T3 Code, start the agent with isolation: worktree.");
  }
}

function refuseIfParked(cwd, id) {
  const { parked } = historyOf(readLedger(cwd), id);
  if (parked) throw new Stop(`${id} is ${PARKED[parked.type]}: ${parked.why}. Only Rex can reopen it.`);
}

function here(cwd, id) {
  const view = open({ cwd });
  if (view.change.id !== needId(id)) throw new Stop(`This folder holds ${view.change.id ?? "no ticket"}. Run: node factory/cli.mjs take ${id} --as <role>`);
  return view;
}

function requireIndependent(view, me, what) {
  const builders = buildersOf(view.change);
  if (!builders.length) throw new Stop("Nothing has been built yet.");
  if (!independent({ by: me.name, session: me.session }, builders)) {
    throw new Stop(`${me.name} built this, so it can't ${what} it. The lead picks another agent.`);
  }
}

function openToJudge(cwd, id, what) {
  const parkedByLimit = historyOf(readLedger(cwd), needId(id)).parked?.by === "factory";
  if (what !== "judge" || !parkedByLimit) refuseIfParked(cwd, id);
  requireWorktree(cwd);
  requireClean(cwd);
  const view = here(cwd, id);
  const me = whoAmI();
  requireIndependent(view, me, what);
  const lead = leadOf(view.change);
  if (what === "review" && me.session !== "none" && lead.session === me.session) {
    throw new Stop("You planned this ticket, so you can't review it. The lead starts a fresh thread for that.");
  }
  return { view, me };
}

export function signature(view, me) {
  return { by: me.name, session: me.session, fingerprint: view.change.fingerprint, at: new Date().toISOString() };
}

function checkProblems(cwd, id, view) {
  if (view.warning) console.error(view.warning);
  const problems = [...view.code, ...takenFiles(cwd, id, view)];
  return problems.length ? problems : runChecks(view.change, view.config, console.error);
}

function readClaim(cwd, id, events) {
  try {
    return claimOf(id, openTicket(cwd, id), events);
  } catch (error) {
    if (error instanceof Stop) return { id, touch: [], added: [], began: Infinity };
    throw error;
  }
}

function otherClaims(cwd, id, events) {
  const others = openIds(cwd).filter((other) => other !== id && !historyOf(events, other).parked);
  return others.map((other) => readClaim(cwd, other, events));
}

function takenFiles(cwd, id, view) {
  const { added } = view.change;
  if (!added.length) return [];
  const events = readLedger(cwd);
  const held = events.findLast((event) => event.type === "submit" && event.ticket === id)?.added ?? [];
  const claims = otherClaims(cwd, id, events);
  return added.flatMap(({ path }) => {
    const claim = { ...claimOf(id, view, events), touch: [], added: [path] };
    const other = held.includes(path) ? blockerOf(claim, claims) : claims.find((item) => shareFiles(claim, item));
    return other ? [{ code: "scope", message: `${path} can't be added, because ${other.id} changes it too.`, fix: `Leave it out, or park this ticket until ${other.id} is merged.` }] : [];
  });
}

export function take({ cwd, args: [id], flags }) {
  needId(id);
  const role = flags.as;
  if (!ROLES.includes(role)) throw new Stop(`Add --as with one of ${ROLES.join(", ")}.`);
  refuseIfStopped(cwd);
  refuseIfParked(cwd, id);
  requireWorktree(cwd);
  if (git(["status", "--porcelain"], { cwd })) throw new Stop("This worktree has uncommitted files. Commit or remove them first.");
  refresh(cwd);
  const before = openTicket(cwd, id);
  const me = whoAmI();
  const refuseUnlessFree = () => {
    refuseIfStopped(cwd);
    refuseIfParked(cwd, id);
    if (role === "checker" && before.lane.name === "full") throw new Stop(`${id} is in the ${showLane(before.lane)}. It needs a verifier and a reviewer, not one checker.`);
    if (role !== "builder") return requireIndependent(before, me, VERBS[role]);
    const night = readFlag("night", cwd);
    const late = night ? Date.now() - Date.parse(night.until) : -1;
    if (late > 0 && late < NIGHT_IS_OVER_MS) throw new Stop("The night shift is over, so nothing new starts. Run: node factory/cli.mjs report");
    const events = readLedger(cwd);
    const { taken } = historyOf(events, id);
    if (taken && taken.session !== me.session && !flags.replace) {
      throw new Stop(`Another builder has had ${id} since ${new Date(taken.at).toLocaleTimeString()}. If it was cancelled, take it over with --replace.`);
    }
    const busy = buildingNow(events).filter((other) => other !== id);
    if (busy.length >= before.config.limits.parallel) throw new Stop(`${busy.join(", ")} are already being built. The limit is ${before.config.limits.parallel} at once.`);
    const blocker = blockerOf(claimOf(id, before, events), otherClaims(cwd, id, events));
    if (blocker) throw new Stop(`${id} waits for ${blocker.id}, which changes the same files. Start it once ${blocker.id} is merged or parked.`);
  };
  refuseUnlessFree();
  git(["checkout", "-q", "--detach", `origin/${branchOf(id)}`], { cwd });
  const setup = failedSetup(before.config, cwd);
  if (setup) throw new Stop(`${before.config.setup} failed:\n${shorten(setup.output, 2000)}`);
  lockLedger(cwd);
  refuseUnlessFree();
  record({ type: "take", ticket: id, role, by: me.name, session: me.session }, cwd);
  const text = git(["show", `HEAD:tickets/${id}.md`], { cwd });
  return `You are the ${role} for ${id}, working as ${me.name}.\n\n${text}`;
}

export function check({ cwd, args: [id] }) {
  refresh(cwd);
  const view = here(cwd, id);
  requireClean(cwd);
  const problems = checkProblems(cwd, id, view);
  if (problems.length) throw new Stop(`Not ready:\n${show(problems)}`);
  return `${id} passes every check. Next: node factory/cli.mjs submit ${id}`;
}

export function submit({ cwd, args: [id] }) {
  refuseIfStopped(cwd);
  refuseIfParked(cwd, needId(id));
  requireWorktree(cwd);
  if (git(["status", "--porcelain"], { cwd })) throw new Stop("Commit your work first. Uncommitted or untracked files are not part of the change.");
  refresh(cwd);
  const view = here(cwd, id);
  const me = whoAmI();
  const added = view.change.added.map((item) => item.path);
  let problems = checkProblems(cwd, id, view);
  if (!problems.length && added.length) {
    lockLedger(cwd);
    refresh(cwd);
    problems = takenFiles(cwd, id, view);
  }
  if (problems.length) {
    const mistakes = problems.map((item) => ({ class: item.code, text: item.message.slice(0, 160) }));
    record({ type: "submit-failed", ticket: id, by: me.name, mistakes }, cwd);
    const { failedSubmits } = historyOf(readLedger(cwd), id);
    const { tries } = view.config.limits;
    if (failedSubmits >= tries) {
      record({ type: "park", ticket: id, by: "factory", why: `${tries} submits failed, last problem: ${problems[0].message}` }, cwd);
      throw new Stop(`Attempt ${failedSubmits} of ${tries} failed, so ${id} is parked for Rex. Stop here.\n${show(problems)}`);
    }
    throw new Stop(`Attempt ${failedSubmits} of ${tries} failed:\n${show(problems)}`);
  }
  git(["push", "-q", "origin", `HEAD:refs/heads/${branchOf(id)}`], { cwd });
  record({ type: "submit", ticket: id, by: me.name, fingerprint: view.change.fingerprint, ...(added.length && { added }) }, cwd);
  const slug = repoSlug(cwd);
  if (!slug) return `${id} is submitted.`;
  const body = pullBody({ change: view.change, proof: view.proof, lane: view.lane, warning: view.warning, problems: view.missing, slug, builders: [me.name] });
  const pull = findPull(slug, branchOf(id));
  if (pull) gh(["pr", "edit", String(pull.number), "-R", slug, "--body-file", "-"], { input: body });
  const url = pull?.url ?? gh(["pr", "create", "-R", slug, "--draft", "--base", mainRef(cwd).replace("origin/", ""), "--head", branchOf(id), "--title", `${id}: ${view.change.ticket.title}`, "--body-file", "-"], { input: body });
  return `${id} is submitted as a draft pull request. It still needs an independent check.\n${url}`;
}

function parseCovers(value, count) {
  const covers = String(value ?? "").split(",").map((item) => Number(item.trim()));
  if (!covers.every((item) => Number.isInteger(item) && item >= 1 && item <= count)) {
    throw new Stop(`--covers takes numbers from the Done when list, 1 to ${count}.`);
  }
  return covers;
}

export function store(cwd, id, type, view, entry, picture) {
  const hit = leakRules(view.book).find((rule) => countMatches(rule, JSON.stringify(entry)) > 0);
  if (hit) throw new Stop(`Not saved, because it contains something the ${hit.id} rule blocks. ${hit.fix}`);
  const room = view.config.limits.proofMegabytes * 1024 * 1024 - view.proof.bytes;
  saveProof({ cwd, id, type, branch: branchOf(id), entry, picture, room });
}

function confirmCurrent(cwd, view) {
  const now = open({ cwd });
  if (now.change.fingerprint !== view.change.fingerprint) {
    throw new Stop("Saved, but the code changed while you worked, so this does not count. Run take again and check the new code.");
  }
  return now;
}

function commandEvidence(cwd, id, flags, view) {
  if (!flags.run || !flags.expect?.length) throw new Stop('Use --run "command" with --expect "text it must print", or --picture file --note "what it shows".');
  const echoed = flags.expect.find((item) => flags.run.includes(item));
  if (echoed) throw new Stop(`Not saved as evidence. "${echoed}" is already in the command, so printing it proves nothing. Expect text only the app can produce.`);
  const tied = flags.expect.find((item) => redact(item, cwd) !== item);
  if (tied) throw new Stop(`Not saved as evidence. "${tied}" contains a folder that only exists on this Mac. Expect text that is the same everywhere.`);
  const result = run(flags.run, { cwd, minutes: view.config.limits.commandMinutes });
  const missing = flags.expect.find((item) => !result.output.includes(item));
  if (result.exit !== 0 || missing) {
    const what = result.exit !== 0 ? `It exited with ${result.exit}` : `It did not print: ${missing}`;
    throw new Stop(`Not saved as evidence. ${what}.\n${shorten(result.output, 2500)}\n\nIf the app is wrong, run: node factory/cli.mjs bounce ${id} --class <short-name> --why "..." --repro "command"`);
  }
  requireClean(cwd);
  const kept = shorten(redact(result.output, cwd));
  const cutLines = result.output.split("\n").filter((line) => flags.expect.some((item) => line.includes(item)) && !kept.includes(redact(line, cwd)));
  const output = cutLines.length ? `${kept}\n[expected lines]\n${redact(cutLines.join("\n"), cwd)}` : kept;
  const local = flags.local ? { local: flags.local } : {};
  return { kind: "command", command: flags.run, expect: flags.expect, exit: 0, seconds: result.seconds, output, ...local };
}

export function evidence({ cwd, args: [id], flags }) {
  const { view, me } = openToJudge(cwd, id, "prove");
  if (flags.picture && !flags.note) throw new Stop('Add --note "what the picture shows".');
  const covers = parseCovers(flags.covers, view.change.ticket.doneWhen.length);
  const signed = { ...signature(view, me), covers };
  const shown = flags.picture ? { kind: "picture", note: flags.note } : commandEvidence(cwd, id, flags, view);
  store(cwd, id, "evidence", view, { ...signed, ...shown }, flags.picture);
  record({ type: "evidence", ticket: id, by: me.name, covers }, cwd);
  const left = confirmCurrent(cwd, view).missing.filter((item) => item.code === "evidence").map((item) => item.message);
  return left.length ? `Saved. Still missing:\n${left.map((item) => `  - ${item}`).join("\n")}` : `Saved.${view.lane.name === "full" ? " Every result has evidence." : ""}`;
}

export function review({ cwd, args: [id], flags }) {
  const { view, me } = openToJudge(cwd, id, "review");
  if ((flags.summary ?? "").trim().length < 20) throw new Stop('Add --summary "what you checked and why it holds".');
  if (!flags.tried?.length) throw new Stop('Add --tried "input you used to try to break it, and what happened", once per attempt.');
  const later = [...new Set((flags.later ?? []).map((text) => text.trim().replace(/\s+/g, " ")))];
  if (later.includes("")) throw new Stop("Not saved. A --later note is empty.");
  store(cwd, id, "review", view, { ...signature(view, me), summary: flags.summary, tried: flags.tried, ...(later.length && { later }) });
  const known = openNotes(readLedger(cwd)).filter((note) => note.ticket === id).map((note) => note.text);
  record({ type: "review", ticket: id, by: me.name, later: later.filter((text) => !known.includes(text)) }, cwd);
  confirmCurrent(cwd, view);
  return `Review saved for ${id}.${later.length ? ` Left for later: ${later.length}.` : ""}`;
}

export function bounce({ cwd, args: [id], flags }) {
  const { view, me } = openToJudge(cwd, id, "judge");
  if (!flags.why || !flags.repro || !/^[a-z][a-z0-9-]+$/.test(flags.class ?? "")) {
    throw new Stop('Use --class short-name --why "what goes wrong" --repro "command or input that shows it". A problem you can\'t reproduce does not block.');
  }
  const why = `${flags.why} Shown by: ${flags.repro}`;
  const taken = readLedger(cwd).findLast((event) => event.type === "take" && event.ticket === id && event.by === me.name && event.session === me.session);
  store(cwd, id, "bounce", view, { ...signature(view, me), role: taken?.role, class: flags.class, why });
  record({ type: "bounce", ticket: id, by: me.name, fingerprint: view.change.fingerprint, mistakes: [{ class: flags.class, text: flags.why.slice(0, 160) }] }, cwd);
  const { bounces, parked } = historyOf(readLedger(cwd), id);
  if (bounces > view.config.limits.bounces) {
    if (!parked) record({ type: "park", ticket: id, by: "factory", why: `sent back ${bounces} times, last: ${flags.why}` }, cwd);
    return `${id} was sent back ${bounces} times, so it is parked for Rex.`;
  }
  const other = unfinishedChecker(open({ cwd }));
  return other ? `Saved. The ${other} finishes first, then ${id} goes back to the builder.` : `${id} goes back to the builder.`;
}

function leave(type, needed, { cwd, args: [id], flags }) {
  if (!flags.why) throw new Stop(`Add --why "${needed}".`);
  refresh(cwd);
  if (!openIds(cwd).includes(needId(id))) throw new Stop(`${id} is not an open ticket. Run: node factory/cli.mjs status`);
  record({ type, ticket: id, by: whoAmI().name, why: flags.why }, cwd);
  return id;
}

export const park = (input) => `${leave("park", "what you tried and the one decision you need", input)} is parked for Rex. Stop working on it.`;

export const close = (input) => `${leave("close", "why nobody needs it", input)} is closed and its files are free. Its branch stays, and unpark brings it back.`;
