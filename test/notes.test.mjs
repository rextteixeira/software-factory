import test from "node:test";
import assert from "node:assert/strict";
import { pullBody } from "../factory/lib/github.mjs";
import { open } from "../factory/lib/context.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

test("an approval with notes counts, and the lead sees them until a ticket takes them over", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const lead = (...args) => box.factory("claude", "lead")(args);
  const shows = (pattern, ...args) => {
    const result = lead(...args);
    accepted(result);
    assert.match(result.output, pattern);
  };
  const id = "T-001";
  accepted(box.newTicket());
  accepted(box.build(id));
  accepted(box.prove(id));
  shows(/^No notes for later\.\n$/, "notes");
  assert.doesNotMatch(lead("status").output, /notes/);
  const secret = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  for (const text of [`key ${secret}`, ["", "Users", "someone", "notes.txt"].join("/")]) {
    refused(box.review(id, "claude", ["--later", "fine", "--later", text]), /Not saved/);
  }
  refused(box.review(id, "claude", ["--later", " "]), /note is empty/);
  shows(/^No notes for later\.\n$/, "notes");
  refused(box.gate(id), /\[review\]/);

  const later = ["--later", "Trim the name", "--later", "Greet two people"];
  const { folder, ...approved } = box.review(id, "claude", later);
  accepted(approved);
  accepted(box.gate(id));
  const view = open({ cwd: folder });
  const body = pullBody({ change: view.change, proof: view.proof, lane: view.lane, problems: [], slug: "a/b", builders: ["codex"] });
  assert.match(body, /## For later\n\n- Trim the name\n- Greet two people/);
  accepted(box.review(id, "claude", later));

  const both = /1\. T-001: Trim the name\n\s*2\. T-001: Greet two people\n/;
  shows(both, "notes");
  shows(both, "finish", id);
  shows(both, "report");
  shows(/2 notes for later\. Run: node factory\/cli\.mjs notes/, "status");

  for (const touch of ["src/names.mjs", "src/people.mjs"]) accepted(box.newTicket({ touch }));
  for (const numbers of ["1,3", "", "one", "1,,2"]) refused(lead("notes", "--done", numbers, "--ticket", "T-002"), /not an open note/);
  refused(lead("notes", "--done", "1"), /--ticket/);
  refused(lead("notes", "--done", "1", "--ticket", "T-020"), /T-020 is not a ticket/);
  shows(both, "notes");
  const closing = ["T-002", "T-003"].map((ticket) => `"${process.execPath}" factory/cli.mjs notes --done 1 --ticket ${ticket} &`);
  const race = box.run("/bin/bash", ["-c", `${closing.join(" ")} wait`]).output;
  assert.deepEqual([race.match(/^Closed 1\./gm)?.length, race.match(/1 is not an open note/g)?.length], [1, 1], race);
  refused(lead("notes", "--done", "1,2", "--ticket", "T-002"), /1 is not an open note/);
  shows(/^\s*2\. T-001: Greet two people\n$/, "notes");
  shows(/1 note for later\./, "status");
});
