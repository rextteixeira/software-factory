import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { globToRegExp } from "../factory/lib/glob.mjs";
import { agentFromProcesses, whoAmI } from "../factory/lib/agent.mjs";
import { parseTicket, ticketProblems } from "../factory/lib/ticket.mjs";
import { bookProblems, returningLeaks, ruleProblems } from "../factory/lib/rules.mjs";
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
  assert.match(ticketProblems(parseTicket(template.replace("\nverify:", "\nlines: 9000\nverify:")), limits).join(), /split the ticket/);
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

test("legacy tickets with no saved builder keep their original risk-based defaults", () => {
  const legacy = template.replace("difficulty: normal\n", "");
  assert.equal(parseTicket(legacy).builder, "codex");
  assert.equal(parseTicket(legacy.replace("risk: normal", "risk: high")).builder, "claude");
  assert.match(template, /^difficulty: normal$/m);
  assert.equal(parseTicket(template).builder, "codex");
  assert.equal(parseTicket(template.replace("risk: normal", "risk: high")).builder, "codex");
});

test("brace lists in touch stay in one piece", () => {
  const ticket = parseTicket(template.replace(/^touch:.*$/m, "touch: src/*.{js,ts}, docs/**"));
  assert.deepEqual(ticket.touch, ["src/*.{js,ts}", "docs/**"]);
});

test("every rule catches its bad examples and leaves its good ones alone", () => {
  assert.deepEqual(bookProblems(book), []);
});

test("rules stop new problems, not old ones", () => {
  const bad = "useEffect(save);\n";
  const file = (before, after) => [{ path: "src/a.js", before, after }];
  assert.equal(ruleProblems(file("", bad), book)[0].code, "use-effect");
  assert.deepEqual(ruleProblems(file(bad, `${bad}const a = 1;\n`), book), []);
  assert.deepEqual(ruleProblems(file(bad, ""), book), []);
  const skipping = { ...book, rules: book.rules.map((rule) => ({ ...rule, skip: ["test/**"] })) };
  assert.deepEqual(ruleProblems([{ path: "test/a.test.js", before: "", after: bad }], skipping), []);
  assert.equal(ruleProblems(file("", bad), skipping).length, 1);
});

test("a restored file keeps old problems but never secrets, and lends nothing to other files", () => {
  const effect = "useEffect(save);\n";
  const key = `key = ${["AKIA", "IOSFODNN7EXAMPLE"].join("")}\n`;
  const codes = (...files) => [...ruleProblems(files, book), ...returningLeaks(files.filter((file) => file.restored), book)].map((item) => `${item.code} ${item.message.split(":")[0]}`);
  const back = { path: "src/z.js", before: "", after: effect + key, restored: true };
  assert.deepEqual(codes(back), ["secret src/z.js"]);
  const pem = (body) => ["-----BEGIN PRIVATE", ` KEY-----\n${body}\n-----END`].join("");
  assert.deepEqual(codes({ ...back, before: pem("new"), after: pem("old") }), ["secret src/z.js"]);
  assert.deepEqual(codes({ ...back, before: key, after: `${effect}${key}` }), []);
  assert.deepEqual(codes({ ...back, after: key }, { ...back, path: "src/y.js", before: key, after: "" }), ["secret src/z.js"]);
  const home = (name) => `open("${["", "home", "someone", "My Files", name].join("/")}")\n`;
  assert.deepEqual(codes({ ...back, before: home("new"), after: home("old") }), ["home-path src/z.js"]);
  assert.deepEqual(codes({ ...back, before: home("old"), after: effect + home("old") }), []);
  assert.deepEqual(codes({ ...back, before: key, after: key + key }), ["secret src/z.js"]);
  assert.deepEqual(codes({ ...back, after: key }, { ...back, path: "src/y.js", before: key, after: key }), ["secret src/z.js"]);
  const added = { path: "src/a.js", before: "", after: effect };
  const source = { path: "src/b.js", before: effect, after: "", restored: true };
  assert.deepEqual(codes(added, source), []);
  assert.deepEqual(codes(added, { ...back, after: effect }, source), ["use-effect src/a.js"]);
});

