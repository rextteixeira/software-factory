import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildersOf, readChange } from "../factory/lib/change.mjs";
import { git } from "../factory/lib/shell.mjs";

function repo(t, base = { edit: "base", gone: "delete", old: "move" }) {
  const cwd = mkdtempSync(join(tmpdir(), "git-calls-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env,
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_DATE: "2001-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z",
    GIT_AUTHOR_NAME: "A", GIT_COMMITTER_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.org", GIT_COMMITTER_EMAIL: "a@example.org",
  };
  const run = (...args) => git(args, { cwd });
  const commit = (files, message = "edit") => {
    for (const [path, content] of Object.entries(files)) writeFileSync(join(cwd, path), content);
    run("add", "-A");
    run("commit", "-qm", message);
    return run("rev-parse", "HEAD");
  };
  run("init", "-qb", "main", "--object-format=sha1");
  commit(base);
  run("switch", "-qc", "work");
  function upstream(files, ...action) {
    run("switch", "main");
    if (action.length) run(...action);
    const sha = commit(files);
    run("switch", "work");
    return sha;
  }
  function read(key, value) {
    if (key) run("config", key, value);
    const change = readChange({ cwd, base: "main" });
    if (key) run("config", "--unset", key);
    return change;
  }
  return { cwd, run, commit, upstream, read };
}

function count({ cwd, read }) {
  const trace = join(cwd, ".git", "trace");
  writeFileSync(trace, "");
  process.env.GIT_TRACE2_EVENT = trace;
  read();
  delete process.env.GIT_TRACE2_EVENT;
  const starts = readFileSync(trace, "utf8").trim().split("\n").map(JSON.parse).filter(row => row.event === "start");
  assert.ok(starts.length > 0);
  return starts.length;
}

for (const [kind, small, large] of [["commits", 3, 30], ["merges", 1, 4]]) {
  test(`${small} and ${large} ${kind} start equally many git processes`, t => {
    const box = repo(t);
    if (kind === "merges") box.commit({ work: "work" });
    let starts;
    for (let i = 1; i <= large; i++) {
      if (kind === "commits") box.commit({ [i]: "file " + i });
      else {
        box.upstream({ upstream: String(i) });
        box.run("merge", "--no-edit", "main");
      }
      if (i === small) starts = count(box);
    }
    assert.equal(count(box), starts);
    if (kind === "merges") assert.deepEqual(box.read().commits.map(item => item.paths), [[], [], [], [], ["work"]]);
  });
}

test("commit paths, signatures, file contents and fingerprint survive a conflict", (t) => {
  const { cwd, run, commit, upstream, read } = repo(t);
  run("rm", "gone");
  run("mv", "old", "new");
  const firstCommit = commit({ "a ñ": "café\n", bin: "a\0b", empty: "", edit: "work" });
  const mergeBase = upstream({ edit: "main" });
  assert.throws(() => run("merge", "main"), /failed/);
  assert.equal(run("diff", "--name-only", "--diff-filter=U"), "edit");
  run("mv", "new", "renamed");
  const headSha = commit({ edit: "both" }, "resolve\n\nFactory-Builder: codex abc");
  const blob = text => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0${text}`).digest("hex");
  const zero = "0".repeat(40);
  const file = (path, status, before, after, changed) => ({
    path, status, before, after, changed, oldMode: status === "A" ? "000000" : "100644", mode: status === "D" ? "000000" : "100644",
    oldOid: status === "A" ? zero : blob(before), newOid: status === "D" ? zero : blob(after ?? "a\0b"),
  });
  const expected = {
    cwd, headSha, mergeBase, firstCommit, tickets: [], ticketFile: null, id: null, ticket: null, added: [], fingerprint: "6aed121677beb76f",
    commits: [
      { commit: headSha, name: "codex", session: "abc", paths: ["edit", "renamed"], adds: [] },
      { commit: firstCommit, name: "", session: "", paths: ["a ñ", "bin", "edit", "empty", "gone", "new", "old"], adds: [] },
    ],
    work: [
      file("a ñ", "A", "", "café\n", 1), file("bin", "A", "", null, 0), file("edit", "M", "main", "both", 2),
      file("empty", "A", "", "", 0), file("gone", "D", "delete", "", 1), file("old", "D", "move", "", 1), file("renamed", "A", "", "move", 1),
    ],
  };
  assert.deepEqual(read(), expected);
  assert.deepEqual(read("diff.renames", "false"), expected);
  assert.deepEqual(read("diff.renames", "true"), expected);
});

test("merging a main rename of an edited file never credits the merger as a builder", (t) => {
  const { cwd, run, commit, upstream, read } = repo(t);
  commit({ ticket: "start" });
  commit({ edit: "work", extra: "added" }, "edit\n\nFactory-Builder: codex abc");
  upstream({}, "mv", "edit", "moved");
  run("merge", "-m", "sync\n\nFactory-Builder: claude lead", "main");
  const expected = read();
  assert.deepEqual(expected.commits[0].paths, []);
  assert.deepEqual(buildersOf(expected).map(item => item.name), ["codex"]);
  writeFileSync(join(cwd, ".git/order"), "extra\n");
  for (const key of ["diff.renames", "merge.renames"]) assert.deepEqual(read(key, "false"), expected, key);
  assert.deepEqual(read("diff.orderFile", ".git/order"), expected);
});

test("a directory rename on main is replayed consistently", (t) => {
  const { cwd, run, commit, upstream, read } = repo(t);
  mkdirSync(join(cwd, "dir"));
  commit({ "dir/base": "base" });
  run("branch", "-f", "main");
  commit({ "dir/new": "new" });
  upstream({}, "mv", "dir", "moved");
  run("-c", "merge.directoryRenames=true", "merge", "--no-edit", "main");
  const expected = read();
  assert.deepEqual(read("merge.directoryRenames", "false"), expected);
});

test("a missing blob stops the read", (t) => {
  const { cwd, run, commit, read } = repo(t);
  commit({ lost: "content" });
  const oid = run("rev-parse", "HEAD:lost");
  rmSync(join(cwd, ".git/objects", oid.slice(0, 2), oid.slice(2)));
  assert.throws(read, /failed|missing/);
});

test("local diff algorithms cannot turn a clean merge into builder work", (t) => {
  const lines = text => text.replaceAll(" ", "\n") + "\n";
  const { run, commit, upstream, read } = repo(t, { f: lines("x b x b y y y y y y y b { {") });
  commit({ t: "t" });
  commit({ f: lines("x b x b  r y y y y y y y b { {") }, "edit\n\nFactory-Builder: codex s");
  upstream({ f: lines("b y b x b x y y y y y y b { {") });
  run("merge", "-m", "up\n\nFactory-Builder: claude lead", "main");
  const expected = read();
  assert.deepEqual(buildersOf(expected).map(item => item.name), ["codex"]);
  for (const algorithm of ["myers", "histogram", "minimal", "patience"]) {
    assert.deepEqual(read("diff.algorithm", algorithm), expected, algorithm);
  }
});

for (const kind of ["modify/delete", "octopus"]) test(`${kind} merge preserves the older merge's builder`, t => {
  const { run, commit, upstream, read } = repo(t);
  commit({ edit: "work" });
  upstream({ upstream: "main" });
  run("merge", "--no-commit", "main");
  const older = commit({ added: "extra" }, "sync\n\nFactory-Builder: codex abc");
  if (kind === "modify/delete") {
    upstream({}, "rm", "edit");
    assert.throws(() => run("merge", "main"), /failed/);
    commit({}, "keep ours");
  } else {
    run("switch", "-c", "side", "main");
    commit({ side: "side" });
    upstream({ next: "next" });
    run("merge", "--no-edit", "main", "side");
  }
  const change = read();
  assert.deepEqual(change.commits[0].paths, run("show", "--remerge-diff", "--name-only", "-z", "--format=", "HEAD").split("\0").filter(Boolean));
  assert.deepEqual(buildersOf(change).find(item => item.commit === older), { commit: older, name: "codex", session: "abc", paths: ["added"], adds: [] });
});
