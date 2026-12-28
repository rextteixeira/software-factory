import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSandbox } from "./helpers/sandbox.mjs";

let box;
before(() => {
  box = makeSandbox();
  mkdirSync(join(box.root, "without-codex"));
  const git = box.run("/bin/sh", ["-c", "command -v git"]).output.trim();
  symlinkSync(git, join(box.root, "without-codex/git"));
  writeFileSync(join(box.root, "codex"), `#!/usr/bin/env node
const { createInterface } = require("node:readline");
const { writeFileSync } = require("node:fs");
const state = process.env.STATE;
if (process.argv.slice(2).join() !== "app-server") process.exit(2);
const send = value => console.log(JSON.stringify(value));
let step = 0;
createInterface({ input: process.stdin }).on("line", line => {
  const { method, id, params } = JSON.parse(line);
  if (method !== ["initialize", "initialized", "hooks/list"][step++]) process.exit(3);
  if (method === "initialize") return send({ id, result: {} });
  if (method === "initialized") return;
  if (params.cwds.join() !== process.cwd()) process.exit(4);
  if (state === "hang") {
    writeFileSync("../pid", String(process.pid));
    return setInterval(() => {}, 1000);
  }
  if (state === "orphan") {
    const child = require("node:child_process").spawn("sleep", ["15"], { stdio: "inherit" });
    writeFileSync("../pid", String(child.pid));
    process.exit(6);
  }
  if (state === "fail") process.exit(5);
  if (state === "invalid") return console.log("oops");
  if (state === "error") return send({ id, error: { message: "unsupported" } });
  const command = 'node "$(git rev-parse --show-toplevel)/factory/hooks/guard.mjs" codex';
  const hooks = [{ command: command.replace("guard.mjs", "guard.mjs.other"), trustStatus: "trusted", enabled: true }];
  if (state === "trusted") hooks.push({ handlerType: "mcpTool", server: "s", tool: "t" });
  const source = state === "managed" ? "mdm" : "project";
  if (state !== "missing") hooks.push({ command, source, trustStatus: state === "disabled" ? "trusted" : state, enabled: state !== "disabled" });
  send({ id, result: { data: [{ hooks }] } });
});
`, { mode: 0o755 });
});
after(() => box.close());

function doctor(state) {
  const PATH = state === "absent" ? join(box.root, "without-codex") : box.root + ":" + process.env.PATH;
  const extra = { PATH, STATE: state };
  const { output } = box.run(process.execPath, ["factory/cli.mjs", "doctor"], { extra });
  assert.match(output, /Rules and tickets are valid/);
  return output.split("\n").find(line => line.includes("Codex")) ?? "";
}

for (const state of ["trusted", "managed"]) {
  test(`doctor recognizes a ${state} guard`, () => {
    assert.match(doctor(state), /^ok +Codex trusts the command guard/);
  });
}

test("doctor explains which approval is missing", () => {
  for (const state of ["untrusted", "modified", "disabled", "missing"]) {
    const line = doctor(state);
    assert.match(line, /^x  .*Terminal.*project folder.*codex.*\/hooks.*trust.*factory\/hooks\/guard\.mjs/);
    assert.match(line, state === "missing" ? /doesn't see.*trust the folder/i : new RegExp(state));
  }
});

test("doctor distinguishes failure and unknown responses from missing approval", () => {
  assert.match(doctor("absent"), /^\?  .*codex was not found.*\/hooks/);
  for (const state of ["fail", "invalid", "error", "unknown"]) {
    assert.match(doctor(state), /^\?  .*couldn't check.*Codex.*\/hooks/);
  }
});

test("doctor stops an unresponsive server after ten seconds", () => {
  assert.match(doctor("hang"), /^\?  .*10 seconds.*\/hooks/);
  assert.throws(() => process.kill(Number(readFileSync(join(box.root, "pid"))), 0), { code: "ESRCH" });
});

test("doctor stops children holding output open after Codex exits", () => {
  const start = Date.now();
  assert.match(doctor("orphan"), /^\?  .*code 6.*\/hooks/);
  assert.ok(Date.now() - start < 10_000);
  assert.throws(() => process.kill(Number(readFileSync(join(box.root, "pid"))), 0), { code: "ESRCH" });
});
