import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { git, Stop } from "../lib/shell.mjs";
import { readConfig, readRules } from "../lib/config.mjs";
import { parseTicket, TICKET_HEADER, ticketProblems } from "../lib/ticket.mjs";
import { ruleProblems } from "../lib/rules.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { buildersOf } from "../lib/change.mjs";
import { historyOf, lockLedger, openNotes, PARKED, readFlag, readLedger, record, showNotes, stateFolder, writeFlag } from "../lib/ledger.mjs";
import { behindMain, blockerOf, branchOf, claimOf, conflictsWithMain, mainRef, mergedIds, needId, openIds, openTicket, refresh, refuseIfStopped, show, showLines } from "../lib/context.mjs";
import { findPull, gh, pullBody, pullChecks, repoSlug } from "../lib/github.mjs";
import { builderFor, lastLook, pickAgent } from "../lib/routing.mjs";
import { timing } from "../lib/timing.mjs";
import { showLane, unfinishedChecker } from "../lib/lane.mjs";
import { withTree } from "../lib/runner.mjs";
import { signature, store } from "./worker.mjs";

function nextId(cwd, events) {
  const known = events.map((event) => event.ticket).filter((id) => /^T-\d+$/.test(id ?? ""));
  const used = [...openIds(cwd), ...mergedIds(cwd), ...known].map((id) => Number(id.slice(2)));
  return `T-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
}

export function newTicket({ cwd, args: [draft] }) {
  if (!draft) throw new Stop("Give the draft file: node factory/cli.mjs new <draft.md>");
  refuseIfStopped(cwd);
  refresh(cwd);
  const base = mainRef(cwd);
  if (!existsSync(draft)) throw new Stop(`There is no file at ${draft}.`);
  const source = readFileSync(draft, "utf8").replaceAll("\r\n", "\n");
  return createTicket(cwd, base, source);
}

export function createTicket(cwd, base, source) {
  const events = readLedger(cwd);
  const id = nextId(cwd, events);
  const config = readConfig(cwd, base);
  const draftText = source.replace(TICKET_HEADER, (_, header) => {
    const fields = header.replace(/^(id|minutes):.*\n/gm, "");
    return `---\nid: ${id}\n${fields}---`;
  });
  const ticket = parseTicket(draftText);
  const leaks = ruleProblems([{ path: `tickets/${id}.md`, before: "", after: draftText }], readRules(cwd, base));
  const problems = [...ticketProblems(ticket, config), ...leaks.map((item) => `${item.message} ${item.fix}`)];
  if (problems.length) throw new Stop(`This ticket isn't ready:\n${showLines(problems)}`);
  const pick = builderFor(ticket, config, events);
  const builder = ticket.namedBuilder || pick.agent;
  if (builder !== pick.agent && !ticket.builderWhy) {
    throw new Stop(`The factory picked ${pick.agent} for ${pick.why}. Add builder_why: to explain choosing ${builder}.`);
  }
  const text = draftText.replace(TICKET_HEADER, (original, header) => {
    if (ticket.namedBuilder) return original;
    if (ticket.namedBuilder === "") return original.replace(/^builder:[^\S\n]*$/gm, `builder: ${builder}`);
    return `---\n${header}builder: ${builder}\n---`;
  });
  const index = join(stateFolder(cwd), `index-${process.pid}`);
  const blob = git(["hash-object", "-w", "--stdin"], { cwd, input: text });
  git(["read-tree", base], { cwd, index });
  git(["update-index", "--add", "--cacheinfo", `100644,${blob},tickets/${id}.md`], { cwd, index });
  const tree = git(["write-tree"], { cwd, index });
  rmSync(index, { force: true });
  const lead = whoAmI();
  const message = `${id}: ${ticket.title}\n\nFactory-Lead: ${lead.name} ${lead.session}\n`;
  const commit = git(["commit-tree", tree, "-p", base], { cwd, input: message });
  const target = `refs/heads/${branchOf(id)}`;
  git(["push", "-q", `--force-with-lease=${target}:`, "origin", `${commit}:${target}`], { cwd });
  record({ type: "new", ticket: id, by: lead.name, builder, title: ticket.title }, cwd);
  const why = builder === pick.agent ? pick.why : ticket.builderWhy;
  return `Created ${id} "${ticket.title}" on branch ${branchOf(id)}.\nBuilder: ${builder} (${why}).\nNext: node factory/cli.mjs brief ${id}`;
}

export function progress(started, lookInAfterMinutes) {
  if (!started) return "not started";
  const minutes = Math.round((Date.now() - Date.parse(started)) / 60_000);
  return `started ${minutes} min ago${minutes > lookInAfterMinutes ? ", worth a look" : ""}`;
}

