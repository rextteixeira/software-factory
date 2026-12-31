import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_FILE, readJson, RULES_FILE } from "../factory/lib/config.mjs";
import { ruleProblems } from "../factory/lib/rules.mjs";
import { parseTicket } from "../factory/lib/ticket.mjs";
import { accepted, refused } from "./helpers/expect.mjs";
import { makeSandbox, TICKET, WORK } from "./helpers/sandbox.mjs";

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const id = "T-001";
const EXTRA = "src/main.mjs";
const MORE = {
  ...WORK,
  [EXTRA]: 'import { greet } from "./greet.mjs";\n\nconsole.log(greet(process.argv[2] ?? "friend"));\n',
};
const adds = (path, reason) => ["--trailer", `Factory-Adds: ${path} because ${reason}`];
const because = { commit: adds(EXTRA, "the default name lives there") };

function project(t, limits) {
  const box = makeSandbox(limits && { limits: { parallel: 4, ...limits } });
  t.after(() => box.close());
  const lead = (...args) => box.factory("claude", "lead")(args);
  const submit = (ticket, cwd, options) => box.factory("codex", "builder")(["submit", ticket], { cwd, ...options });
  const land = (ticket) => {
    const commit = box.run("git", ["commit-tree", `origin/factory/${ticket}^{tree}`, "-p", "origin/main", "-m", ticket]).output.trim();
    box.run("git", ["push", "-q", "--no-verify", "origin", `${commit}:refs/heads/main`]);
  };
  const commit = (cwd, files, ...options) => {
    box.write(cwd, files);
    box.as("codex", "builder")("git", ["add", "-A"], { cwd });
    box.as("codex", "builder")("git", ["commit", "-q", "--allow-empty", "-m", "more", ...options], { cwd });
  };
  const row = (ticket) =>
    lead("status")
      .output.split(/\n(?=T-)/)
      .find((item) => item.includes(`${ticket}  `));
  return { box, lead, submit, commit, row, land };
}

function onGitHub(box) {
  const owner = join(box.root, "github.com/owner");
  mkdirSync(owner, { recursive: true });
  renameSync(join(box.root, "origin.git"), join(owner, "app.git"));
  box.run("git", ["remote", "set-url", "origin", join(owner, "app.git")]);
  box.write(box.root, {
    "bin/gh": '#!/bin/sh\ncase "$1 $2" in\n  "pr list") echo "[]" ;;\n  "pr create") cat > "$ROOT/body"; echo "https://github.com/owner/app/pull/7" ;;\nesac\n',
  });
  chmodSync(join(box.root, "bin/gh"), 0o755);
  return {
    extra: { ROOT: box.root, PATH: `${box.root}/bin:${process.env.PATH}` },
  };
}

test("a change over the line limit passes everywhere, with a warning that names both numbers", (t) => {
  const { box, lead, commit } = project(t, { lines: 11 });
  const warning = /Warning: 12 changed lines, the limit is 11\./;
  accepted(box.newTicket());
  const { folder } = box.take(id, "builder", "codex");
  commit(folder, WORK);
  const github = onGitHub(box);
  for (const command of ["check", "submit"]) {
    const result = box.factory("codex", "builder")([command, id], {
      cwd: folder,
      ...github,
    });
    accepted(result);
    assert.match(result.output, warning, command);
  }
  assert.match(readFileSync(join(box.root, "body"), "utf8"), warning);
  assert.match(lead("status").output, warning);
  accepted(box.review(id));
  accepted(box.gate(id));
  accepted(box.run(process.execPath, ["factory/cli.mjs", "ci-checks", "--base", "origin/main"], { cwd: folder, mayFail: true }));
});

