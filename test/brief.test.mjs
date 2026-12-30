import test from "node:test";
import assert from "node:assert/strict";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

function setup(t) {
  const box = makeSandbox();
  t.after(() => box.close());
  accepted(box.newTicket());
  return { box, lead: box.factory("claude", "lead") };
}

test("brief explains why a parked ticket needs Rex", (t) => {
  const { lead } = setup(t);
  accepted(lead(["park", "T-001", "--why", "choose a greeting"]));
  const result = lead(["brief", "T-001"]);
  accepted(result);
  assert.match(result.output, /T-001 is parked\. Next step: rex\. choose a greeting/);
});

test("brief shows the same detail as status after finish", (t) => {
  const { box, lead } = setup(t);
  accepted(box.build("T-001"));
  accepted(box.prove("T-001"));
  accepted(box.review("T-001"));
  accepted(lead(["finish", "T-001"]));
  assert.match(lead(["status"]).output, /ready to merge/);
  const result = lead(["brief", "T-001"]);
  accepted(result);
  assert.match(result.output, /T-001 is proven\. Next step: rex\. ready to merge/);
});

test("brief refuses a missing branch or a stopped factory", (t) => {
  const { lead } = setup(t);
  refused(lead(["brief", "T-999"]), /has no open branch/);
  accepted(lead(["stop", "--why", "lunch"]));
  refused(lead(["brief", "T-001"]), /factory is stopped: lunch/);
});

test("only builders can bring main into their branch", (t) => {
  const { lead } = setup(t);
  for (const role of ["builder", "checker", "verifier", "reviewer"]) {
    const result = lead(["brief", "T-001", "--as", role]);
    accepted(result);
    const { task } = JSON.parse(result.output);
    assert.match(task, /never push to main/i);
    if (role === "builder") {
      assert.match(task, /Never merge the pull request or anything into main/);
      assert.match(task, /You may run git merge origin\/main to bring main into your own branch/);
    } else {
      assert.match(task, /Never merge\./);
      assert.doesNotMatch(task, /git merge origin\/main/);
    }
  }
});
