import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

let box;
beforeEach(() => {
  box = makeSandbox();
});
afterEach(() => box.close());

function reject(entry, reason, gates = "no") {
  const result = box.newTicket({ touch: `src/main.mjs, ${entry}`, gates });
  refused(result, reason);
  assert.equal(result.status, 1);
  assert.ok(result.output.includes(entry), result.output);
  assert.equal(box.run("git", ["ls-remote", "--heads", "origin", "factory/*"]).output, "");
}

test("only the factory writes tickets and proof even with gates enabled", () => {
  for (const entry of ["tickets/T-001.md", "tickets/**", "tickets/TEMPLATE.md.bak", "tickets/{TEMPLATE,other}.md", "proof/**", "proof/T-001/note.txt"]) {
    reject(entry, /only the factory writes to these folders/i, "yes");
  }
});

test("the exact template and protected paths need gates", () => {
  const entries = ["tickets/TEMPLATE.md", "factory/cli.mjs", "factory/**", "factory.config.json"];
  for (const entry of entries) reject(entry, /gates: yes/);
  accepted(box.newTicket({ touch: entries.join(", "), gates: "yes" }));
});

test("wildcards can span protected and ordinary files", () => {
  accepted(box.newTicket({ touch: "docs/**, **/*.md, {factory,src}/**" }));
});

test("new uses the project's protected list and always protects the template", () => {
  box.seedProject({ "factory.config.json": JSON.stringify({ protected: ["private/**", "docs/?.md"] }) });
  for (const entry of ["private/**", "private/key.txt", "docs/a.md", "tickets/TEMPLATE.md"]) reject(entry, /gates: yes/);
  accepted(box.newTicket({ touch: "factory/**, docs/*.md" }));
});

test("every alternative in a brace list must be forbidden to refuse the entry", () => {
  reject("{tickets,proof}/**", /only the factory writes/i, "yes");
  for (const entry of ["{factory.config,.claude/settings}.json", "{factory,.github}/**", "{factory/cli.mjs,.githooks/pre-push}", "{proof,factory}/**"]) {
    reject(entry, /gates: yes/);
  }
  accepted(box.newTicket({ touch: "{proof,src}/**, {factory/cli.mjs,README.md}, {AGENTS,CLAUDE}.md" }));
});

test("protected globs cover narrower wildcards at any depth", () => {
  box.seedProject({ "factory.config.json": JSON.stringify({ protected: ["db/**/*.sql", "infra/*", "src/x.js"] }) });
  for (const entry of ["db/migrations/*.sql", "db/?.sql", "infra/*.tf"]) reject(entry, /gates: yes/);
  accepted(box.newTicket({ touch: "db/**/*, infra/**/*.tf, db/*.{sql,txt}, src/?.js" }));
});
