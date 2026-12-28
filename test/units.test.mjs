import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { globToRegExp } from "../factory/lib/glob.mjs";
import { agentFromProcesses, whoAmI } from "../factory/lib/agent.mjs";
import { parseTicket, ticketProblems } from "../factory/lib/ticket.mjs";
import { bookProblems, ruleProblems } from "../factory/lib/rules.mjs";
import { historyOf, repeatedMistakes } from "../factory/lib/ledger.mjs";
import { DEFAULTS } from "../factory/lib/config.mjs";
import { nextStop } from "../factory/commands/night.mjs";
import { answer, verdict } from "../factory/hooks/guard.mjs";
import { redact, shorten } from "../factory/lib/shell.mjs";
import { WORKFLOWS, workflowLink } from "../factory/lib/github.mjs";

const book = JSON.parse(readFileSync(new URL("../factory/rules.json", import.meta.url), "utf8"));
const limits = { limits: { lines: 400, minutes: 60 }, tests: DEFAULTS.tests, checks: ["npm run test", "make check"] };
const template = readFileSync(new URL("../tickets/TEMPLATE.md", import.meta.url), "utf8");

test("globs match the paths people mean", () => {
  const cases = [
    ["src/**", "src/a/b.js", true],
    ["src/**", "other/src/a.js", false],
    ["**/*.test.*", "a.test.js", true],
    ["**/*.test.*", "deep/down/a.test.ts", true],
    ["*.md", "docs/a.md", false],
    ["**/*.{js,ts}", "x/y.ts", true],
    ["**/*.{js,ts}", "x/y.tsx", false],
    ["src/a.js", "src/abjs", false],
    ["src/**", "src/two\nwords.mjs", true],
  ];
  for (const [glob, path, expected] of cases) assert.equal(globToRegExp(glob).test(path), expected, `${glob} ${path}`);
});

test("the nearest agent in the process tree is the one doing the work", () => {
  const tree = { 9: { parent: 8, name: "node" }, 8: { parent: 7, name: "codex" }, 7: { parent: 2, name: "claude" }, 2: { parent: 1, name: "zsh" } };
  assert.equal(agentFromProcesses(9, (pid) => tree[pid]), "codex");
  assert.equal(agentFromProcesses(2, (pid) => tree[pid]), null);
});

test("without an agent process, environment signs decide, and otherwise it is Rex", () => {
  const none = () => null;
  assert.equal(whoAmI({ CLAUDECODE: "1", CODEX_THREAD_ID: "x" }, none).name, "codex");
  assert.equal(whoAmI({ ANTIGRAVITY_CONVERSATION_ID: "x" }, none).name, "antigravity");
  assert.deepEqual(whoAmI({}, none), { name: "rex", session: "none" });
  assert.notEqual(whoAmI({ T3CODE_THREAD_ID: "a" }, () => "claude").session, whoAmI({ T3CODE_THREAD_ID: "b" }, () => "claude").session);
});