test("an exception works only for its file and until it expires", () => {
  const exceptions = [{ rule: "use-effect", file: "src/a.js", reason: "clock display", expires: "2027-01-31" }];
  const files = [{ path: "src/a.js", before: "", after: "useEffect(tick);" }];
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
    "gh api -X POST repos/a/b/merges -f base=main -f head=x", "gh api \\\n  -X PUT \"repos/a/b/pulls/4/merge\"", "for n in 4 5; do gh pr merge $n; done",
    ...["mergePullRequest", "enablePullRequestAutoMerge", "mergeBranch", "updateRef", "deleteRef", "createCommitOnBranch", "updateRepository"].map((name) => `gh api graphql -f query='\nmutation {\n  ${name}(input: {}) { id } }'`),
    ...["--force", "--force-with-lease", "--force-with-lease=x:abc", "--delete", "--mirror", "-uf"].map((flag) => `git push ${flag} origin factory/T-001`),
    "git push origin +factory/T-001", "git push origin '+HEAD:refs/heads/factory/T-001'", "git push origin x --delete", "git push origin abc:refs/tags/restore/T-001/main-abc", "git push origin restore/T-001/main-abc",
    "gh api -X DELETE repos/a/b/git/refs/tags/restore/T-001/main-abc", "gh api --method PATCH /repos/a/b/git/refs/heads/x -f sha=abc -F force=true", "gh api repos/$R/git/refs/heads/x -f sha=abc", "gh api repos/a/b/branches/x/rename -f new_name=y",
    "gh api -X PUT repos/a/b/contents/a.md -f message='a; b' -f content=x", "gh api -XDELETE repos/a/b", "gh api -X PATCH repos/{owner}/{repo} -f visibility=private", "gh api -X PUT repos/a/b/actions/workflows/1/disable", "gh repo delete a/b --yes", "gh repo rename x", "gh workflow disable checks", "gh pr close 4 --delete-branch", "gh release delete v1 --cleanup-tag",
    `bash -lc "gh pr merge 4"`, "zsh -lc 'git push --force origin x'", "bash -lc gh pr merge 4", "if gh pr merge 4; then date; fi", "! gh pr merge 4", "{ gh pr merge 4; }", "timeout 60 gh pr merge 4", "env -u GH_TOKEN gh pr merge 4", "~/.local/bin/gh pr merge 4", "GH_TOKEN=$(gh auth token) gh pr merge 4",
    "git branch -r | xargs -n1 git push origin --delete", "git -C \"/tmp/My App\" push --force origin x", "git --git-dir /x/.git push --force origin x", "gh api repos/a/b/pulls/$(gh pr view --json number -q .number)/merge -X PUT", "gh api repos/a/b/contents/a.md -f message='use -X GET'", "gh api repos/a/b/rulesets", "gh api repos/a/b/commits/x/statuses", "gh api orgs/a/rulesets", "gh api \"repos/${R:?}/statuses/x\"", ...["bash -l -c ", "bash -euo pipefail -c ", "zsh -lc $"].map((shell) => `${shell}'gh pr merge 4'`), ...["repos/$R/pulls/4/merge", "'repos/a/b/pulls/'\"$N\"/merge", "$BASE/pulls/4/merge", "https://api.github.com/repos/a/b/merges", "repos/$O/b/merges", "repos/a/b/branches/main/protection", "repos/a/b/git/refs/heads/merges", "$BASE/git/refs/heads/x", "repos/a/b/check-runs", "repos/$R", "repos/$R/", "$BASE/a/b/pulls/4/merge", "$BASE/$O/$R/git/refs/heads/x", "repos/`gh repo view -q x`/pulls/4/merge", "repos//a/b/merges", "repos/a/b/issues/../merges", "$PR/merge", "\"repos/a/b/pulls/${PR:?}/merge\"", "repos/$R/pulls/${PR##*/}/merge", "repos/a/b/pulls/$(gh pr list | head -1)/merge"].map((path) => `x=$(gh api ${path} -X PUT)`),
  ];
  const allowed = [
    "gh pr view 4", "gh pr -R a/b view 4", "gh pr list --search merge", "gh pr create --title 'merge names'", "gh pr list", "git commit -m 'main menu'", "git commit -am 'no change'", "git commit -m 'add -n flag'", 'git commit -m "mention --no-verify"', "git push origin HEAD:refs/heads/factory/T-001",
    "git push origin maintenance", "git log main", "git fetch origin main", "echo 'gh pr merge is not allowed'", "gh api repos/a/b/pulls/4",
    "node factory/cli.mjs merge T-001", "gh api repos/a/b", "gh api repos/a/b/git/refs/heads/main", "gh api repos/a/b/contents/docs/merge.md", "gh api -X GET repos/a/b/branches -f per_page=5", "gh api repos/a/b/actions/workflows", "gh api repos/a/b/tags",
    "gh api graphql -f query='query { repository(owner: \"a\", name: \"b\") { ref(qualifiedName: \"main\") { id } deleteBranchOnMerge } }'", "gh api repos/a/b/issues/4/comments -f body='restore/ and git/refs'", "gh api repos/$R/issues/4/comments -f body=hi", "git push -u origin factory/T-002", "git push --dry-run origin x", "git push origin fix/restore/x", "git push origin fix/main-menu", "git commit -m 'Say so, then gh pr merge is refused'",
    "gh api \"repos/$(gh repo view --json nameWithOwner -q .nameWithOwner)/issues/4/comments\" -f body=x", "gh api repos/a/b/contents/docs/merges.md", "gh api -X POST repos/a/b/actions/workflows/x.yml/dispatches -f ref=x", "gh api -X DELETE repos/a/b/labels/merges", "gh api repos/${R##*:}/issues/4/comments -f body=x", ...["the rulesets page", "Refuse merges", "see repos/a/b/pulls/4/merge now"].map((text) => `bash -lc "gh api repos/a/b/issues/4/comments -f body=\\"${text}\\""`), `gh api repos/a/b/issues/4/comments -f body="$(cat <<'EOF'\nSee "the statuses page" and "merges".\nEOF\n)"`, "gh api -f body='/merges /rulesets, see repos/a/b/pulls/4/merge and -X PUT' repos/a/b/issues/4/comments", ...["branches/main/protection", "contents/docs/protection.md", "contents/rulesets", "contents/pulls/4/merge", "git/refs/heads/merges", "git/refs/heads/x/statuses", "commits/x/check-runs", "labels/merges"].flatMap((path) => ["a/b", "$R", "$O/b", "{owner}/{repo}"].map((repo) => `gh api -X GET "repos/${repo}/${path}?per_page=5" --jq .url`)),
  ];
  for (const command of blocked) assert.ok(verdict(command), `should block: ${command}`);
  for (const command of allowed) assert.equal(verdict(command), null, `should allow: ${command}`);
});

test("the guard answers each agent in its own format", () => {
  const claude = answer({ tool_name: "Bash", tool_input: { command: "gh pr merge 1" } }, "claude");
  assert.equal(claude.hookSpecificOutput.permissionDecision, "deny");
  assert.match(claude.hookSpecificOutput.permissionDecisionReason, /node factory\/cli\.mjs merge <id>/);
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
