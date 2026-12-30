import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git, Stop } from "../lib/shell.mjs";
import { CONFIG_FILE, DEFAULTS, readJson } from "../lib/config.mjs";
import { listProblems } from "../lib/lane.mjs";
import { bookProblems } from "../lib/rules.mjs";
import { parseTicket, ticketProblems } from "../lib/ticket.mjs";
import { AGENTS } from "../lib/agent.mjs";
import { gh, repoSlug, WORKFLOWS, workflowLink } from "../lib/github.mjs";
import { showLines } from "../lib/context.mjs";

const HOOKS = ["pre-commit", "commit-msg", "pre-push"];
const REQUIRED = ["checks", "proof"];
const ACTIONS_APP = 15368;

function hookFolder(cwd) {
  return resolve(cwd, git(["rev-parse", "--git-path", "hooks"], { cwd }));
}

function callsFactory(folder, name) {
  return [folder, dirname(folder)]
    .map((place) => join(place, name))
    .some((file) => existsSync(file) && readFileSync(file, "utf8").includes(`factory/cli.mjs hook ${name}`));
}

export function setup({ cwd }) {
  const folder = hookFolder(cwd);
  const others = existsSync(folder) ? readdirSync(folder).filter((name) => !name.endsWith(".sample")) : [];
  if (others.length && !HOOKS.every((name) => callsFactory(folder, name))) {
    throw new Stop(`This project already runs its own git hooks from ${folder}. Turning the factory's on would switch those off, so nothing was changed.\nAdd these lines to the matching files there, then run setup again:\n${HOOKS.map((name) => `  ${name}: node factory/cli.mjs hook ${name} "$@"`).join("\n")}`);
  }
  if (!others.length) git(["config", "core.hooksPath", ".githooks"], { cwd });
  return `Hooks are on.\n${doctor({ cwd })}`;
}

function workflowProblem(cwd, slug) {
  const found = WORKFLOWS.map((name) => {
    const wanted = readFileSync(join(cwd, "factory/templates/workflows", name), "utf8");
    const live = git(["show", `origin/main:.github/workflows/${name}`], { cwd, allowFail: true });
    if (live === null) return `Rex opens this link and presses Commit changes, twice:\n${slug ? workflowLink(slug, name, wanted) : "    (needs a GitHub remote first)"}`;
    return live.trimEnd() === wanted.trimEnd() ? null : `.github/workflows/${name} on main differs from factory/templates/workflows/${name}. See "Changing the GitHub checks" in the software-factory design notes.`;
  });
  return found.filter(Boolean).join("\n") || null;
}

function mergeRules(slug) {
  const text = gh(["api", `repos/${slug}/rules/branches/main`], { allowFail: true });
  return text ? JSON.parse(text) : [];
}

export function doctor({ cwd }) {
  const slug = repoSlug(cwd);
  const rules = slug ? mergeRules(slug) : [];
  const checks = rules.find((rule) => rule.type === "required_status_checks")?.parameters.required_status_checks ?? [];
  git(["fetch", "-q", "origin"], { cwd, allowFail: true });
  const workflow = workflowProblem(cwd, slug);
  const facts = [
    ["Node 22 or newer", Number(process.versions.node.split(".")[0]) >= 22, "Install the current version from nodejs.org."],
    ["Git hooks are on", HOOKS.every((name) => callsFactory(hookFolder(cwd), name)), "Run: node factory/cli.mjs setup"],
    ["Repo is on GitHub", Boolean(slug), "Add a GitHub remote called origin."],
    ["GitHub runs the checks", workflow === null, workflow],
    ["GitHub blocks merges without proof", REQUIRED.every((name) => checks.some((item) => item.context === name)), "Rex runs this once: node factory/cli.mjs protect"],
    ["Rules and tickets are valid", selfProblems(cwd).length === 0, "Run: node factory/cli.mjs selfcheck"],
  ];
  const probe = fileURLToPath(new URL("../lib/codex-hooks.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [probe], { cwd, encoding: "utf8", timeout: 11_000 });
  const guard = result.status === 0 && result.stdout.trim() || "?   Couldn't check Codex because the hook check failed. Look in Codex with /hooks.";
  const lines = facts.map(([name, ok, fix]) => `${ok ? "ok " : "x  "} ${name}${ok ? "" : `. ${fix}`}`);
  return [...lines, guard].join("\n");
}

export function protect({ cwd }) {
  const slug = repoSlug(cwd);
  if (!slug) throw new Stop("This repo has no GitHub remote.");
  git(["fetch", "-q", "origin"], { cwd });
  const workflow = workflowProblem(cwd, slug);
  if (workflow) throw new Stop(`Nothing was changed, because the right checks aren't on main yet. ${workflow}`);
  const existing = JSON.parse(gh(["api", `repos/${slug}/rulesets`])).find((item) => item.name === "factory");
  const body = {
    name: "factory",
    target: "branch",
    enforcement: "active",
    bypass_actors: [],
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [
      { type: "deletion" },
      { type: "non_fast_forward" },
      { type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: true, allowed_merge_methods: ["squash"] } },
      { type: "required_status_checks", parameters: { strict_required_status_checks_policy: true, do_not_enforce_on_create: false, required_status_checks: REQUIRED.map((context) => ({ context, integration_id: ACTIONS_APP })) } },
    ],
  };
  const path = existing ? `repos/${slug}/rulesets/${existing.id}` : `repos/${slug}/rulesets`;
  gh(["api", "-X", existing ? "PUT" : "POST", path, "--input", "-"], { input: JSON.stringify(body) });
  gh(["repo", "edit", slug, "--enable-auto-merge=false", "--delete-branch-on-merge", "--enable-squash-merge", "--enable-merge-commit=false", "--enable-rebase-merge=false"]);
  return `GitHub now refuses any merge into main of ${slug} without passing checks and proof. This applies to Rex too.`;
}

function selfProblems(cwd) {
  const config = { ...DEFAULTS, ...readJson(join(cwd, CONFIG_FILE)) };
  const template = parseTicket(readFileSync(join(cwd, "tickets/TEMPLATE.md"), "utf8"));
  const found = [...bookProblems(readJson(join(cwd, "factory/rules.json"))), ...ticketProblems(template, DEFAULTS).map((text) => `tickets/TEMPLATE.md ${text}`)];
  found.push(...listProblems(config.fullLane ?? {}).map((text) => `${CONFIG_FILE} ${text}`));
  if (!config.checks.length) found.push(`${CONFIG_FILE} lists no checks`);
  for (const agent of AGENTS) if (!config.agents[agent]) found.push(`${CONFIG_FILE} has no settings for ${agent}`);
  for (const file of [".claude/settings.json", ".codex/hooks.json", ".agents/hooks.json"]) readJson(join(cwd, file));
  const guide = readFileSync(join(cwd, "AGENTS.md"), "utf8");
  const skills = join(cwd, ".agents/skills");
  for (const name of readdirSync(skills).filter((item) => item.startsWith("factory-"))) {
    const text = readFileSync(join(skills, name, "SKILL.md"), "utf8");
    if (!text.startsWith(`---\nname: ${name}\ndescription: `)) found.push(`${name} needs a name and description at the top`);
    if (!guide.includes(`.agents/skills/${name}/SKILL.md`)) found.push(`AGENTS.md does not mention ${name}, so Codex may never find it`);
  }
  return found;
}

export function selfcheck({ cwd }) {
  const problems = selfProblems(cwd);
  if (problems.length) throw new Stop(showLines(problems));
  return "The factory's own files are valid.";
}
