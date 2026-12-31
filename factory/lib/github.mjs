import { spawnSync } from "node:child_process";
import { git, Stop } from "./shell.mjs";
import { showLane } from "./lane.mjs";

export function repoSlug(cwd = process.cwd()) {
  const url = git(["remote", "get-url", "origin"], { cwd, allowFail: true }) ?? "";
  return /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)?.[1] ?? null;
}

export const ACTIONS_APP = 15368;
export const WORKFLOWS = ["factory-checks.yml", "factory-proof.yml"];

export function workflowLink(slug, name, content) {
  const query = new URLSearchParams({ filename: `.github/workflows/${name}`, value: content });
  return `https://github.com/${slug}/new/main?${query}`;
}

export function gh(args, { input, allowFail = false } = {}) {
  const result = spawnSync("gh", args, { encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    if (allowFail) return null;
    throw new Stop(`gh ${args.slice(0, 2).join(" ")} failed: ${(result.stderr || result.error?.message || "").trim()}`);
  }
  return result.stdout.trim();
}

export function findPull(slug, branch) {
  const found = JSON.parse(gh(["pr", "list", "-R", slug, "--head", branch, "--base", "main", "--state", "open", "--json", "number,url,isDraft,headRefOid"]));
  return found[0] ?? null;
}

export function pullChecks(slug, pull, branch) {
  const endpoint = `repos/${slug}/commits/${pull.headRefOid}/check-runs?filter=all&per_page=100`;
  const pages = JSON.parse(gh(["api", endpoint, "--paginate", "--slurp"]));
  const latest = new Map();
  for (const page of pages) {
    for (const run of page.check_runs) {
      if (run.app?.id !== ACTIONS_APP) continue;
      if (run.head_sha && run.head_sha !== pull.headRefOid) continue;
      if (!latest.has(run.name) || run.id > latest.get(run.name).id) latest.set(run.name, run);
    }
  }
  const waiting = [];
  const failed = [];
  for (const name of ["checks", "proof"]) {
    const run = latest.get(name);
    if (run?.status !== "completed") waiting.push(name);
    else if (run.conclusion !== "success") failed.push(`${name} (${run.conclusion ?? "unknown"})`);
  }
  if (failed.length) return { next: "lead", detail: `GitHub checks failed: ${failed.join(", ")}. ${pull.url}` };
  if (waiting.length) return { next: "github", detail: `GitHub is still checking: ${waiting.join(", ")}. ${pull.url}` };
  const current = findPull(slug, branch);
  if (!current || current.number !== pull.number || current.headRefOid !== pull.headRefOid || current.isDraft) {
    throw new Stop(`The pull request changed while reading GitHub checks. Run status again. ${pull.url}`);
  }
  return { next: "lead", mergePull: pull.number, detail: `Run: node factory/cli.mjs merge ${branch.replace("factory/", "")}. ${pull.url}` };
}

function evidenceRow(entry, slug, sha, id) {
  const covers = entry.covers.join(", ");
  if (entry.kind === "picture") {
    return `**Result ${covers}**, picture by ${entry.by}: ${entry.note}\n\n![${entry.note}](https://github.com/${slug}/raw/${sha}/proof/${id}/${entry.file})`;
  }
  const where = entry.local ? `Only run on Rex's Mac: ${entry.local}` : "GitHub runs this again";
  return `**Result ${covers}**, run by ${entry.by}. ${where}.\n\n\`\`\`text\n$ ${entry.command}\n${entry.output.trim().slice(-1200)}\n\`\`\``;
}

function reviewRow(entry) {
  const tried = entry.tried.map((item) => `- ${item}`).join("\n");
  return `**${entry.by}:** ${entry.summary}\n\nWhat was run, and what happened:\n${tried}`;
}

export function pullBody({ change, proof, lane, warning, problems, slug, builders }) {
  const { ticket, id, headSha, fingerprint, added } = change;
  const current = (entry) => entry.fingerprint === fingerprint;
  const evidence = proof.evidence.filter(current);
  const reviews = proof.reviews.filter(current);
  const overrules = proof.overrules.filter(current);
  const later = [...new Set(proof.reviews.flatMap((entry) => entry.later ?? []))];
  const flags = [
    warning && `**${warning}**`,
    ticket.gates && "**This changes the factory's own rules. The lead reads the whole diff before merging.**",
    ticket.changesTests && "**This changes existing tests. Check that they still test the right thing.**",
    lane.name === "full" && `**This is in the ${showLane(lane)}.** It needs proof from one agent and a review from another.`,
    ...overrules.map((entry) => `**Rex overruled a reviewer:** ${entry.why}`),
  ].filter(Boolean);
  return [
    problems.length ? `## Not proven yet\n\n${problems.map((item) => `- ${item.message}`).join("\n")}` : "## Local proof complete",
    flags.join("\n\n"),
    `## What changes\n\n${ticket.outcome}`,
    added.length && `## Files the builder added to the ticket\n\n${added.map(({ path, reason }) => `- \`${path}\`: ${reason}`).join("\n")}`,
    `## Results to check\n\n${ticket.doneWhen.map((item, index) => `${index + 1}. ${item}`).join("\n")}`,
    evidence.length && `## Evidence\n\n${evidence.map((entry) => evidenceRow(entry, slug, headSha, id)).join("\n\n")}`,
    reviews.length && `## Review\n\n${reviews.map(reviewRow).join("\n\n")}`,
    later.length && `## For later\n\n${later.map((item) => `- ${item}`).join("\n")}`,
    `Built by ${builders.join(", ") || "nobody yet"}. Full ticket: \`tickets/${id}.md\`. Proof is for code \`${fingerprint}\`.`,
    `The factory merges this pull request with \`node factory/cli.mjs merge ${id}\` once it is proven and GitHub is green. It saves restore points first, so Rex can always go back.`,
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ].filter(Boolean).join("\n\n");
}
