import "./clean-env.ts";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { runComparison } from "../src/compare.ts";
import { buildLedger } from "../src/ledger.ts";
import { runSince } from "../src/since.ts";
import { append, findRepo, readRecords } from "../src/store.ts";
import { git, shortHash } from "../src/util.ts";

function sandbox(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "since-")));
  const top = path.join(root, "project");
  const env = process.env;
  process.env = { PATH: env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  t.after(() => {
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(top);
  git(["init", "-q"], top);
  const repo = findRepo(top)!;
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    writeFileSync(path.join(top, file), text);
  };
  const commit = (date: string, message: string, author = "Anna") => {
    process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = date;
    git(["add", "-A"], top);
    git(["-c", `user.name=${author}`, "-c", "user.email=t@example.invalid", "commit", "-qm", message], top);
    return git(["rev-parse", "HEAD"], top);
  };
  const since = (...args: string[]) => runSince(args, repo, () => buildLedger(readRecords(repo)));
  return { root, top, repo, write, commit, since };
}

test("since shows what changed in Git with nothing saved, and which commit did it", (t) => {
  const { repo, write, commit, since } = sandbox(t);
  write("AGENTS.md", "Run all tests before committing.\nBe brief.\n");
  write("app.ts", "1");
  const first = commit("2026-03-01T10:00:00Z", "start");
  write("AGENTS.md", "Run tests when relevant.\nBe brief.\n");
  write(".claude/skills/deploy/SKILL.md", "Deploy.\n");
  write("app.ts", "2");
  const second = commit("2026-03-10T10:00:00Z", "docs: tidy rules");
  const output = since("2026-03-05");
  assert.match(output, new RegExp(`2026-03-01 \\(${first.slice(0, 7)}\\) → current · 2 changes`));
  assert.ok(output.includes(`  AGENTS.md  changed in ${second.slice(0, 7)} by Anna, 2026-03-10: docs: tidy rules\n`));
  assert.ok(output.includes("    - Run all tests before committing.\n    + Run tests when relevant.\n"));
  assert.match(output, /\.claude\/skills\/deploy\/SKILL\.md {2}added in /);
  assert.doesNotMatch(output, /app\.ts|Be brief/);
  assert.equal(existsSync(repo.dir), false, "since must not write");
});

test("since accepts a commit, tag or branch, and reports removed and uncommitted files", (t) => {
  const { top, write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  write("CLAUDE.md", "claude\n");
  commit("2026-03-01T10:00:00Z", "start");
  git(["tag", "v1"], top);
  write("AGENTS.md", "two\n");
  rmSync(path.join(top, "CLAUDE.md"));
  const output = since("v1");
  assert.match(output, /AGENTS\.md {2}changed, not committed yet\n {4}- one\n {4}\+ two/);
  assert.match(output, /CLAUDE\.md {2}removed, not committed yet/);
  commit("2026-03-02T10:00:00Z", "two");
  write("AGENTS.md", "three\n");
  commit("2026-03-03T10:00:00Z", "three");
  assert.match(since("v1"), /AGENTS\.md {2}changed in 2 commits, latest [0-9a-f]{7} by Anna, 2026-03-03: three/);
  write("AGENTS.md", "four\n");
  assert.match(since("v1"), /changed in 2 commits, latest .*: three, plus edits not committed yet\n/);
  assert.match(since("HEAD"), /1 change\n {2}AGENTS\.md {2}changed, not committed yet/);
});

test("since defaults to one week and falls back to the oldest commit", (t) => {
  const { write, commit, since } = sandbox(t);
  assert.throws(() => since(), /no commits yet/i);
  write("AGENTS.md", "old\n");
  commit(new Date(Date.now() - 30 * 86_400_000).toISOString(), "old");
  write("AGENTS.md", "new\n");
  commit(new Date(Date.now() - 86_400_000).toISOString(), "new");
  assert.match(since(), /- old\n {4}\+ new/);
  const early = since("2001-01-01");
  assert.match(early, /oldest commit/i);
  assert.match(early, /- old\n {4}\+ new/);
  assert.match(since("1 hour ago"), /No setup file changed/);
});

test("since never shows settings, and says what Git cannot answer", (t) => {
  const { root, repo, write, commit, since } = sandbox(t);
  write(".claude/settings.json", '{"env":{"TOKEN":"first-secret"}}');
  write(".gitignore", "CLAUDE.local.md\n");
  commit("2026-03-01T10:00:00Z", "start");
  write(".claude/settings.json", '{"env":{"TOKEN":"second-secret"}}');
  commit("2026-03-10T10:00:00Z", "settings");
  write("CLAUDE.local.md", "mine\n");
  mkdirSync(path.join(root, ".claude"));
  writeFileSync(path.join(root, ".claude/CLAUDE.md"), "home rules\n");
  const output = since("2026-03-05");
  assert.match(output, /\.claude\/settings\.json {2}changed in /);
  assert.match(output, /contents are not shown/);
  assert.doesNotMatch(output, /-secret|home rules/);
  assert.match(output, /Not in Git, so there is no history: CLAUDE\.local\.md/);
  assert.match(output, /home folder/);
  assert.match(output, /snapshot --name good/);
  runComparison("snapshot", ["--name", "good"], repo, () => assert.fail());
  assert.doesNotMatch(since("2026-03-05"), /snapshot --name/, "good is taken");
  assert.match(since("2026-03-05"), /Next: rigdiff compare good/);
});

test("since explains bad input instead of reporting no changes", (t) => {
  const { write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  commit("2026-03-01T10:00:00Z", "start");
  assert.throws(() => since("banana"), /"last week"/);
  assert.throws(() => since("--output=/tmp/x"), /Usage/);
  assert.throws(() => since("last", "week"), /quotes/);
});

test("since prints one JSON object without file text, names or commit messages", (t) => {
  const { write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  const first = commit("2026-03-01T10:00:00Z", "start");
  write("AGENTS.md", "two\n");
  const second = commit("2026-03-10T10:00:00Z", "private message");
  const output = since("2026-03-05", "--json");
  assert.doesNotMatch(output, /private message|Anna|two/);
  const data = JSON.parse(output);
  assert.deepEqual([data.v, data.from, data.to], [1,
    { label: first, evidence: "git", at: "2026-03-01T10:00:00.000Z" }, { label: "current", evidence: "current" }]);
  assert.deepEqual(data.changes, [{ field: "file:AGENTS.md", from: shortHash("one\n"), to: shortHash("two\n"),
    commits: 1, latest: second, committed: true }]);
});

test("since ignores mode changes, neutralizes control characters and survives links", (t) => {
  const { top, write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  write("CLAUDE.md", "one\n");
  write("GEMINI.md", "one\n");
  commit("2026-03-01T10:00:00Z", "start");
  chmodSync(path.join(top, "AGENTS.md"), 0o755);
  rmSync(path.join(top, "CLAUDE.md"));
  symlinkSync("AGENTS.md", path.join(top, "CLAUDE.md"));
  write("GEMINI.md", "two\n");
  commit("2026-03-10T10:00:00Z", "bad \u001b[31m subject", "Eve\u001b[0m");
  const output = since("2026-03-05");
  assert.doesNotMatch(output, /\u001b/);
  assert.doesNotMatch(output, /AGENTS\.md {2}/);
  assert.match(output, /CLAUDE\.md {2}changed .*\(it is or was a link, so contents are not shown\)/);
  assert.match(output, /GEMINI\.md {2}changed/);
});

test("since says when a partial clone lacks the older text, and does not download it", (t) => {
  const { top, write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  commit("2026-03-01T10:00:00Z", "start");
  const old = git(["rev-parse", "HEAD:AGENTS.md"], top);
  write("AGENTS.md", "two\n");
  commit("2026-03-10T10:00:00Z", "two");
  rmSync(path.join(top, ".git/objects", old.slice(0, 2), old.slice(2)), { force: true });
  assert.match(since("2026-03-05"), /AGENTS\.md {2}changed in .* \(this clone does not have the older text\)/);
});

test("since names the agent when recording saw the edit", (t) => {
  const { top, repo, write, commit, since } = sandbox(t);
  write("AGENTS.md", "one\n");
  commit("2026-03-01T10:00:00Z", "start");
  write("AGENTS.md", "two\n");
  append(repo, { v: 1, kind: "event", at: "2026-03-09T10:00:00.000Z", agent: "claude-code", event: "PostToolUse",
    session: "s", tool: "Edit", files: ["AGENTS.md"], worktree: shortHash(top) } as never);
  commit("2026-03-10T10:00:00Z", "two");
  assert.match(since("2026-03-05"), /AGENTS\.md {2}changed in .*Claude Code/);
});
