import { git } from "./shell.mjs";

const CHECKERS = [["verifier", "evidence"], ["reviewer", "review"]];

const full = (why) => ({ name: "full", why });

export const showLane = ({ name, why }) => (why ? `${name} lane, ${why}` : `${name} lane`);

export function listProblems(list) {
  return Object.entries(list).flatMap(([topic, pattern]) => {
    if (typeof pattern !== "string") return [`fullLane: ${topic} needs a pattern between quotes`];
    try {
      new RegExp(pattern);
      return [];
    } catch (error) {
      return [`fullLane: ${topic} can't be used: ${error.message}`];
    }
  });
}

function changedLines({ cwd, mergeBase, headSha, work }) {
  const paths = work.filter((file) => file.after !== null).map((file) => file.path);
  if (!paths.length) return [];
  const plain = ["--text", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames"];
  const marks = ["--output-indicator-new=>", "--output-indicator-old=<"];
  const text = git(["--literal-pathspecs", "diff", ...plain, ...marks, mergeBase, headSha, "--", ...paths], { cwd });
  return text.split("\n").filter((line) => /^[<>]/.test(line)).map((line) => line.slice(1));
}

export function laneOf(change, { fullLane }) {
  const { ticket, work } = change;
  if (!ticket) return full("the ticket can't be read");
  if (ticket.risk !== "normal") return full(`risk: ${ticket.risk}`);
  if (ticket.gates) return full("gates: yes");
  if (ticket.changesTests) return full("changes_tests: yes");
  if (ticket.unclear) return full(`"${ticket.unclear.trim()}" is unclear`);
  const [broken] = listProblems(fullLane);
  if (broken) return full(broken);
  const topics = Object.entries(fullLane).map(([topic, pattern]) => [topic, new RegExp(pattern, "i")]);
  const topicOf = (text) => topics.find(([, pattern]) => pattern.test(text))?.[0];
  const paths = [...ticket.touch, ...work.map((file) => file.path)];
  const path = paths.find(topicOf);
  if (path) return full(`${path} matches ${topicOf(path)}`);
  const line = changedLines(change).find(topicOf);
  return line === undefined ? { name: "fast" } : full(`a changed line matches ${topicOf(line)}`);
}

export function unfinishedChecker({ lane, missing }) {
  const roles = missing.filter((item) => item.code === "bounced").map((item) => item.role);
  const known = roles.every((role) => CHECKERS.some(([checker]) => checker === role));
  if (lane.name === "fast" || !known) return null;
  return CHECKERS.find(([role, code]) => !roles.includes(role) && missing.some((item) => item.code === code))?.[0] ?? null;
}
