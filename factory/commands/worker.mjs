import { git, redact, run, shorten, Stop } from "../lib/shell.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { buildersOf, leadOf } from "../lib/change.mjs";
import { independent } from "../lib/gate.mjs";
import { showLane, unfinishedChecker } from "../lib/lane.mjs";
import { countMatches, leakRules } from "../lib/rules.mjs";
import { buildingNow, historyOf, lockLedger, openNotes, readFlag, readLedger, record } from "../lib/ledger.mjs";
import { requireClean, saveProof } from "../lib/proof.mjs";
import { lastCheck } from "../lib/recheck.mjs";
import { failedSetup, runChecks, withTree } from "../lib/runner.mjs";
import { findPull, gh, pullBody, repoSlug } from "../lib/github.mjs";
import { blockerOf, branchOf, claimOf, mainRef, needId, open, openIds, openTicket, refresh, refuseIfStopped, show } from "../lib/context.mjs";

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
  if (parked) throw new Stop(`${id} is parked: ${parked.why}. Only Rex can reopen it.`);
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

function checkProblems(view) {
  return view.code.length ? view.code : runChecks(view.change, view.config, console.error);
}

function readClaim(cwd, id, events) {
  try {
    return claimOf(id, openTicket(cwd, id), events);
  } catch (error) {
    if (error instanceof Stop) return { id, touch: [], began: Infinity };
    throw error;
  }
}

function setUp(config, cwd) {
  const setup = failedSetup(config, cwd);
  if (setup) throw new Stop(`${config.setup} failed:\n${shorten(setup.output, 2000)}`);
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
    const others = openIds(cwd).filter((other) => other !== id && !historyOf(events, other).parked);
    const blocker = blockerOf(claimOf(id, before, events), others.map((other) => readClaim(cwd, other, events)));
    if (blocker) throw new Stop(`${id} waits for ${blocker.id}, which changes the same files. Start it once ${blocker.id} is merged or parked.`);
  };
  refuseUnlessFree();
  git(["checkout", "-q", "--detach", `origin/${branchOf(id)}`], { cwd });
  setUp(before.config, cwd);
  if (role !== "checker") lockLedger(cwd);
  refuseUnlessFree();
  const text = git(["show", `HEAD:tickets/${id}.md`], { cwd });
  const taken = { type: "take", ticket: id, role, by: me.name, session: me.session };
  if (role !== "checker") record(taken, cwd);
  const advice = role === "checker" ? `\n\n${startCheck(cwd, me, taken)}` : "";
  return `You are the ${role} for ${id}, working as ${me.name}.\n\n${text}${advice}`;
}

function runAgain(tree, view, me, follows, { command, expect, covers }) {
  const { cwd, change: { id } } = view;
  console.error(`running again: ${command}`);
  try {
    store(cwd, id, "evidence", view, { ...signature(view, me), covers, follows, ...commandEvidence(tree, id, { run: command, expect }, view) });
    record({ type: "evidence", ticket: id, by: me.name, covers }, cwd);
    return null;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    git(["reset", "-q", "--hard"], { cwd: tree });
    return `${command}\n  ${error.message.split("\n").slice(0, 2).join(" ")}`;
  }
}

function startCheck(cwd, me, taken) {
  const view = open({ cwd });
  const { fingerprint, ticket } = view.change;
  const { bounces, overrules } = view.proof;
  const { refusal, record: last, commit, commands } = lastCheck(view);
  record({ ...taken, fingerprint, follows: last?.name }, cwd);
  if (refusal) return `Do a full check, because ${refusal}.`;
  const failures = !commands.length ? [] : withTree(cwd, view.change.headSha, (tree) => {
    setUp(view.config, tree);
    return commands.map((entry) => ({ ...entry, why: runAgain(tree, view, me, last.name, entry) })).filter((entry) => entry.why);
  });
  const unproven = new Set([...failures.flatMap((entry) => entry.covers), ...confirmCurrent(cwd, view).missing.map((item) => item.result)]);
  const list = (title, items) => items.length > 0 && `${title}\n${items.map((item) => `- ${item}`).join("\n")}`;
  return [
    `This checks a fix. It builds on the whole check ${last.by} saved as ${last.name}. Commands run again and saved as your evidence: ${commands.length - failures.length} of ${commands.length}.`,
    list("First repeat each problem that was sent back:", bounces.map((item) => `${item.why}${overrules.some(({ clears }) => clears.includes(item.name)) ? " (Rex accepted this one)" : ""}`)),
    `Then read exactly what changed since that check, and follow the callers:\ngit diff ${commit} HEAD -- . ":(exclude)proof"`,
    list("These commands could not be saved as evidence again:", failures.map((entry) => entry.why)),
    list("These results still need proof by hand:", ticket.doneWhen.map((text, index) => `${index + 1}. ${text}`).filter((_, index) => unproven.has(index + 1))),
    "When in doubt, do a full check.",
  ].filter(Boolean).join("\n\n");
}

