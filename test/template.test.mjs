import test, { beforeEach, afterEach } from "node:test";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox } from "./helpers/sandbox.mjs";

const template = "tickets/TEMPLATE.md";
const edit = { [template]: "Updated instructions\n" };
let box;

beforeEach(() => {
  box = makeSandbox();
});
afterEach(() => box.close());

function seedProject(files) {
  const cwd = box.worktree("fixture");
  const git = (...args) => box.run("git", args, { cwd });
  box.write(cwd, files);
  git("add", "-A");
  git("commit", "-qm", "Project defaults");
  git("push", "-q", "origin", "HEAD:refs/heads/fixture");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/fixture");
}

function ticket(touch = template, gates = "yes") {
  accepted(box.newTicket({ kind: "chore", verify: "", touch, gates }));
}

test("a gates ticket can edit the named template", () => {
  ticket();
  accepted(box.build("T-001", edit));
});

for (const custom of [false, true]) {
  test(`template protection survives ${custom ? "custom" : "default"} protected paths`, () => {
    if (custom) seedProject({ "factory.config.json": JSON.stringify({ protected: ["factory/**"], checks: ["npm test"] }) });
    ticket(template, "no");
    refused(box.build("T-001", edit), /\[protected\] tickets\/TEMPLATE\.md /);
  });
}

for (const touch of ["tickets/**", "src/greet.mjs"]) {
  test(`touch: ${touch} does not name the template`, () => {
    ticket(touch);
    refused(box.build("T-001", edit), /\[scope\] tickets\/TEMPLATE\.md /);
  });
}

test("other tickets, template lookalikes and unrelated proof stay locked", () => {
  const paths = ["tickets/T-001.md", "tickets/T-002.md", "tickets/other.md", "tickets/TEMPLATE.md.bak", "tickets/x/TEMPLATE.md", "proof/T-001/review-a.json"];
  seedProject({ "tickets/T-001.md": "Finished ticket\n", "tickets/T-002.md": "Another ticket\n" });
  ticket(paths.join(", "));
  const result = box.build("T-003", Object.fromEntries(paths.map((path) => [path, "Changed\n"])));
  for (const path of paths) refused(result, new RegExp(`\\[scope\\] ${path.replaceAll(".", "\\.")} `));
});

for (const rename of [false, true]) {
  test(rename ? "a lowercase template is refused" : "the template cannot be deleted", () => {
    ticket(`${template}, tickets/template.md`);
    const taken = box.take("T-001", "builder", "codex");
    accepted(taken);
    const options = { cwd: taken.folder };
    const git = (...args) => box.as("codex", "builder")("git", args, options);
    if (rename) git("mv", template, "tickets/template.md");
    else git("rm", template);
    git("commit", "-qm", "Change template path");
    const result = box.factory("codex", "builder")(["submit", "T-001"], options);
    refused(result, rename ? /\[scope\] tickets\/template\.md / : /\[scope\] tickets\/TEMPLATE\.md /);
  });
}