function currentPull(slug, id, headSha) {
  const pull = findPull(slug, branchOf(id));
  if (pull && pull.headRefOid !== headSha) throw new Stop(`${id} has a different commit on GitHub than on its ticket branch. ${pull.url}`);
  return pull;
}

function finishedStep(slug, pull, change) {
  const { id } = change;
  if (!behindMain(change)) return pullChecks(slug, pull, branchOf(id));
  const conflict = conflictsWithMain(change);
  if (conflict) return { next: "builder", detail: conflict };
  return { next: "lead", updatePull: pull.number, detail: `Branch is behind main. Run: node factory/cli.mjs update ${id}` };
}

export function describe(cwd, id, view, events, fetchError) {
  const { ticket, work, fingerprint } = view.change;
  const { parked, taken, finished } = historyOf(events, id);
  const info = { ...claimOf(id, view, events), title: ticket?.title ?? "unreadable ticket", lane: view.lane };
  const row = (state, next, detail) => ({ ...info, state, next, detail });
  if (parked) return row(PARKED[parked.type], "rex", parked.why);
  const elapsed = progress(taken?.at, view.config.lookInAfterMinutes);
  const withProgress = (reason) => taken ? `${reason} — ${elapsed}` : reason;
  if (work.length === 0) return row("to build", "builder", elapsed);
  if (view.code.length) return row("failing checks", "builder", withProgress(view.code[0].message));
  const codes = view.missing.map((item) => item.code);
  const checker = (role) => (view.lane.name === "fast" ? "checker" : role);
  if (codes.includes("bounced")) {
    const reason = view.missing[codes.indexOf("bounced")].message;
    const other = unfinishedChecker(view);
    return other ? row("sent back", other, `${reason} The ${other} finishes first.`) : row("sent back", "builder", withProgress(reason));
  }
  if (codes.includes("evidence") || codes.includes("broken-proof")) return row("needs proof", checker("verifier"), view.missing[0].message);
  if (codes.includes("forged-proof")) return row("bad proof", "rex", view.missing[codes.indexOf("forged-proof")].message);
  if (codes.includes("second-agent")) return row("needs proof", "verifier", view.missing[codes.indexOf("second-agent")].message);
  if (codes.includes("review")) return row("needs review", checker("reviewer"), view.missing[codes.indexOf("review")].message);
  if (finished?.fingerprint === fingerprint) {
    if (fetchError) return row("proven", "lead", fetchError);
    const slug = repoSlug(cwd);
    if (!slug) return row("proven", "rex", "ready to merge");
    try {
      const pull = currentPull(slug, id, view.change.headSha);
      if (!pull) return row("proven", "lead", "No open pull request on GitHub.");
      if (pull.isDraft) return row("proven", "lead", `The pull request is still a draft. Run: node factory/cli.mjs finish ${id}`);
      if (pull.url === finished.url) {
        const step = finishedStep(slug, pull, view.change);
        if (step.next === "builder") return row("proven", step.next, withProgress(step.detail));
        return { ...info, state: "proven", ...step };
      }
    } catch (error) {
      return row("proven", "lead", `Cannot verify GitHub checks: ${error.message}`);
    }
  }
  return row("proven", "lead", `Not finished. Run: node factory/cli.mjs finish ${id}`);
}

export function allTickets(cwd, { fetchError, known, events = readLedger(cwd) } = {}) {
  const rows = openIds(cwd).map((id) => {
    if (known?.id === id) return known;
    try {
      const view = openTicket(cwd, id);
      return { ...describe(cwd, id, view, events, fetchError), view };
    } catch (error) {
      return { id, title: "this ticket can't be read", lane: { name: "full" }, state: "failing checks", next: "builder", detail: error.message };
    }
  });
  const active = rows.find((row) => row.mergePull || row.next === "github");
  const behind = rows.filter((row) => row.updatePull).sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
  const first = active ?? behind[0];
  const claims = rows.filter((row) => row.touch && row.state !== "parked");
  return rows.map((row) => {
    const blocker = row.touch && row.next === "builder" && blockerOf(row, claims);
    if (blocker) {
      const reason = row.state === "to build" ? "" : ` ${row.detail}`;
      return { ...row, next: "waiting", waitsFor: blocker.id, detail: `Waiting for ${blocker.id}, which changes the same files.${reason}` };
    }
    if (!row.updatePull || row === first) return row;
    return { ...row, next: "waiting", detail: `Branch is behind main, waiting for ${first.id}.` };
  });
}

function queued(cwd, row) {
  if (!row.updatePull && row.next !== "builder") return row;
  const current = allTickets(cwd, { known: row }).find((item) => item.id === row.id);
  if (!current) throw new Stop(`${row.id} is no longer open. Run status again.`);
  return current;
}

