import { readFileSync } from "node:fs";

const WORDS = String.raw`(?:sudo|env|command|exec|time|timeout|nohup|xargs|then|do|else|if|elif|while|until|!|\{)\s+(?:[-{A-Z\d]\S*\s+)*`;
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|\$\([^()]*\)|\$(?!\()|[^\s"'$])*`;
const START = String.raw`(?:^|[;&|\n(]|\s-exec\s|\b(?:ba|z)?sh\s+-\w*c\s+["']?)[^\S\n]*(?:${WORDS}|[A-Za-z_]\w*=${VALUE}\s+)*(?:[^\s"';|&()]*\/)?`;
const GIT = String.raw`git(?:\s+(?:-[cC]|--git-dir|--work-tree)\s+(?:"[^"]*"|'[^']*'|[^\s"']\S*)|\s+--?[a-z][\w-]*(?:=\S+)?)*\s+`;

const FLAGS = String.raw`(?:\s+--?[\w-]+(?:=\S+|\s+(?!(?:pr|api|repo|merge|review)\b)[^\s-]\S*)?)*\s+`;
const GH = `gh${FLAGS}`;
const ARGS = String.raw`((?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^;|&\n"'\\])*)`;
const API = new RegExp(`${START}${GH}api\\b${ARGS}`, "g");
const PUSH = new RegExp(`${START}${GIT}push\\b${ARGS}`, "g");
const GRAPHQL = `^(?=[\\s\\S]*${START}${GH}api\\b[^\\n]*\\bgraphql\\b)[\\s\\S]*\\b`;

const MERGE = "Proven work is merged with node factory/cli.mjs merge <id>. It saves a restore point first, so Rex can always go back.";
const KEEP = "Work on GitHub is never erased or changed around a pull request, so Rex can always go back. Fetch it and build on top.";
const SETTINGS = "Repo settings are Rex's to change.";

const BLOCKED = [
  [new RegExp(`${START}${GH}pr${FLAGS}(merge|review\\b.*--approve)`), MERGE],
  [new RegExp(`${START}${GH}(pr${FLAGS}close\\b[^;|&\\n]*\\s(-d|--delete-branch)|release\\s+delete\\b[^;|&\\n]*--cleanup-tag)\\b`), KEEP],
  [new RegExp(`${GRAPHQL}(merge(PullRequest|Branch)|enablePullRequestAutoMerge|enqueuePullRequest)\\b`), MERGE],
  [new RegExp(`${GRAPHQL}((create|update|delete)(Refs?|BranchProtectionRule)|createCommitOnBranch|(create|update|delete|archive|unarchive)Repository\\w*)\\b`), KEEP],
  [new RegExp(`${START}${GH}(repo\\s+(delete|edit|archive|unarchive|rename|deploy-key|sync\\b.*--force)|ruleset|secret|workflow\\s+(disable|enable))`), SETTINGS],
  [new RegExp(`${START}${GIT}(commit|push|merge|rebase)\\b[^;|&\\n]*--no-verify`), "The hooks sign and check your work. Fix what they report.", true],
  [new RegExp(`${START}${GIT}commit\\b[^;|&\\n]*\\s-[a-mo-z]*n[a-z]*\\b`), "The hooks sign and check your work. Fix what they report.", true],
  [new RegExp(`${START}git\\b[^;|&\\n]*core\\.hookspath`, "i"), "The hooks stay on."],
];

const ARGUMENTS = [
  [API, (args) => /\/(pulls\/(\$\([^()]*\)|[^/\s]+)\/merge|merges|merge-upstream)(?![\w./-])/.test(args), MERGE],
  [API, (args) => /\/(rulesets|protection|statuses|check-runs)/.test(args), SETTINGS],
  [API, changesRepo, `${SETTINGS} ${KEEP}`],
  [PUSH, (args) => /[\s:/"'+]main(?![\w./-])/.test(args), `Nothing is pushed to main. ${MERGE}`],
  [PUSH, (args) => /\s["']?(--(force|del|mir|prune)|-[46nquv]*[fd]|[:+]\S)|([\s:"'+]|tags\/)restore\//.test(args), KEEP],
];

function changesRepo(args) {
  const methods = [...args.matchAll(/\s["']?(?:-i?X|--method)[\s="']*(\w*)/g)].map(([, name]) => name.toUpperCase());
  const writes = methods.length ? methods.some((name) => !["GET", "HEAD"].includes(name)) : /\s["']?(-i?[fF]|--(raw-)?field|--input)/.test(args);
  const path = /[\s"'/]repos(?:itories)?\/((?:\$\([^()]*\)|[^\s"'?])*)/i.exec(args)?.[1];
  const ordinary = /^(\$[^/]+|[^/]+\/[^/]+)\/(issues|pulls|labels|milestones|releases|comments|commits|deployments|dispatches|check-suites|actions\/(runs|jobs|workflows\/[^/]+\/dispatches))\b/;
  return writes && path !== undefined && !ordinary.test(path);
}

export function verdict(text) {
  const command = text.replaceAll("\\\n", " ");
  const bare = command.replace(/"[^"]*"|'[^']*'/g, "QUOTED");
  const blocked = BLOCKED.find(([pattern, , ignoreQuotes]) => pattern.test(ignoreQuotes ? bare : command));
  const refused = ([program, refuses]) => [...command.matchAll(program)].some(([, args]) => refuses(args));
  return blocked?.[1] ?? ARGUMENTS.find(refused)?.[2] ?? null;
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