test("a change of exactly the limit prints no warning, and a huge one can still be undone", (t) => {
  const { box, lead, row, land } = project(t, { lines: 12 });
  accepted(box.newTicket());
  const built = box.build(id);
  accepted(built);
  assert.doesNotMatch(built.output + lead("status").output, /Warning/);
  accepted(lead("park", id, "--why", "next case"));
  accepted(box.newTicket({ kind: "refactor", verify: "", touch: "src/list.mjs" }));
  accepted(box.build("T-002", { "src/list.mjs": "export const a = 1;\n".repeat(40) }));
  assert.match(row("T-002"), /Warning: 40 changed lines, the limit is 12\./);
  land("T-002");
  accepted(lead("undo", "T-002", "--rex-said", "undo it"));
});

test("a forgotten file needs a reason in the branch, and the checker and pull request show it", (t) => {
  const { box, lead, submit, commit } = project(t);
  accepted(box.newTicket());
  const { folder, ...first } = box.build(id, MORE);
  refused(first, /\[scope\] src\/main\.mjs is not listed under touch[\s\S]*Factory-Adds: src\/main\.mjs because/);
  const key = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  commit(folder, {}, ...adds(EXTRA, `of ${key}`));
  const leaked = box.factory("codex", "builder")(["check", id], { cwd: folder });
  refused(leaked, /\[secret\] A Factory-Adds line in commit/);
  assert.ok(!leaked.output.includes(key));
  commit(folder, {}, ...because.commit);
  const covered = submit(id, folder);
  refused(covered, /\[secret\] A Factory-Adds line in commit/);
  box.run("git", /git (reset --soft [0-9a-f]+\^)/.exec(covered.output)[1].split(" "), { cwd: folder });
  for (const options of [adds(EXTRA, ""), adds(EXTRA, "..."), adds("src", "the default name lives there"), adds("src/*.mjs", "all of it")]) {
    commit(folder, {}, ...options);
    refused(box.factory("codex", "builder")(["check", id], { cwd: folder }), /\[scope\] src\/main\.mjs/);
  }
  commit(folder, {}, ...because.commit);
  const github = onGitHub(box);
  accepted(submit(id, folder, github));
  const shown = /src\/main\.mjs`?: the default name lives there/;
  assert.match(readFileSync(join(box.root, "body"), "utf8"), shown);
  assert.match(JSON.parse(lead("brief", id).output).task, shown);
  assert.ok(!box.run("git", ["log", "--format=%B", `origin/factory/${id}`]).output.includes(key));
  accepted(box.review(id));
  accepted(box.gate(id));
  box.run("git", ["fetch", "-q", "origin"], { cwd: folder });
  box.run("git", ["checkout", "-q", "--detach", `origin/factory/${id}`], {
    cwd: folder,
  });
  commit(folder, {}, ...adds(EXTRA, "of another reason"));
  accepted(submit(id, folder, github));
  refused(box.gate(id), /older review is for different code/);
  assert.match(JSON.parse(lead("brief", id).output).task, /src\/main\.mjs: of another reason/);
});

test("the last reason in one commit counts, and every line in it is checked for secrets", (t) => {
  const { box, lead, submit, commit } = project(t);
  const key = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  accepted(box.newTicket());
  const { folder } = box.take(id, "builder", "codex");
  commit(folder, MORE, ...because.commit);
  const clean = adds(EXTRA, "of the first reason");
  for (const lines of [[...clean, ...adds(EXTRA, `of ${key}`)], [...adds(EXTRA, `of ${key}`), ...clean], [...clean, "--trailer", `Factory-Adds: ${key}`]]) {
    commit(folder, {}, ...lines);
    const leaked = box.factory("codex", "builder")(["check", id], { cwd: folder });
    refused(leaked, /\[secret\] A Factory-Adds line in commit/);
    assert.ok(!leaked.output.includes(key));
    box.run("git", ["reset", "-q", "--hard", "HEAD^"], { cwd: folder });
  }
  commit(folder, {}, ...clean, ...adds(EXTRA, "of the second reason"));
  accepted(submit(id, folder));
  assert.match(JSON.parse(lead("brief", id).output).task, /src\/main\.mjs: of the second reason/);
});

test("whoever records the reason counts as a builder", (t) => {
  const { box } = project(t);
  accepted(box.newTicket());
  accepted(box.build(id, MORE, because));
  const { folder } = box.take(id, "checker", "antigravity");
  box.as("antigravity", "checker")("git", ["commit", "-q", "--allow-empty", "-m", "ok", ...adds(EXTRA, "it is fine")], { cwd: folder });
  refused(box.factory("antigravity", "checker")(["review", id, "--summary", "Read the change and ran it.", "--tried", "an empty name"], { cwd: folder }), /antigravity built this/);
});

test("a reason never opens protected files, tickets or proof", (t) => {
  const { box } = project(t);
  const attempt = (ticket, path, changes = {}) => {
    accepted(box.newTicket({ touch: TICKET.touch, ...changes }));
    return box.build(ticket, { ...WORK, [path]: "note\n" }, { commit: adds(path, "it was forgotten"), session: ticket });
  };
  const refusals = [
    ["factory/note.txt", /\[protected\] factory\/note\.txt/],
    ["tickets/note.txt", /\[scope\] tickets\/note\.txt/],
    ["proof/note.txt", /\[scope\] proof\/note\.txt/],
  ];
  for (const [index, [path, reason]] of refusals.entries()) {
    const ticket = `T-00${index + 1}`;
    refused(attempt(ticket, path), reason);
    accepted(box.factory("claude", "lead")(["park", ticket, "--why", "next case"]));
  }
  refused(attempt("T-004", "tickets/TEMPLATE.md", { gates: "yes" }), /\[scope\] tickets\/TEMPLATE\.md/);
  accepted(box.factory("claude", "lead")(["park", "T-004", "--why", "next case"]));
  accepted(attempt("T-005", "factory/note.txt", { gates: "yes" }));
});

test("an added file belongs to one open ticket at a time", (t) => {
  const { box, lead, submit, commit, row } = project(t, {});
  accepted(box.newTicket());
  accepted(box.newTicket({ touch: "src/*.txt, src/m*.mjs" }));
  const { folder, ...first } = box.build(id, MORE, because);
  refused(first, /\[scope\] src\/main\.mjs[\s\S]*T-002/);
  accepted(lead("park", "T-002", "--why", "later"));
  accepted(submit(id, folder));
  accepted(box.newTicket({ touch: EXTRA }));
  assert.match(row("T-003"), /next: waiting[\s\S]*Waiting for T-001/);
  const late = box.worktree("late");
  refused(box.factory("antigravity", "builder")(["take", "T-003", "--as", "builder"], { cwd: late }), /T-003 waits for T-001/);
  commit(folder, {
    "docs/features/greeting.md": "# Greeting\n\nIt prints Hello Ada!\n",
  });
  accepted(submit(id, folder));
  accepted(lead("close", "T-003", "--why", "next case"));
  accepted(box.newTicket({ kind: "refactor", verify: "", touch: "src/free.mjs" }));
  const same = {
    "src/free.mjs": "export const a = 1;\n",
    [EXTRA]: 'console.log("mine");\n',
  };
  refused(box.build("T-004", same, { ...because, session: "other" }), /\[scope\] src\/main\.mjs[\s\S]*T-001/);
});

test("two builders who add the same file at the same moment can't both have it", (t) => {
  const { box, commit } = project(t, {});
  const starts = [1, 2].map((number) => {
    const ticket = `T-00${number}`;
    accepted(
      box.newTicket({
        kind: "refactor",
        verify: "",
        touch: `src/part-${number}.mjs`,
      }),
    );
    const { folder } = box.take(ticket, "builder", "codex");
    commit(
      folder,
      {
        [`src/part-${number}.mjs`]: "export const a = 1;\n",
        [EXTRA]: `console.log(${number});\n`,
      },
      ...because.commit,
    );
    return `(cd "${folder}"; CODEX_THREAD_ID=1 T3CODE_THREAD_ID=codex-builder "${process.execPath}" factory/cli.mjs submit ${ticket}) &`;
  });
  const { output } = box.run("/bin/bash", ["-c", `${starts.join(" ")} wait`]);
  assert.equal(output.match(/is submitted/g)?.length, 1, output);
  assert.equal(output.match(/\[scope\] src\/main\.mjs/g)?.length, 1, output);
});

test("an added file on main's list puts the ticket in the full lane", (t) => {
  const { box, row } = project(t);
  box.seedProject({
    [CONFIG_FILE]: JSON.stringify({
      ...readJson(join(box.main, CONFIG_FILE)),
      fullLane: { start: "src/main" },
    }),
  });
  accepted(box.newTicket());
  assert.match(row(id), /\(fast lane\)/);
  accepted(box.build(id, MORE, because));
  assert.match(row(id), /next: verifier.*\(full lane, src\/main\.mjs matches start\)/);
});

test("new comments and timers are fine in every language, and the rules that matter stay", () => {
  const book = readJson(join(KIT, RULES_FILE));
  const codes = (path, after) => ruleProblems([{ path, before: "", after }], book).map((item) => item.code);
  const slashes = ["js", "mjs", "cjs", "ts", "tsx", "jsx", "go", "rs", "java", "swift", "kt", "vue", "svelte"];
  for (const kind of slashes) assert.deepEqual(codes(`src/a.${kind}`, " // why this waits\n/* a longer\n   reason */\n"), [], kind);
  for (const kind of ["py", "rb", "sh"]) assert.deepEqual(codes(`src/a.${kind}`, "# why this waits\n    # and this\n"), [], kind);
  const timers = ["setTimeout", "setInterval", "setImmediate", "requestAnimationFrame", "requestIdleCallback"].map((name) => `${name}(tick);\n`).join("");
  for (const kind of ["js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte"]) assert.deepEqual(codes(`src/a.${kind}`, timers), [], kind);
  const kept = {
    secret: `key = ${["AKIA", "IOSFODNN7EXAMPLE"].join("")}`,
    "skipped-test": ["test", 'skip("saves", run);'].join("."),
    "silenced-check": `// ${["eslint", "disable"].join("-")}`,
    "empty-catch": ["try { save(); } catch {", "}"].join(""),
  };
  for (const [code, text] of Object.entries(kept)) assert.deepEqual(codes("src/a.js", `${text}\n`), [code]);
  assert.deepEqual(codes("src/a.py", ["try:\n    save()\nexcept:", " pass\n"].join("")), ["swallowed-exception"]);
});

