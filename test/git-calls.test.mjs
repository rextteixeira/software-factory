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
  for (const [key, value] of Object.entries({
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_DATE: "2001-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z",
    GIT_AUTHOR_NAME: "A", GIT_COMMITTER_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.org", GIT_COMMITTER_EMAIL: "a@example.org",
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => old === undefined ? delete process.env[key] : process.env[key] = old);
  }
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
  return { cwd, run, commit, read: () => readChange({ cwd, base: "main" }) };
}

function count({ cwd, read }) {
  const trace = join(cwd, ".git", "trace");
  writeFileSync(trace, "");
  const old = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = trace;
  try {
    read();
  } finally {
    if (old === undefined) delete process.env.GIT_TRACE2_EVENT;
    else process.env.GIT_TRACE2_EVENT = old;
  }
  const starts = readFileSync(trace, "utf8").trim().split("\n").map(JSON.parse).filter(row => row.event === "start");
  assert.ok(starts.length > 0);
  return starts.length;
}

test("three and thirty commits with one new file each start equally many git processes", (t) => {
  const box = repo(t);
  for (let i = 0; i < 3; i++) box.commit({ [i]: "file " + i });
  const small = count(box);
  for (let i = 3; i < 30; i++) box.commit({ [i]: "file " + i });
  assert.equal(count(box), small);
});

test("one and four merges start equally many git processes", (t) => {
  const box = repo(t);
  box.commit({ work: "work" });
  function merge(i) {
    box.run("switch", "-q", "main");
    box.commit({ upstream: String(i) });
    box.run("switch", "-q", "work");
    box.run("merge", "--no-edit", "main");
  }
  merge(1);
  const small = count(box);
  for (let i = 2; i <= 4; i++) merge(i);
  assert.equal(count(box), small);
  assert.deepEqual(box.read().commits.map(item => item.paths), [[], [], [], [], ["work"]]);
});

test("commit paths, signatures, file contents and fingerprint survive a conflict", (t) => {
  const { cwd, run, commit, read } = repo(t);
  run("rm", "gone");
  run("mv", "old", "new");
  const firstCommit = commit({ "a ñ": "café\n", bin: "a\0b", empty: "", edit: "work" });
  run("switch", "-q", "main");
  const mergeBase = commit({ edit: "main" });
  run("switch", "-q", "work");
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
    cwd, headSha, mergeBase, firstCommit, tickets: [], ticketFile: null, id: null, ticket: null, fingerprint: "6aed121677beb76f",
    commits: [
      { commit: headSha, name: "codex", session: "abc", paths: ["edit", "renamed"] },
      { commit: firstCommit, name: "", session: "", paths: ["a ñ", "bin", "edit", "empty", "gone", "new", "old"] },
    ],
    work: [
      file("a ñ", "A", "", "café\n", 1), file("bin", "A", "", null, 0), file("edit", "M", "main", "both", 2),
      file("empty", "A", "", "", 0), file("gone", "D", "delete", "", 1), file("old", "D", "move", "", 1), file("renamed", "A", "", "move", 1),
    ],
  };
  assert.deepEqual(read(), expected);
  run("config", "diff.renames", "false");
  assert.deepEqual(read(), expected);
  run("config", "diff.renames", "true");
  assert.deepEqual(read(), expected);
});

test("merging a main rename of an edited file never credits the merger as a builder", (t) => {
  const { cwd, run, commit, read } = repo(t);
  commit({ ticket: "start" });
  commit({ edit: "work", extra: "added" }, "edit\n\nFactory-Builder: codex abc");
  run("switch", "-q", "main");
  run("mv", "edit", "moved");
  commit({}, "rename");
  run("switch", "-q", "work");
  run("merge", "-m", "sync\n\nFactory-Builder: claude lead", "main");
  const expected = read();
  assert.deepEqual(expected.commits[0].paths, []);
  assert.deepEqual(buildersOf(expected).map(item => item.name), ["codex"]);
  writeFileSync(join(cwd, ".git/order"), "extra\n");
  for (const key of ["diff.renames", "merge.renames", "diff.orderFile"]) {
    run("config", key, key === "diff.orderFile" ? ".git/order" : "false");
    assert.deepEqual(read(), expected, key);
    run("config", "--unset", key);
  }
});

test("a directory rename on main is replayed consistently", (t) => {
  const { cwd, run, commit, read } = repo(t);
  mkdirSync(join(cwd, "dir"));
  commit({ "dir/base": "base" });
  run("branch", "-f", "main");
  commit({ "dir/new": "new" });
  run("switch", "-q", "main");
  run("mv", "dir", "moved");
  commit({}, "rename");
  run("switch", "-q", "work");
  run("-c", "merge.directoryRenames=true", "merge", "--no-edit", "main");
  const expected = read();
  run("config", "merge.directoryRenames", "false");
  assert.deepEqual(read(), expected);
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
  const { run, commit, read } = repo(t, { f: lines("x b x b y y y y y y y b { {") });
  commit({ t: "t" });
  commit({ f: lines("x b x b  r y y y y y y y b { {") }, "edit\n\nFactory-Builder: codex s");
  run("switch", "-q", "main");
  commit({ f: lines("b y b x b x y y y y y y b { {") });
  run("switch", "-q", "work");
  run("merge", "-m", "up\n\nFactory-Builder: claude lead", "main");
  const expected = read();
  assert.deepEqual(buildersOf(expected).map(item => item.name), ["codex"]);
  for (const algorithm of ["myers", "histogram", "minimal", "patience"]) {
    run("config", "diff.algorithm", algorithm);
    assert.deepEqual(read(), expected, algorithm);
  }
});