export function status({ cwd }) {
  let fetchError;
  try {
    refresh(cwd);
  } catch (error) {
    if (!repoSlug(cwd) || !error.message.startsWith("git fetch")) throw error;
    fetchError = `Showing cached branches. ${error.message}`;
  }
  const stop = readFlag("STOP", cwd);
  const events = readLedger(cwd);
  const rows = allTickets(cwd, { fetchError, events });
  const lines = rows.map((row) => `${row.id}  ${row.state.padEnd(14)} next: ${row.next.padEnd(9)} ${row.title} (${showLane(row.lane)})${row.detail ? `\n       ${row.detail}` : ""}${row.view?.warning ? `\n       ${row.view.warning}` : ""}\n       ${timing(events.filter((event) => event.ticket === row.id))[0]}`);
  const night = readFlag("night", cwd);
  const head = [
    ...(fetchError ? [fetchError] : []),
    ...(stop ? [`STOPPED: ${stop.why}`] : []),
    ...(night ? [`Night shift until ${new Date(night.until).toLocaleString()}. Run report to end it.`] : []),
  ];
  if (!lines.length) {
    lines.push("No open tickets.");
    if (!stop) lines.push("To start one, open a Claude thread in this project and describe the change you want.");
  }
  const merged = mergedIds(cwd).length;
  const notes = openNotes(events).length;
  if (notes) lines.push(`${notes} ${notes === 1 ? "note" : "notes"} for later. Run: node factory/cli.mjs notes`);
  return [...head, ...lines, `${merged} ${merged === 1 ? "ticket" : "tickets"} merged so far.`].join("\n");
}

const SKILLS = { builder: "factory-build", verifier: "factory-prove", reviewer: "factory-review", checker: "factory-check" };

export function brief({ cwd, args: [id], flags }) {
  refuseIfStopped(cwd);
  refresh(cwd);
  const view = openTicket(cwd, id);
  const events = readLedger(cwd);
  const row = queued(cwd, describe(cwd, id, view, events));
  return handoff(row, view, events, flags);
}

export function handoff(row, view, events, flags) {
  const { id } = row;
  const lane = `This ticket is in the ${showLane(view.lane)}.`;
  if (row.waitsFor) return `${id} is ${row.state}, next: waiting. ${row.detail}\n${lane}`;
  const role = flags.as ?? row.next;
  if (role === "checker" && view.lane.name === "full") throw new Stop(`${lane} It needs a verifier and a reviewer, not one checker.`);
  if (!SKILLS[role]) {
    const message = `${id} is ${row.state}. Next step: ${row.next}. ${row.detail}\n${lane}`;
    if (role === row.next && row.mergePull) return `${id} is proven, next: lead. ${row.detail}\n${lane}`;
    if (role === row.next && (row.updatePull || ["rex", "github"].includes(role))) return message;
    throw new Stop(message);
  }
  const agent = pickAgent(role, view, events, flags.agent);
  const settings = view.config.agents[agent];
  if (!settings) throw new Stop(`factory.config.json has no settings for ${agent}.`);
  const { ticket, added } = view.change;
  const back = view.missing.filter((item) => item.code === "bounced").map((item) => item.message);
  const look = lastLook(role, view);
  const task = [
    `You are the ${role} for ${id}: ${ticket.title}.`,
    `Goal: ${ticket.outcome}`,
    ...(ticket.builderWhy ? [`Builder choice: ${ticket.builderWhy}`] : []),
    `First read AGENTS.md, then .agents/skills/${SKILLS[role]}/SKILL.md, and follow it exactly.`,
    `Start with: node factory/cli.mjs take ${id} --as ${role}${flags.replace ? " --replace" : ""}`,
    ...(row.state === "proven" && row.next === "builder" ? [row.detail] : []),
    ...(back.length ? [role === "builder" ? "This code was sent back. Fix every problem:" : "This code was already sent back. Finish your whole check anyway:"] : []),
    ...back.map((message) => `- ${message}`),
    ...(look ? [`${look.by} already looked at an earlier version.${look.findings.length ? " Confirm that each of these is fixed:" : ""}`, ...look.findings.map((item) => `- ${item.why}`), "Read only what changed since then, and record a new review:", look.diff] : []),
    ...(added.length && role !== "builder" ? ["The builder added files the ticket does not list. Check that each one belongs:", ...added.map(({ path, reason }) => `- ${path}: ${reason}`)] : []),
    role === "builder"
      ? "Never merge the pull request or anything into main. Never push to main. You may run git merge origin/main to bring main into your own branch."
      : "Never merge. Never push to main.",
    "Never ask Rex anything. If you are blocked, park the ticket and say why.",
  ].join("\n");
  return JSON.stringify({ role, agent, lane: showLane(view.lane), title: `${id} ${role}`, isolation: "worktree", target: settings, task }, null, 2);
}