test("an update removes the old comment and timer rules, but not one the project edited", (t) => {
  const box = makeSandbox();
  t.after(() => box.close());
  const older = join(box.root, "older");
  for (const path of ["factory", ".githooks", ".codex", ".agents", ".claude", "tickets", "AGENTS.md", CONFIG_FILE])
    cpSync(join(KIT, path), join(older, path), {
      recursive: true,
      verbatimSymlinks: true,
    });
  const now = readJson(join(KIT, RULES_FILE));
  const old = ["timers", "comment", "hash-comment"].map((name) => ({
    id: name,
    files: ["**/*.js"],
    pattern: `${name}!`,
    fix: "Leave it out.",
    bad: [`${name}!`],
    good: ["a"],
  }));
  const others = now.rules.filter((rule) => !old.some((item) => item.id === rule.id));
  writeFileSync(join(older, RULES_FILE), JSON.stringify({ ...now, rules: [...others, ...old] }, null, 2));
  for (const edited of [false, true]) {
    const target = join(box.root, `project-${edited}`);
    const git = (...args) => box.run("git", args, { cwd: target });
    const save = () => {
      git("add", "-A");
      git("-c", "core.hooksPath=/dev/null", "commit", "-qm", "save");
    };
    const install = (kit) => accepted(box.run(process.execPath, [join(kit, "factory/cli.mjs"), "install", target], { mayFail: true }));
    mkdirSync(target);
    git("init", "-q", "-b", "main");
    box.write(target, { "README.md": "hi\n" });
    save();
    install(older);
    const file = join(target, RULES_FILE);
    const book = readJson(file);
    if (edited) book.rules.find((rule) => rule.id === "timers").fix = "Ask Rex first.";
    if (edited) writeFileSync(file, JSON.stringify(book, null, 2));
    save();
    git("switch", "-q", "main");
    git("merge", "-q", "factory-setup");
    git("branch", "-qD", "factory-setup");
    install(KIT);
    const left = readJson(file).rules.filter((rule) => old.some((item) => item.id === rule.id));
    assert.deepEqual(
      left.map((rule) => [rule.id, rule.fix]),
      edited ? [["timers", "Ask Rex first."]] : [],
    );
  }
});

