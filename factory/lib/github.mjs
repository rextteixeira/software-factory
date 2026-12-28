import { spawnSync } from "node:child_process";
import { git, Stop } from "./shell.mjs";

export function repoSlug(cwd = process.cwd()) {
  const url = git(["remote", "get-url", "origin"], { cwd, allowFail: true }) ?? "";
  return /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)?.[1] ?? null;
}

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
  const found = JSON.parse(gh(["pr", "list", "-R", slug, "--head", branch, "--state", "open", "--json", "number,url,isDraft,headRefOid"]));
  return found[0] ?? null;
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
  return `**${entry.by}:** ${entry.summary}\n\nTried to break it with:\n${tried}`;
}

export function pullBody({ change, proof, problems, slug, builders }) {
  const { ticket, id, headSha, fingerprint } = change;
  const current = (entry) => entry.fingerprint === fingerprint;
  const evidence = proof.evidence.filter(current);
  const reviews = proof.reviews.filter(current);
  const overrules = proof.overrules.filter(current);
  const flags = [
    ticket.gates && "**This changes the factory's own rules. Read the diff yourself before merging.**",
    ticket.changesTests && "**This changes existing tests. Check that they still test the right thing.**",
    ticket.risk === "high" && "**High risk ticket.**",
    ...overrules.map((entry) => `**Rex overruled a reviewer:** ${entry.why}`),
  ].filter(Boolean);
  return [
    problems.length ? `## Not proven yet\n\n${problems.map((item) => `- ${item.message}`).join("\n")}` : "## Proven, waiting for Rex to merge",
    flags.join("\n\n"),
    `## What changes\n\n${ticket.outcome}`,
    `## Results to check\n\n${ticket.doneWhen.map((item, index) => `${index + 1}. ${item}`).join("\n")}`,
    evidence.length && `## Evidence\n\n${evidence.map((entry) => evidenceRow(entry, slug, headSha, id)).join("\n\n")}`,
    reviews.length && `## Review\n\n${reviews.map(reviewRow).join("\n\n")}`,
    `Built by ${builders.join(", ") || "nobody yet"}. Full ticket: \`tickets/${id}.md\`. Proof is for code \`${fingerprint}\`.`,
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ].filter(Boolean).join("\n\n");
}