export function finish({ cwd, args: [id] }) {
  refresh(cwd);
  const view = openTicket(cwd, id);
  const problems = [...view.code, ...view.missing];
  const slug = repoSlug(cwd);
  const builders = [...new Set(buildersOf(view.change).map((item) => item.name))];
  const pull = slug && currentPull(slug, id, view.change.headSha);
  if (pull) {
    gh(["pr", "edit", String(pull.number), "-R", slug, "--body-file", "-"], {
      input: pullBody({ change: view.change, proof: view.proof, lane: view.lane, warning: view.warning, problems, slug, builders }),
    });
  }
  if (problems.length) throw new Stop(`${id} is not proven:\n${show(problems)}`);
  if (slug && !pull) throw new Stop(`${id} has no open pull request. The builder runs: node factory/cli.mjs submit ${id}`);
  if (pull?.isDraft) gh(["pr", "ready", String(pull.number), "-R", slug]);
  record({ type: "finish", ticket: id, by: whoAmI().name, fingerprint: view.change.fingerprint, url: pull?.url }, cwd);
  const left = openNotes(readLedger(cwd)).filter((note) => note.ticket === id);
  const notes = left.length ? `\nNotes for later:\n${showNotes(left)}` : "";
  if (!pull) return `${id} is proven and waiting for Rex to merge.${notes}`;
  const step = queued(cwd, { id, ...finishedStep(slug, pull, view.change) });
  const { next, detail } = step;
  if (next === "lead" && !step.updatePull && !step.mergePull) throw new Stop(`${id}: ${detail}`);
  return `${id} is proven, next: ${next}. ${detail}${notes}`;
}

export function update({ cwd, args: [id] }) {
  refuseIfStopped(cwd);
  const slug = repoSlug(cwd);
  if (!slug) throw new Stop("Branch updates require a GitHub project.");
  refresh(cwd);
  const view = openTicket(cwd, id);
  const row = queued(cwd, describe(cwd, id, view, readLedger(cwd)));
  if (row.state !== "proven") throw new Stop(`${id} is not finished. ${row.detail}`);
  if (!row.updatePull || row.next !== "lead") {
    if (row.mergePull || row.next === "github") throw new Stop(`${id} is not behind main.`);
    throw new Stop(`${id}: ${row.detail}`);
  }
  gh(["pr", "update-branch", String(row.updatePull), "-R", slug]);
  refresh(cwd);
  const after = openTicket(cwd, id);
  if (behindMain(after.change)) throw new Stop(`${id} is still behind main after the GitHub update request.`);
  if (after.code.length || after.missing.length || after.change.fingerprint !== view.change.fingerprint) {
    return `${id} now contains main and needs proof again. Run: node factory/cli.mjs status`;
  }
  return `${id} is still proven. GitHub is checking it again.`;
}

export function stop({ cwd, flags }) {
  writeFlag("STOP", { why: flags.why ?? "Rex asked", at: new Date().toISOString() }, cwd);
  record({ type: "stop", why: flags.why }, cwd);
  return "Stopped. No new work can start until Rex restarts it. Cancel running agents in T3 Code.";
}

export function rexSaid(flags) {
  if (!flags["rex-said"]?.trim()) throw new Stop("Only Rex can decide this. Add --rex-said with Rex's exact words.");
  return flags["rex-said"];
}

export function overrule({ cwd, args: [id], flags }) {
  const why = rexSaid(flags);
  refresh(cwd);
  const view = openTicket(cwd, id);
  const clears = view.proof.bounces.filter((item) => item.fingerprint === view.change.fingerprint).map((item) => item.name);
  if (!clears.length) throw new Stop(`Nobody has sent back the current code of ${id}, so there is nothing to overrule.`);
  const me = whoAmI();
  withTree(cwd, view.change.headSha, (tree) => {
    git(["checkout", "-q", "--detach", view.change.headSha], { cwd: tree });
    store(tree, id, "overrule", view, { ...signature(view, me), why, clears });
  });
  record({ type: "overrule", ticket: id, by: me.name, why }, cwd);
  return `Recorded. This clears ${clears.length === 1 ? "one rejection" : `${clears.length} rejections`}, and the pull request will show it. A new rejection still blocks.`;
}

export function resume({ cwd, flags }) {
  const why = rexSaid(flags);
  writeFlag("STOP", null, cwd);
  record({ type: "resume", why }, cwd);
  return "Running again.";
}

export function unpark({ cwd, args: [id], flags }) {
  const why = rexSaid(flags);
  lockLedger(cwd);
  record({ type: "unpark", ticket: needId(id), why }, cwd);
  return `${id} is open again with fresh attempts.`;
}
