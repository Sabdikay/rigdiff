import "./clean-env.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { runComparison } from "../src/compare.ts";
import { buildLedger } from "../src/ledger.ts";
import { append, findRepo, readRecords } from "../src/store.ts";
import { git, shortHash } from "../src/util.ts";
import type { CommitRecord, EventRecord } from "../src/types.ts";

function sandbox(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "compare-")));
  const env = process.env;
  process.env = { PATH: env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  t.after(() => {
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  });
  git(["init", "-q"], root);
  const repo = findRepo(root)!;
  const noLedger = (): never => assert.fail("Snapshot commands must not load transcripts or the ledger");
  const save = (...args: string[]) => runComparison("snapshot", args, repo, noLedger);
  const compare = (...args: string[]) => runComparison("compare", args, repo, noLedger);
  return { root, repo, save, compare };
}

test("snapshot preview and named comparison work before installation", (t) => {
  const { root, repo, save, compare } = sandbox(t);
  const file = path.join(root, "AGENTS.md");
  writeFileSync(file, "private instructions");
  assert.doesNotMatch(save(), /private instructions/);
  assert.equal(existsSync(repo.dir), false);
  const output = save("--name", "known-good", "--no-text", "--json");
  assert.doesNotMatch(output, /private instructions/);
  const baseline = JSON.parse(output);
  assert.match(baseline.setup["AGENTS.md"], /^[a-f0-9]{16}$/);
  assert.doesNotMatch(readFileSync(path.join(repo.dir, "snapshots/known-good.json"), "utf8"), /private instructions/);
  assert.match(compare("known-good", "current"), /No observed differences/);
  writeFileSync(file, "new instructions");
  const diff = JSON.parse(compare("known-good", "current", "--json"));
  assert.deepEqual(diff.changes.map((c: { field: string }) => c.field), ["file:AGENTS.md"]);
  assert.ok(diff.unknown.includes("model"));
  save("--name", "second");
  assert.match(compare("known-good", "second"), /AGENTS.md/);
  writeFileSync(file, Buffer.alloc(2_000_001));
  const unknown = JSON.parse(compare("known-good", "current", "--json"));
  assert.ok(unknown.unknown.includes("file:AGENTS.md"));
  assert.deepEqual(unknown.changes, []);
});

test("snapshot names are bounded and cannot overwrite, escape or follow links", (t) => {
  const { root, repo, save, compare } = sandbox(t);
  for (const name of ["../secret", "a/b", "current", "x".repeat(49)]) assert.throws(() => save("--name", name));
  save("--name", "saved");
  assert.throws(() => save("--name", "saved"), /already exists/);
  if (process.platform !== "win32") {
    const link = path.join(repo.dir, "snapshots/link.json");
    symlinkSync(path.join(root, "private"), link);
    assert.throws(() => compare("link", "current"), /Unsafe/);
    assert.throws(() => save("--name", "link"));
    rmSync(link);
  }
  for (let i = 1; i < 32; i++) save("--name", "n" + i);
  assert.throws(() => save("--name", "full"), /limit/);
});