test("the ticket template is valid and vague tickets are refused", () => {
  assert.deepEqual(ticketProblems(parseTicket(template), limits), []);
  const vague = template.replace("1. Something a person can see, or something a command prints.", "1. The page looks better");
  assert.match(ticketProblems(parseTicket(vague), limits).join(), /"better" can't be checked/);
  assert.match(ticketProblems(parseTicket(template.replace(/^verify:.*$/m, "")), limits).join(), /verify/);
  assert.match(ticketProblems(parseTicket(template.replace(/^touch:.*$/m, "touch: **")), limits).join(), /name real folders/);
  assert.match(ticketProblems(parseTicket(template.replace("lines: 200", "lines: 9000")), limits).join(), /split the ticket/);
  assert.equal(ticketProblems(parseTicket("no header"), limits).length, 1);
});

test("verify has to run a test, not just any command that fails today", () => {
  const problems = (verify) => ticketProblems(parseTicket(template.replace(/^verify:.*$/m, `verify: ${verify}`)), limits);
  const good = [
    "node --test test/a.test.js", "./test/check.mjs", 'node --test "test/my file.test.js"', "npm test -- billing", "npm run test", "make check",
    "FILE=src/words.json node --test test/a.test.js", "node --test test/a.test.js && node src/tool.js", "pytest tests/test_a.py", "npx vitest run src/a.spec.ts",
  ];
  const bad = ["node src/check.mjs", 'node "src/my check.mjs"', "node src/check.mjs; exit $?", "(node src/check.mjs)", "cd tools/new && node check.mjs", "make other", "false"];
  for (const verify of good) assert.deepEqual(problems(verify), [], verify);
  for (const verify of bad) assert.match(problems(verify).join(), /run a test file/, verify);
});

test("high risk work goes to Claude, everything else to Codex", () => {
  assert.equal(parseTicket(template).builder, "codex");
  assert.equal(parseTicket(template.replace("risk: normal", "risk: high")).builder, "claude");
});

test("brace lists in touch stay in one piece", () => {
  const ticket = parseTicket(template.replace(/^touch:.*$/m, "touch: src/*.{js,ts}, docs/**"));
  assert.deepEqual(ticket.touch, ["src/*.{js,ts}", "docs/**"]);
});

test("every rule catches its bad examples and leaves its good ones alone", () => {
  assert.deepEqual(bookProblems(book), []);
});

test("rules stop new problems, not old ones", () => {
  const bad = "setTimeout(save, 50);\n";
  const file = (before, after) => [{ path: "src/a.js", before, after }];
  assert.equal(ruleProblems(file("", bad), book)[0].code, "timers");
  assert.deepEqual(ruleProblems(file(bad, `${bad}const a = 1;\n`), book), []);
  assert.deepEqual(ruleProblems(file(bad, ""), book), []);
  assert.deepEqual(ruleProblems([{ path: "test/a.test.js", before: "", after: bad }], book), []);
});

test("an exception works only for its file and until it expires", () => {
  const exceptions = [{ rule: "timers", file: "src/a.js", reason: "clock display", expires: "2027-01-31" }];
  const files = [{ path: "src/a.js", before: "", after: "setInterval(tick, 1000);" }];
  const check = (date, path = "src/a.js") => ruleProblems([{ ...files[0], path }], { ...book, exceptions }, new Date(date)).length;
  assert.equal(check("2027-01-01"), 0);
  assert.equal(check("2027-02-01"), 1);
  assert.equal(check("2027-01-01", "src/b.js"), 1);
});

test("the guard blocks merging and hiding, and nothing ordinary", () => {
  const blocked = [
    "gh pr merge 4 --squash", "gh pr -R a/b merge 4", "gh -R a/b pr merge 4", "gh pr --repo=a/b merge 4", "git push origin :factory/T-001", "cd app && gh pr merge 4", "GH_TOKEN=x gh pr merge 4", "gh api -X PUT repos/a/b/pulls/4/merge",
    "gh api graphql -f query='mutation { mergePullRequest }'", "gh api repos/a/b/rulesets/1 -X DELETE", "gh api repos/a/b/statuses/abc -f state=success",
    "gh repo edit --visibility private", "git commit --no-verify -m x", "git commit -nm x", "git commit -anm x", "git push origin main",
    "git push origin HEAD:main", "git push origin HEAD:refs/heads/main", "git push --force origin factory/T-001", "git push -f",
    "git config core.hooksPath /dev/null", "git -c core.hooksPath=/dev/null commit -m x", "git -C app push origin main",
  ];
  const allowed = [
    "gh pr view 4", "gh pr -R a/b view 4", "gh pr list --search merge", "gh pr create --title 'merge names'", "gh pr list", "git commit -m 'main menu'", "git commit -am 'no change'", "git commit -m 'add -n flag'", 'git commit -m "mention --no-verify"', "git push origin HEAD:refs/heads/factory/T-001",
    "git push origin maintenance", "git log main", "git fetch origin main", "echo 'gh pr merge is not allowed'", "gh api repos/a/b/pulls/4",
  ];
  for (const command of blocked) assert.ok(verdict(command), `should block: ${command}`);
  for (const command of allowed) assert.equal(verdict(command), null, `should allow: ${command}`);
});

test("the guard answers each agent in its own format", () => {
  const claude = answer({ tool_name: "Bash", tool_input: { command: "gh pr merge 1" } }, "claude");
  assert.equal(claude.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(answer({ tool_input: { command: "ls" } }, "codex"), null);
  assert.equal(answer({ toolCall: { args: { CommandLine: "gh pr merge 1" } } }, "antigravity").decision, "deny");
  assert.equal(answer({ toolCall: { args: { CommandLine: "ls" } } }, "antigravity").decision, "allow");
});

test("reopening a parked ticket gives it fresh attempts", () => {
  const event = (type, extra = {}) => ({ ticket: "T-001", type, at: "2026-12-28T00:00:00Z", ...extra });
  const events = [event("submit-failed"), event("submit-failed"), event("park", { why: "stuck" })];
  assert.equal(historyOf(events, "T-001").parked.why, "stuck");
  const after = historyOf([...events, event("unpark")], "T-001");
  assert.equal(after.parked, null);
  assert.equal(after.failedSubmits, 0);
});

test("only repeated mistakes reach the gardener", () => {
  const event = (name, ticket) => ({ ticket, mistakes: [{ class: name, text: name }] });
  const found = repeatedMistakes([event("timers", "T-001"), event("scope", "T-001"), event("timers", "T-002")]);
  assert.deepEqual(found.map((item) => [item.class, item.count, item.tickets]), [["timers", 2, ["T-001", "T-002"]]]);
});

test("the night ends at the next 06:30, tonight or tomorrow", () => {
  assert.equal(nextStop("06:30", new Date(2026, 11, 28, 22, 0)).getDate(), 29);
  assert.equal(nextStop("06:30", new Date(2026, 11, 28, 2, 0)).getDate(), 28);
});

test("saved output hides the home folder and stays short", () => {
  const home = process.env.HOME;
  assert.equal(redact(`${home}/notes and /work/app/x`, "/work/app"), "~/notes and ./x");
  assert.ok(shorten("x".repeat(9000)).length < 4100);
});

test("the links for Rex carry the whole GitHub check files", () => {
  for (const name of WORKFLOWS) {
    const workflow = readFileSync(new URL(`../factory/templates/workflows/${name}`, import.meta.url), "utf8");
    const link = new URL(workflowLink("a/b", name, workflow));
    assert.equal(link.pathname, "/a/b/new/main");
    assert.equal(link.searchParams.get("filename"), `.github/workflows/${name}`);
    assert.equal(link.searchParams.get("value"), workflow);
    assert.ok(link.href.length < 8000);
  }
});

test("no GitHub check can be skipped, because GitHub counts a skipped check as passed", () => {
  const jobs = WORKFLOWS.map((name) => {
    const workflow = readFileSync(new URL(`../factory/templates/workflows/${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(workflow, /^\s*(if|paths|paths-ignore|continue-on-error):/m, name);
    assert.doesNotMatch(workflow, /pull_request_target/, "GitHub blocks this trigger on public repos");
    return [...workflow.slice(workflow.indexOf("\njobs:")).matchAll(/^  ([a-z-]+):$/gm)].map((match) => match[1]);
  });
  assert.deepEqual(jobs, [["checks"], ["proof"]]);
});
