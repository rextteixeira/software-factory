import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const approve = "Open Terminal in the project folder, run codex, type /hooks, and trust the hook that runs factory/hooks/guard.mjs.";
const unknown = (why) => `?   We couldn't check whether Codex trusts the command guard because ${why}. Look in Codex with /hooks.`;
const invalid = unknown("the reply was unexpected");

function describe(result) {
  const project = result?.data?.[0];
  if (!Array.isArray(result?.data) || !Array.isArray(project?.hooks) || (project.cwd && project.cwd !== process.cwd())) return invalid;
  if (project.errors?.length) return unknown("Codex reported errors loading hooks");
  const commands = project.hooks.filter((hook) => !["mcpTool", "prompt", "agent"].includes(hook?.handlerType));
  if (commands.some((hook) => typeof hook?.command !== "string")) return invalid;
  const guard = commands.find(({ command, source, trustStatus }) => {
    if (source && source !== "project" && trustStatus !== "managed") return false;
    return /(?:^|[\s"'/])factory\/hooks\/guard\.mjs(?:["'\s]|$)/.test(command);
  });
  if (!guard) return `x   Codex doesn't see the command guard. Trust the folder in Codex first. ${approve}`;
  const { enabled, trustStatus } = guard;
  if (typeof enabled !== "boolean" || !["trusted", "managed", "untrusted", "modified"].includes(trustStatus)) return invalid;
  if (enabled && ["trusted", "managed"].includes(trustStatus)) return "ok  Codex trusts the command guard";
  const state = enabled ? trustStatus : `disabled (${trustStatus})`;
  return `x   Codex command guard is ${state}. ${approve}${enabled ? "" : " Enable it too."}`;
}

const server = spawn("codex", ["app-server"], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
let answer;
function killGroup() {
  if (!server.pid) return;
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function stop(reason) {
  answer = reason;
  killGroup();
  server.stdout.destroy();
  server.stdin.destroy();
}

server.once("exit", killGroup);
const deadline = AbortSignal.timeout(10_000);
deadline.addEventListener("abort", () => stop(unknown("Codex did not finish within 10 seconds")));
server.on("error", (error) => stop(unknown(error.code === "ENOENT" ? "codex was not found" : error.message)));
server.stdin.on("error", () => stop(unknown("Codex closed its input")));
server.on("close", (code) => {
  if (code !== 0 && !answer?.startsWith("?")) answer = unknown(`Codex exited with code ${code}`);
  console.log(answer ?? invalid);
});

const send = (message) => server.stdin.write(JSON.stringify(message) + "\n");
send({ id: 1, method: "initialize", params: { clientInfo: { name: "factory-doctor", version: "1.0.0" } } });
let expected = 1;
createInterface({ input: server.stdout }).on("line", (line) => {
  if (answer) return;
  try {
    const message = JSON.parse(line);
    if (message.method && message.id === undefined) return;
    if (message.id !== expected || !message.result) return stop(unknown("Codex rejected the request"));
    if (expected === 1) {
      expected = 2;
      send({ method: "initialized" });
      send({ id: 2, method: "hooks/list", params: { cwds: [process.cwd()] } });
    } else {
      answer = describe(message.result);
      server.stdin.end();
    }
  } catch {
    stop(invalid);
  }
});
