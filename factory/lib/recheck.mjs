import { readChange } from "./change.mjs";
import { canReview, commitOf } from "./gate.mjs";
import { laneOf } from "./lane.mjs";
import { reviewProblem } from "./proof.mjs";
import { git } from "./shell.mjs";

const checksIn = ({ reviews, bounces }) => [...reviews, ...bounces];

function mainChangedItsFiles({ cwd, base, change }, since) {
  const paths = new Set([...change.work.map((file) => file.path), ...change.commits.flatMap((item) => item.paths)]);
  const range = ["rev-list", "--first-parent", "--max-count=1", `${since}..${base}`];
  return git(["--literal-pathspecs", ...range, "--", ...paths], { cwd }) !== "";
}

export function checkProblem(view, name, commits = view.change.commits) {
  const { cwd, base, config, change, proof, lane } = view;
  if (lane.name !== "fast") return "the ticket is in the full lane now";
  const record = checksIn(proof).find((item) => item.name === name);
  if (!record) return "the check it builds on does not exist";
  const commit = commitOf(change, record);
  if (!commit) return `${name} was edited or is not signed by ${record.by}`;
  if (!commits.some((item) => item.commit === commit)) return `${name} is not an earlier part of this branch`;
  if (!canReview(change, record)) return `${record.by} built or planned this ticket, so ${name} does not count`;
  if (record.role !== "checker" || reviewProblem(record)) return `${name} does not say that a checker checked the whole ticket`;
  const earlier = readChange({ cwd, base, head: commit });
  if (earlier.fingerprint !== record.fingerprint) return `${name} was not made for the code in its commit`;
  if (laneOf(earlier, config).name !== "fast") return `the ticket was in the full lane at ${name}`;
  if (mainChangedItsFiles(view, earlier.mergeBase)) return `main changed the ticket's files since ${name}`;
  if (record.follows === undefined) return null;
  return checkProblem(view, record.follows, earlier.commits.filter((item) => item.commit !== commit));
}

export function splitRepeated(view) {
  const { change, proof } = view;
  const current = proof.evidence.filter((record) => record.fingerprint === change.fingerprint && record.follows !== undefined);
  const reasons = new Map([...new Set(current.map((record) => record.follows))].map((name) => [name, checkProblem(view, name)]));
  const lapsed = current.map((record) => ({ ...record, reason: reasons.get(record.follows) })).filter((record) => record.reason);
  const names = lapsed.map((record) => record.name);
  return { ...proof, lapsed, evidence: proof.evidence.filter((record) => !names.includes(record.name)) };
}

function repeatable({ change, proof }, { fingerprint }) {
  const commands = proof.evidence.filter((record) =>
    record.fingerprint === fingerprint && record.kind === "command" && !record.local
    && commitOf(change, record) && canReview(change, record));
  return [...new Map(commands.map((record) => [JSON.stringify([record.command, record.expect, record.covers]), record])).values()];
}

export function lastCheck(view) {
  const { change, proof } = view;
  const age = (record) => change.commits.findIndex((item) => item.commit === commitOf(change, record));
  const older = checksIn(proof)
    .filter((record) => record.fingerprint !== change.fingerprint)
    .sort((a, b) => age(a) - age(b));
  if (!older.length) return { refusal: "there is no finished check of earlier code" };
  const round = older.filter((record) => record.fingerprint === older[0].fingerprint);
  const refusals = round.map((record) => checkProblem(view, record.name));
  const record = round[refusals.indexOf(null)];
  if (!record) return { refusal: refusals[0] };
  return { record, commit: commitOf(change, record), commands: repeatable(view, record) };
}