export function check({ cwd, args: [id] }) {
  refresh(cwd);
  const view = here(cwd, id);
  requireClean(cwd);
  const problems = checkProblems(view);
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
  const problems = checkProblems(view);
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
  record({ type: "submit", ticket: id, by: me.name, fingerprint: view.change.fingerprint }, cwd);
  const slug = repoSlug(cwd);
  if (!slug) return `${id} is submitted.`;
  const body = pullBody({ change: view.change, proof: view.proof, lane: view.lane, problems: view.missing, slug, builders: [me.name] });
  const pull = findPull(slug, branchOf(id));
  if (pull) gh(["pr", "edit", String(pull.number), "-R", slug, "--body-file", "-"], { input: body });
  const url = pull?.url ?? gh(["pr", "create", "-R", slug, "--draft", "--base", mainRef(cwd).replace("origin/", ""), "--head", branchOf(id), "--title", `${id}: ${view.change.ticket.title}`, "--body-file", "-"], { input: body });
  return `${id} is submitted as a draft pull request. It still needs proof and review.\n${url}`;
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

function pictureEvidence(flags) {
  if (!flags.note) throw new Stop('Add --note "what the picture shows".');
  return { kind: "picture", note: flags.note };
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
  const covers = parseCovers(flags.covers, view.change.ticket.doneWhen.length);
  const signed = { ...signature(view, me), covers };
  const shown = flags.picture ? pictureEvidence(flags) : commandEvidence(cwd, id, flags, view);
  store(cwd, id, "evidence", view, { ...signed, ...shown }, flags.picture);
  record({ type: "evidence", ticket: id, by: me.name, covers }, cwd);
  const left = confirmCurrent(cwd, view).missing.filter((item) => item.code === "evidence").map((item) => item.message);
  return left.length ? `Saved. Still missing:\n${left.map((item) => `  - ${item}`).join("\n")}` : "Saved. Every result has evidence.";
}

function lastTake(cwd, id, me) {
  return readLedger(cwd).findLast((event) => event.type === "take" && event.ticket === id && event.by === me.name && event.session === me.session);
}

function wholeCheck({ summary, tried }, view, taken) {
  if ((summary ?? "").trim().length < 20) throw new Stop('Add --summary "what you checked and why it holds".');
  if (!tried?.length || tried.some((item) => !item.trim())) throw new Stop('Add --tried "input you used to try to break it, and what happened", once per attempt.');
  if (taken?.role !== "checker") return { summary, tried };
  if (taken.fingerprint !== view.change.fingerprint) throw new Stop("Not saved. Take did not load this code for you. Run take again, so the script can tell you what to check.");
  return { summary, tried, ...(view.lane.name === "fast" && { role: "checker" }), ...(taken.follows && { follows: taken.follows }) };
}

export function review({ cwd, args: [id], flags }) {
  const { view, me } = openToJudge(cwd, id, "review");
  const checked = wholeCheck(flags, view, lastTake(cwd, id, me));
  const later = [...new Set((flags.later ?? []).map((text) => text.trim().replace(/\s+/g, " ")))];
  if (later.includes("")) throw new Stop("Not saved. A --later note is empty.");
  store(cwd, id, "review", view, { ...signature(view, me), ...checked, ...(later.length && { later }) });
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
  const taken = lastTake(cwd, id, me);
  const claimed = taken?.role === "checker" && view.lane.name === "fast" && (flags.summary !== undefined || flags.tried);
  const checked = claimed ? wholeCheck(flags, view, taken) : {};
  store(cwd, id, "bounce", view, { ...signature(view, me), role: taken?.role, ...checked, class: flags.class, why });
  record({ type: "bounce", ticket: id, by: me.name, fingerprint: view.change.fingerprint, mistakes: [{ class: flags.class, text: flags.why.slice(0, 160) }] }, cwd);
  const { bounces, parked } = historyOf(readLedger(cwd), id);
  if (bounces > view.config.limits.bounces) {
    if (!parked) record({ type: "park", ticket: id, by: "factory", why: `sent back ${bounces} times, last: ${flags.why}` }, cwd);
    return `${id} was sent back ${bounces} times, so it is parked for Rex.`;
  }
  const other = unfinishedChecker(open({ cwd }));
  return other ? `Saved. The ${other} finishes first, then ${id} goes back to the builder.` : `${id} goes back to the builder.`;
}

export function park({ cwd, args: [id], flags }) {
  if (!flags.why) throw new Stop('Add --why "what you tried and the one decision you need".');
  refresh(cwd);
  if (!openIds(cwd).includes(needId(id))) throw new Stop(`${id} is not an open ticket. Run: node factory/cli.mjs status`);
  record({ type: "park", ticket: id, by: whoAmI().name, why: flags.why }, cwd);
  return `${id} is parked for Rex. Stop working on it.`;
}
