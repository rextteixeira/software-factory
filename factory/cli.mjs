#!/usr/bin/env node
import { parseArgs } from "node:util";
import { git, Stop } from "./lib/shell.mjs";
import { next } from "./commands/next.mjs";
import * as lead from "./commands/lead.mjs";
import { merge } from "./commands/merge.mjs";
import * as worker from "./commands/worker.mjs";
import * as shift from "./commands/night.mjs";
import * as ci from "./commands/ci.mjs";
import * as setup from "./commands/setup.mjs";
import { install } from "./commands/install.mjs";
import { notes } from "./commands/notes.mjs";
import { hook } from "./commands/hooks.mjs";
import { undo } from "./commands/undo.mjs";
import { worktrees } from "./commands/worktrees.mjs";

const COMMANDS = {
  undo: [undo, 'undo <id> --rex-said "..."', "Lead: create a ticket reversing a merged change"],
  worktrees: [worktrees, "worktrees [--remove]", "Lead: list or remove finished agent worktrees"],
  next: [next, "next [--all]", "Lead: show every action, including replacement handoffs with --all"],
  status: [lead.status, "status", "Show every open ticket and what happens next"],
  report: [shift.report, "report [--hours 24]", "Decisions first, then what is ready to merge. Ends the night shift"],
  new: [lead.newTicket, "new <draft.md>", "Lead: turn a draft into a ticket with its own branch"],
  brief: [lead.brief, "brief <id> [--as role] [--agent name] [--replace]", "Lead: print the exact handoff for the next step"],
  update: [lead.update, "update <id>", "Lead: bring main into the next finished pull request"],
  finish: [lead.finish, "finish <id>", "Lead: check the proof and mark the pull request ready"],
  merge: [merge, "merge <id>", "Lead: save restore points on GitHub, then merge a proven ticket"],
  take: [worker.take, "take <id> --as builder|checker|verifier|reviewer [--replace]", "Worker: load the ticket in this worktree"],
  check: [worker.check, "check <id>", "Builder: run every check without submitting"],
  submit: [worker.submit, "submit <id>", "Builder: run every check, push, open the draft pull request"],
  evidence: [worker.evidence, 'evidence <id> --covers 1,2 (--run "cmd" --expect "text" | --picture file --note "text")', "Verifier or checker: record what the real app did"],
  review: [worker.review, 'review <id> --summary "..." --tried "what you ran, and what happened" [--later "..."]', "Reviewer or checker: approve this exact code"],
  bounce: [worker.bounce, 'bounce <id> --class name --why "..." --repro "..."', "Whoever checks it: send it back"],
  park: [worker.park, 'park <id> --why "..."', "Anyone: stop and leave a question for Rex"],
  close: [worker.close, 'close <id> --why "..."', "Lead: take a ticket nobody needs out of the way. Its branch stays"],
  unpark: [lead.unpark, 'unpark <id> --rex-said "..."', "Rex's decision: open a parked or closed ticket again"],
  overrule: [lead.overrule, 'overrule <id> --rex-said "..."', "Rex's decision: accept code a reviewer sent back"],
  stop: [lead.stop, 'stop [--why "..."]', "Stop all new work"],
  resume: [lead.resume, 'resume --rex-said "..."', "Rex's decision: start again after a stop"],
  night: [shift.night, "night [--start]", "Show, start or step through the night shift"],
  mistakes: [shift.mistakes, 'mistakes [--class name --why "..."]', "List or record repeated mistakes for the gardener"],
  notes: [notes, "notes [--done 1,2 --ticket <id>]", "Lead: list what reviewers left for later, or close what a ticket took over"],
  setup: [setup.setup, "setup", "Turn on the git hooks for this clone"],
  doctor: [setup.doctor, "doctor", "Check that everything is switched on"],
  protect: [setup.protect, "protect", "Rex: make GitHub refuse merges without proof"],
  install: [install, "install <folder>", "Add the factory to another project"],
  selfcheck: [setup.selfcheck, "selfcheck", "Check the factory's own rules and files"],
  gate: [ci.gate, "gate --base ref --head ref", "GitHub: is this change proven?"],
  "ci-checks": [ci.ciChecks, "ci-checks --base ref", "GitHub: run the checks and replay the evidence"],
  hook: [hook, "hook <name>", "Git hooks call this"],
};

const text = { type: "string" };
const list = { type: "string", multiple: true };
const OPTIONS = {
  remove: { type: "boolean" }, all: { type: "boolean" }, as: text, agent: text, covers: text, run: text, expect: list, picture: text, note: text, local: text,
  summary: text, tried: list, later: list, done: text, class: text, why: text, repro: text, ticket: text, hours: text,
  base: text, head: text, "rex-said": text, start: { type: "boolean" }, replace: { type: "boolean" }, help: { type: "boolean" },
};

function help() {
  const rows = Object.values(COMMANDS).map(([, usage, about]) => `  ${usage}\n      ${about}`);
  return `Usage: node factory/cli.mjs <command>\n\n${rows.join("\n")}`;
}

try {
  const [name, ...rest] = process.argv.slice(2);
  const command = Object.hasOwn(COMMANDS, name ?? "") ? COMMANDS[name] : null;
  if (!command) {
    console.log(help());
    process.exitCode = name && name !== "help" ? 1 : 0;
  } else {
    const { values: flags, positionals: args } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true });
    const cwd = git(["rev-parse", "--show-toplevel"]);
    const message = flags.help ? `${command[1]}\n${command[2]}` : command[0]({ cwd, args, flags });
    if (message) console.log(message);
  }
} catch (error) {
  if (!(error instanceof Stop) && !error.code?.startsWith?.("ERR_PARSE_ARGS")) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
