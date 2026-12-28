import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";

export const AGENTS = ["claude", "codex", "antigravity"];

const PROGRAMS = { claude: "claude", codex: "codex", agy: "antigravity", antigravity: "antigravity" };
const SIGNS = [
  ["codex", "CODEX_THREAD_ID"],
  ["antigravity", "ANTIGRAVITY_CONVERSATION_ID"],
  ["claude", "CLAUDECODE"],
];
const SESSIONS = {
  claude: ["T3CODE_THREAD_ID", "CLAUDE_CODE_SESSION_ID"],
  codex: ["T3CODE_THREAD_ID", "CODEX_THREAD_ID"],
  antigravity: ["T3CODE_THREAD_ID", "ANTIGRAVITY_CONVERSATION_ID"],
};

function readProcess(pid) {
  const result = spawnSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], { encoding: "utf8" });
  const match = /^\s*(\d+)\s+(.*)$/m.exec(result.stdout ?? "");
  return match && { parent: Number(match[1]), name: basename(match[2].trim()) };
}

export function agentFromProcesses(pid = process.pid, read = readProcess) {
  let current = pid;
  for (let step = 0; step < 25 && current > 1; step += 1) {
    const found = read(current);
    if (!found) return null;
    if (PROGRAMS[found.name]) return PROGRAMS[found.name];
    current = found.parent;
  }
  return null;
}

export function whoAmI(env = process.env, fromProcesses = agentFromProcesses) {
  const name =
    fromProcesses() ?? SIGNS.find(([, variable]) => env[variable])?.[0] ?? "rex";
  const raw = (SESSIONS[name] ?? []).map((variable) => env[variable]).find(Boolean);
  const session = raw ? createHash("sha256").update(raw).digest("hex").slice(0, 10) : "none";
  return { name, session };
}
