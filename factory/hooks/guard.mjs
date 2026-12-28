import { readFileSync } from "node:fs";

const START = String.raw`(?:^|[;&|\n(]|\b(?:sudo|env|command|exec|time|xargs)\s)\s*(?:[A-Za-z_]+=\S*\s+)*`;
const GIT = String.raw`git(?:\s+-[cC]\s+\S+|\s+--?[a-z][\w-]*(?:=\S+)?)*\s+`;

const FLAGS = String.raw`(?:\s+--?[\w-]+(?:=\S+|\s+(?!(?:pr|api|repo|merge|review)\b)[^\s-]\S*)?)*\s+`;
const GH = `gh${FLAGS}`;

const BLOCKED = [
  [new RegExp(`${START}${GH}pr${FLAGS}(merge|review\\b.*--approve)`), "Only Rex merges, on GitHub."],
  [new RegExp(`${START}${GH}api\\b[^;|&\\n]*(/merge\\b|mergePullRequest|/rulesets|/protection|/statuses|/check-runs)`), "Only Rex merges or changes GitHub's merge rules."],
  [new RegExp(`${START}${GH}(repo\\s+(delete|edit|archive)|ruleset|secret|workflow\\s+disable)`), "Repo settings are Rex's to change."],
  [new RegExp(`${START}${GIT}(commit|push|merge|rebase)\\b[^;|&\\n]*--no-verify`), "The hooks sign and check your work. Fix what they report.", true],
  [new RegExp(`${START}${GIT}commit\\b[^;|&\\n]*\\s-[a-mo-z]*n[a-z]*\\b`), "The hooks sign and check your work. Fix what they report.", true],
  [new RegExp(`${START}git\\b[^;|&\\n]*core\\.hookspath`, "i"), "The hooks stay on."],
  [new RegExp(`${START}${GIT}push\\b[^;|&\\n]*(\\s|:|/)main\\b`), "Nothing is pushed to main."],
  [new RegExp(`${START}${GIT}push\\b[^;|&\\n]*\\s(--force|-f|--mirror|--delete|-d)(\\s|=|$)|${START}${GIT}push\\b[^;|&\\n]*\\s:\\S`), "Don't erase pushed work. Fetch it and build on top."],
];

export function verdict(command) {
  const bare = command.replace(/"[^"]*"|'[^']*'/g, "QUOTED");
  return BLOCKED.find(([pattern, , ignoreQuotes]) => pattern.test(ignoreQuotes ? bare : command))?.[1] ?? null;
}

function commandsIn(value, key = "") {
  if (typeof value === "string") return /command|cmd/i.test(key) ? [value] : [];
  if (Array.isArray(value)) return /command|cmd/i.test(key) ? [value.join(" ")] : value.flatMap((item) => commandsIn(item, key));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([name, item]) => commandsIn(item, name));
  return [];
}

export function answer(input, agent) {
  const reason = commandsIn(input).map(verdict).find(Boolean);
  if (!reason) return agent === "antigravity" ? { decision: "allow" } : null;
  const text = `Blocked by the factory: ${reason}`;
  if (agent === "antigravity") return { decision: "deny", reason: text };
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } };
}

if (process.argv[1]?.endsWith("guard.mjs")) {
  const reply = answer(JSON.parse(readFileSync(0, "utf8")), process.argv[2]);
  if (reply) console.log(JSON.stringify(reply));
}