test("compare requires a unique supported session, loads once and hides mixed observations", (t) => {
  const { root, repo } = sandbox(t);
  const create = () => {
    git(["-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "--allow-empty", "-qm", "test"], root);
    return git(["rev-parse", "HEAD"], root);
  };
  const at = "2026-01-01T10:00:00Z";
  const event: EventRecord = {
    v: 1, kind: "event", at, agent: "codex", event: "SessionStart", session: "one", worktree: "a",
    model: "m1", effort: "high", files: ["x"], setup: { "AGENTS.md": null },
  };
  const a: CommitRecord = { v: 1, kind: "commit", at, sha: create(), worktree: "a", files: ["x"], parents: [], aiTrailers: [] };
  const b = { ...a, sha: create() };
  const event2 = { ...event, model: "m2", session: "two", effort: "low" };
  let ledger = buildLedger([event, a, event2, b]);
  let loads = 0;
  const compare = () => JSON.parse(runComparison("compare", ["HEAD~1", "git:HEAD", "--json"], repo, () => {
    loads++;
    return ledger;
  }));
  assert.deepEqual(compare().changes.map((c: { field: string }) => c.field), ["model", "effort"]);
  assert.equal(loads, 1);
  ledger = buildLedger([event, a, event2, { ...event2, effort: "high", setup: { "AGENTS.md": "1234567890abcdef" } }, b]);
  assert.ok(compare().unknown.includes("effort"));
  assert.ok(compare().unknown.includes("file:AGENTS.md"));
  ledger = buildLedger([event, a, b]);
  assert.throws(compare, /single file-supported/);
  ledger = buildLedger([event, event2, a, b]);
  assert.throws(compare, /single file-supported/);
});

test("git prefix selects a branch even when a snapshot has the same name", (t) => {
  const { root, repo, save, compare } = sandbox(t);
  writeFileSync(path.join(root, "example.txt"), "synthetic");
  git(["add", "example.txt"], root);
  git(["-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "-qm", "fixture"], root);
  git(["branch", "stable"], root);
  const sha = git(["rev-parse", "HEAD"], root);
  save("--name", "stable");

  const snapshot = JSON.parse(compare("stable", "current", "--json"));
  assert.deepEqual(snapshot.from, { label: "stable", evidence: "snapshot" });

  const at = "2026-01-01T10:00:00Z";
  const event: EventRecord = {
    v: 1, kind: "event", at, agent: "codex", event: "SessionStart", session: "fixture", worktree: "fixture",
    files: ["example.txt"], setup: {},
  };
  const commit: CommitRecord = {
    v: 1, kind: "commit", at, sha, worktree: "fixture", files: ["example.txt"], parents: [], aiTrailers: [],
  };
  const compareBranch = (records: (EventRecord | CommitRecord)[]) => JSON.parse(
    runComparison("compare", ["git:stable", "current", "--json"], repo, () => buildLedger(records)),
  );
  assert.deepEqual(compareBranch([event, commit]).from, { label: sha, evidence: "file-overlap" });
  assert.throws(() => compareBranch([commit]), /single file-supported session/);
});

test("plans distinguish added, modified, removed and unavailable files without extra reads of history", (t) => {
  const { root, save, compare } = sandbox(t);
  const write = (name: string, value: string | Buffer) => writeFileSync(path.join(root, name), value);
  write("CLAUDE.md", "old");
  write(".mcp.json", "old");
  save("--name", "baseline");
  write("AGENTS.md", "private-marker");
  write("CLAUDE.md", "new");
  rmSync(path.join(root, ".mcp.json"));
  write("CLAUDE.local.md", Buffer.alloc(2_000_001));
  const plain = JSON.parse(compare("baseline", "current", "--json"));
  const { plan, ...same } = JSON.parse(compare("baseline", "current", "--plan", "--json"));
  assert.deepEqual(same, plain);
  assert.deepEqual(plan.steps.map((s: { field: string, kind: string }) => [s.field, s.kind]), [
    ["file:AGENTS.md", "added"], ["file:CLAUDE.md", "modified"], ["file:.mcp.json", "removed"],
  ]);
  assert.match(plan.guidance.join(" "), /unavailable/);
  assert.match(plan.steps[2].check, /do not start servers/);
  assert.doesNotMatch(JSON.stringify(plan), /private-marker|[a-f0-9]{16}/);
  assert.match(compare("baseline", "current", "--plan"), /AGENTS.md \(added\)/);
  assert.throws(() => compare("baseline", "current", "--plan", "--plan"), /only once/);
});

test("plan with no observed differences keeps runtime unknowns and never saves a snapshot", (t) => {
  const { repo, compare, save } = sandbox(t);
  const result = JSON.parse(compare("--json", "current", "current", "--plan"));
  assert.deepEqual(result.plan.steps, []);
  assert.match(result.plan.guidance.join(" "), /runtime settings.*vendor incident/);
  assert.throws(() => save("--name", "oops", "--plan"), /Usage/);
  assert.equal(existsSync(repo.dir), false);
});

test("backward comparison swaps from/to for added and removed setup files and omits unchanged ones", (t) => {
  const { root, save, compare } = sandbox(t);
  const write = (name: string, value: string) => writeFileSync(path.join(root, name), value);
  write("AGENTS.md", "unchanged");
  write("CLAUDE.md", "will-be-removed");
  save("--name", "first");

  rmSync(path.join(root, "CLAUDE.md"));
  write(".mcp.json", "will-be-added");
  save("--name", "second");

  const forward = JSON.parse(compare("first", "second", "--json")) as {
    changes: Array<{ field: string; from: string | null; to: string | null }>;
  };
  const backward = JSON.parse(compare("second", "first", "--json")) as {
    changes: Array<{ field: string; from: string | null; to: string | null }>;
  };

  const fFields = forward.changes.map((c) => c.field);
  const bFields = backward.changes.map((c) => c.field);
  assert.deepEqual(fFields.sort(), ["file:.mcp.json", "file:CLAUDE.md"]);
  assert.deepEqual(bFields.sort(), fFields);
  assert.equal(fFields.includes("file:AGENTS.md"), false);
  assert.equal(bFields.includes("file:AGENTS.md"), false);

  assert.deepEqual(
    forward.changes.find((c) => c.field === "file:.mcp.json"),
    { field: "file:.mcp.json", from: "absent", to: shortHash("will-be-added") },
  );
  assert.deepEqual(
    forward.changes.find((c) => c.field === "file:CLAUDE.md"),
    { field: "file:CLAUDE.md", from: shortHash("will-be-removed"), to: "absent" },
  );

  for (const fc of forward.changes) {
    const bc = backward.changes.find((c) => c.field === fc.field);
    assert.ok(bc, `missing ${fc.field} in backward comparison`);
    assert.equal(bc.from, fc.to, `${fc.field} from/to swap`);
    assert.equal(bc.to, fc.from, `${fc.field} to/from swap`);
  }
});

test("a named snapshot shows the lines that changed in instruction files", (t) => {
  const { root, save, compare } = sandbox(t);
  const file = path.join(root, "AGENTS.md");
  writeFileSync(file, "# Rules\nRun all tests before committing.\nUse tabs.\n");
  save("--name", "good");
  writeFileSync(file, "# Rules\nRun tests when relevant.\nUse tabs.\n");
  const output = compare("good", "current");
  assert.match(output, /good → current · 1 change\n/);
  assert.match(output, /AGENTS\.md {2}changed\n {4}- Run all tests before committing\.\n {4}\+ Run tests when relevant\.\n/);
  assert.doesNotMatch(output, /Use tabs|[a-f0-9]{16}/);
  assert.equal(compare("good"), output, "current is the default second side");
  assert.doesNotMatch(compare("good", "current", "--json"), /tests/, "JSON stays free of file text");
});

test("settings are never copied into a snapshot or shown", (t) => {
  const { root, repo, save, compare } = sandbox(t);
  const file = path.join(root, ".mcp.json");
  writeFileSync(file, '{"token":"hunter2"}');
  save("--name", "good");
  assert.doesNotMatch(readFileSync(path.join(repo.dir, "snapshots/good.json"), "utf8"), /hunter2/);
  writeFileSync(file, '{"token":"hunter3"}');
  const output = compare("good", "current");
  assert.match(output, /\.mcp\.json {2}changed \(settings can hold secrets, so contents are not shown\)/);
  assert.doesNotMatch(output, /hunter/);
});

test("earlier text comes from Git history when the snapshot has none, and is admitted missing otherwise", (t) => {
  const { root, save, compare } = sandbox(t);
  const file = path.join(root, "AGENTS.md");
  const commit = (text: string) => {
    writeFileSync(file, text);
    git(["add", "."], root);
    git(["-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "-qm", "rules"], root);
  };
  commit("first\n");
  save("--name", "tracked", "--no-text");
  commit("second\n");
  commit("third\n");
  assert.match(compare("tracked", "current"), /- first\n {4}\+ third/);
  writeFileSync(file, "never committed\n");
  save("--name", "untracked", "--no-text");
  writeFileSync(file, "third\n");
  assert.match(compare("untracked", "current"), /AGENTS\.md {2}changed \(earlier text was not saved\)/);
});

test("a new skill shows up, a file the snapshot never watched does not pretend to be new", (t) => {
  const { root, repo, save, compare } = sandbox(t);
  save("--name", "good");
  const skill = path.join(root, ".claude/skills/deploy/SKILL.md");
  mkdirSync(path.dirname(skill), { recursive: true });
  writeFileSync(skill, "Deploy on green.\n");
  assert.match(compare("good", "current"), /\.claude\/skills\/deploy\/SKILL\.md {2}added\n/);
  // A snapshot from 0.1.0 lists a fixed set of files and nothing about what it watched.
  writeFileSync(path.join(repo.dir, "snapshots/legacy.json"), JSON.stringify({ v: 1, at: "2026-12-20T00:00:00Z", setup: { "AGENTS.md": null } }));
  const legacy = JSON.parse(compare("legacy", "current", "--json"));
  assert.deepEqual(legacy.changes, []);
  assert.ok(legacy.unknown.includes("file:.claude/skills/deploy/SKILL.md"));
});

test("a folder that could not be listed is reported as unknown, not as no difference", (t) => {
  const { root, save, compare } = sandbox(t);
  save("--name", "good");
  const commands = path.join(root, ".claude/commands");
  mkdirSync(commands, { recursive: true });
  for (let i = 0; i <= 500; i++) writeFileSync(path.join(commands, i + ".md"), "x");
  const result = JSON.parse(compare("good", "--json"));
  assert.ok(result.unknown.includes("file:.claude/commands/**/*.md"));
  assert.deepEqual(result.changes, []);
});

test("comparing snapshots leaves session-only settings out of the text and keeps them in JSON", (t) => {
  const { root, save, compare } = sandbox(t);
  save("--name", "good");
  writeFileSync(path.join(root, "AGENTS.md"), Buffer.alloc(2_000_001));
  assert.match(compare("good"), /^good → current\nNo observed differences\.\nUnknown: AGENTS\.md\n/);
  assert.ok(JSON.parse(compare("good", "--json")).unknown.includes("model"));
});

test("a changed project file names the agent that edited it since the snapshot", (t) => {
  const { root, repo, save } = sandbox(t);
  const file = path.join(root, "AGENTS.md");
  const at = (iso: string) => { process.env.RIGDIFF_NOW = iso; };
  const edit = (session: string, iso: string, agent: EventRecord["agent"] = "claude-code") =>
    append(repo, { v: 1, kind: "event", at: iso, agent, event: "PostToolUse", session, files: ["AGENTS.md"] });
  const load = () => buildLedger(readRecords(repo));
  const compare = (...args: string[]) => runComparison("compare", args, repo, load);
  writeFileSync(file, "Run all tests.\n");
  edit("before", "2026-12-01T09:00:00Z", "codex");
  at("2026-12-01T10:00:00Z");
  save("--name", "good");
  writeFileSync(file, "Run some tests.\n");
  at("2026-12-03T10:00:00Z");
  assert.doesNotMatch(compare("good"), /edited by/, "an edit from before the snapshot explains nothing");
  edit("after", "2026-12-02T09:00:00Z");
  assert.match(compare("good"), /AGENTS\.md {2}changed · edited by Claude Code 2026-12-02 \d\d:00 [+-]\d\d:\d\d\n/);
  assert.deepEqual(JSON.parse(compare("good", "--json")).changes[0].edit, { agent: "claude-code", at: "2026-12-02T09:00:00Z" });
  append(repo, { v: 1, kind: "event", at: "2026-12-04T09:00:00Z", agent: "codex", event: "PostToolUse", session: "later", files: ["AGENTS.md"] });
  assert.match(compare("good"), /edited by Claude Code/, "an edit after the compared state is ignored");
});