const PART = "<!-- factory:start -->\n## Always\n\nRun the script.\n<!-- factory:end -->\n";
const ABOVE = "# Mine\n\nUse tabs.\n\n```sh\nmake\n```\n\n";
const BELOW = "\n## Later notes\n\nBe brief.\n";
const GUIDE = ABOVE + PART + BELOW;
const LOADS = "@AGENTS.md\n";

test("only the factory's part of AGENTS.md and CLAUDE.md is protected", async () => {
  const { changesFactoryPart } = await import("../factory/lib/guide.mjs");
  const edit = (path, before, after, more = {}) =>
    changesFactoryPart({
      path,
      status: "M",
      oldMode: "100644",
      mode: "100644",
      before,
      after,
      ...more,
    });
  const free = [
    ["AGENTS.md", GUIDE, `# Ours\n\nUse spaces.\n\n${PART}`],
    ["AGENTS.md", GUIDE, `${ABOVE}One more.\n${PART}${BELOW}\n\`\`\`sh\nmake test\n\`\`\`\n`],
    ["AGENTS.md", GUIDE, PART],
    ["AGENTS.md", "# Mine\n", "# Ours\n\nSee @AGENTS.md\n"],
    ["CLAUDE.md", `${LOADS}\nBe brief.\n`, `Hello.\n\n${LOADS}\nBe kind.\n`],
    ["CLAUDE.md", "Be brief.\n", "Be kind.\n"],
    ["CLAUDE.md", LOADS, `<!-- a \` note -->\nRun \`make\`.\n\n~~~\nmake\n~~~\n${LOADS}\n\`\`\`\nmake\n\`\`\`\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\nSee \`@AGENTS.md\` for details.\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\n\`\`\`md\n${LOADS}\`\`\`\n\n~~~\n\`\`\`\n${LOADS}~~~\n`],
    ["CLAUDE.md", LOADS, `See \`@AGENTS.md\`:\n\n\`\`\`md\n${LOADS}\`\`\`\n\n${LOADS}`],
    ["CLAUDE.md", LOADS, `See \`@AGENTS.md\` for details.\n${LOADS}`],
    ["CLAUDE.md", LOADS, `# Run \`make\`\n${LOADS}`],
    ["CLAUDE.md", LOADS, `<div>Note</div>\n\n${LOADS}`],
    ["CLAUDE.md", LOADS, `${LOADS}\n<div>Note</div>\n\n\`\`\`\n${LOADS}\`\`\`\n\n<!--\nLater.\n-->\nSee \`@AGENTS.md\`.\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\n- See [this](x):\n  \`\`\`md\n\n  ${LOADS}  \`\`\`\n\n~~~\n${LOADS}|---|\n~~~\n\n    \`\`\`\n    make\n    \`\`\`\n    See \`@AGENTS.md\`.\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\nAn odd \` and a <!-- stay below.\n\n\`\`\`\n`],
    ["CLAUDE.md", `<div>\n\n${LOADS}`, `<div>\n\n${LOADS}\nBe brief.\n`],
    ["CLAUDE.md", "Be brief.\n", `See \`@AGENTS.md\`.\n\n\`\`\`\n${LOADS}\`\`\`\n`],
    ["docs/AGENTS.md", PART, ""],
    ["constructor", "a", "b"],
  ];
  const guarded = [
    ["AGENTS.md", GUIDE, GUIDE.replace("Run the script.", "Run nothing.")],
    ["AGENTS.md", GUIDE, ABOVE + BELOW],
    ["AGENTS.md", GUIDE, GUIDE.replace("<!-- factory:end -->\n", "")],
    ["AGENTS.md", GUIDE, PART + ABOVE + BELOW],
    ["AGENTS.md", GUIDE, `${PART}# Ours\n\nUse tabs.\n${BELOW}`],
    ["AGENTS.md", GUIDE, GUIDE + PART],
    ["AGENTS.md", GUIDE, `${GUIDE}<!-- factory:start -->\n`],
    ["AGENTS.md", GUIDE, null],
    ["AGENTS.md", "# Mine\n", `# Mine\n${PART}`],
    ["CLAUDE.md", `${LOADS}\nBe brief.\n`, "Be brief.\n"],
    ["CLAUDE.md", `${LOADS}\nBe brief.\n`, `See ${LOADS}\nBe brief.\n`],
    ["CLAUDE.md", `${LOADS}\nBe brief.\n`, `Be brief.\n\n${LOADS}`],
    ["CLAUDE.md", `${LOADS}\nBe brief.\n`, `${LOADS}\nBe brief.\n${LOADS}`],
    ["CLAUDE.md", `${LOADS}${PART}`, `${LOADS}${PART.replace("Always", "Never")}`],
    ["CLAUDE.md", "Be brief.\n", `${LOADS}Be brief.\n`],
    ["AGENTS.md", `# Agent guide\n\n${PART}`, `${PART}\n# Our guide\n`],
    ["AGENTS.md", GUIDE, `${ABOVE}\`\`\`\n${PART}\`\`\`\n${BELOW}`],
    ...["```", "````md", "~~~", "`"].map((fence) => ["CLAUDE.md", LOADS, `${fence}\n${LOADS}${fence.replace("md", "")}\n`]),
    ["CLAUDE.md", LOADS, `<!--\n${LOADS}-->\n`],
    ["CLAUDE.md", LOADS, `\`\`\`sh\necho "\`\`\`"\n${LOADS}\`\`\`\n`],
    ["CLAUDE.md", LOADS, `\`\`\`\`\n\`\`\`\n${LOADS}\`\`\`\`\n`],
    ["CLAUDE.md", LOADS, `~~~\n\`\`\`\n${LOADS}~~~\n`],
    ["CLAUDE.md", LOADS, `\`\`\`\n    \`\`\`\n${LOADS}\`\`\`\n`],
    ["CLAUDE.md", LOADS, `    \`\`\`\n\n\`\`\`\n${LOADS}\`\`\`\n`],
    ["CLAUDE.md", LOADS, `<div>\n\`\`\`\n</div>\n\n\`\`\`\n${LOADS}\`\`\`\n`],
    ["CLAUDE.md", LOADS, `<pre>\n\n${LOADS}</pre>\n`],
    ["CLAUDE.md", LOADS, `---\n${LOADS}---\n`],
    ["CLAUDE.md", LOADS, `${LOADS}|---|\n`],
    ["CLAUDE.md", LOADS, `Rule\n:--\n${LOADS}`],
    ["CLAUDE.md", LOADS, `[a]:\n\`\`\`\n\`\`\`\n${LOADS}\`\`\`\n`],
    ["CLAUDE.md", LOADS, `- <pre>\n\n  more\n${LOADS}`],
    ["CLAUDE.md", LOADS, `[a](\n${LOADS})\n`],
    ["CLAUDE.md", LOADS, `\`${LOADS.trim()}\`\n`],
    ["CLAUDE.md", LOADS, `See \`@AGENTS.md\`.\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\nSee @AGENTS.md too.\n`],
    ...[
      "<div>Note</div>\n\n",
      "# Run `make`\n",
      "- One\n\n    ",
      "<!--\n```\n-->\n",
      "  ```\n```\n",
      "- ```\n  a\n",
      "<div>\n```\n</div>\n\n",
      "a ```\n    ```\n    ",
      "```\n",
      "- One\n  ```\n",
      "<!-- ",
      "Odd `\n`",
      "\\`",
    ].map((above) => ["CLAUDE.md", LOADS, `${LOADS}\n${above}@AGENTS.md${/[^`]`$/.test(above) ? "`" : ""}\n  \`\`\`\n`]),
    ["CLAUDE.md", LOADS, `${LOADS}\nNotes\n    ~~~\n    ${LOADS}    ~~~\n`],
    ["CLAUDE.md", LOADS, `${LOADS}\nNotes\n    \`\`\`\n    ${LOADS}> Quote\n    \`\`\`\n`],
    ["CLAUDE.md", `<div>\n\n${LOADS}`, "<div>\n"],
    ["CLAUDE.md", `<!--\n${LOADS}-->\n\n${LOADS}`, `<!--\n${LOADS}-->\n`],
  ];
  for (const [path, before, after] of free) assert.equal(edit(path, before, after), false, `${path}\n${after}`);
  for (const [path, before, after] of guarded) assert.equal(edit(path, before, after), true, `${path}\n${after}`);
  assert.equal(edit("AGENTS.md", "# Mine\n", "", { status: "D", mode: "000000" }), true);
  assert.equal(edit("AGENTS.md", "# Mine\n", "README.md", { status: "T", mode: "120000" }), true);
  assert.equal(
    edit("CLAUDE.md", "AGENTS.md", "Be brief.\n", {
      status: "T",
      oldMode: "120000",
    }),
    true,
  );
});

test("a ticket without gates can edit a project's notes, and undo them, but not the factory's part", (t) => {
  const { box, lead, commit, land } = project(t);
  const notes = { kind: "chore", verify: "", touch: "AGENTS.md, CLAUDE.md" };
  const read = (path) => readFileSync(join(box.main, path), "utf8");
  const ticketOf = (ticket) => parseTicket(box.run("git", ["show", `origin/factory/${ticket}:tickets/${ticket}.md`]).output);
  accepted(box.newTicket(notes));
  const { folder, ...built } = box.build(id, {
    "AGENTS.md": `${read("AGENTS.md")}\nUse tabs.\n`,
    "CLAUDE.md": `${read("CLAUDE.md")}\nBe brief.\n`,
  });
  accepted(built);
  const check = (files) => {
    commit(folder, files);
    return box.factory("codex", "builder")(["check", id], { cwd: folder });
  };
  refused(
    check({
      "AGENTS.md": read("AGENTS.md").replace("factory:end", "factory:over"),
    }),
    /\[protected\] AGENTS\.md/,
  );
  accepted(check({ "AGENTS.md": `${read("AGENTS.md")}\nUse tabs.\n` }));
  rmSync(join(folder, "CLAUDE.md"));
  refused(check({}), /\[protected\] CLAUDE\.md/);
  symlinkSync("AGENTS.md", join(folder, "CLAUDE.md"));
  refused(check({}), /\[protected\] CLAUDE\.md/);
  land(id);
  accepted(lead("undo", id, "--rex-said", "undo it"));
  assert.equal(ticketOf("T-002").gates, false);
  accepted(lead("close", "T-002", "--why", "next case"));
  accepted(box.newTicket({ ...notes, gates: "yes" }));
  accepted(
    box.build("T-003", {
      "AGENTS.md": read("AGENTS.md").replace("## Always", "## Every time"),
    }),
  );
  land("T-003");
  accepted(lead("undo", "T-003", "--rex-said", "undo it"));
  assert.equal(ticketOf("T-004").gates, true);
});
