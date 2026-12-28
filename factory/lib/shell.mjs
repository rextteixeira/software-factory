import { spawnSync } from "node:child_process";
import { homedir } from "node:os";

export class Stop extends Error {}

const GIT_CONTEXT = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"];

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const name of GIT_CONTEXT) delete env[name];
  return { ...env, ...extra };
}

export function git(args, { cwd = process.cwd(), input, binary = false, allowFail = false, index, insideHook = false } = {}) {
  const invoke = () => spawnSync("git", args, {
    cwd,
    input,
    encoding: binary ? "buffer" : "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: insideHook ? process.env : cleanEnv(index ? { GIT_INDEX_FILE: index } : {}),
  });
  let result = invoke();
  if (args[0] === "fetch") {
    for (let attempt = 1; attempt < 5; attempt++) {
      if (result.status === 0 || !/cannot lock ref\b/.test(result.stderr)) break;
      result = invoke();
    }
  }
  if (result.status !== 0) {
    if (allowFail) return null;
    throw new Stop(`git ${args.slice(0, 3).join(" ")} failed: ${String(result.stderr).trim()}`);
  }
  return binary ? result.stdout : result.stdout.replace(/\n$/, "");
}

export function run(command, { cwd = process.cwd(), minutes = 10 } = {}) {
  const started = Date.now();
  const result = spawnSync("/bin/bash", ["-c", command], {
    cwd,
    encoding: "utf8",
    timeout: minutes * 60_000,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
    env: cleanEnv({ CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" }),
  });
  const timedOut = result.error?.code === "ETIMEDOUT";
  return {
    exit: timedOut ? 124 : (result.status ?? 1),
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    timedOut,
  };
}

export function redact(text, cwd = process.cwd()) {
  return text.replaceAll(cwd, ".").replaceAll(homedir(), "~");
}

export function shorten(text, limit = 4000) {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.4);
  return `${text.slice(0, head)}\n[... ${text.length - limit} characters cut ...]\n${text.slice(head - limit)}`;
}
