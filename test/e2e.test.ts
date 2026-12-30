import "./clean-env.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { time } from "../src/format.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

test("both version flags report the package version outside a Git repository", (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "rigdiff-version-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  for (const flag of ["--version", "-v"]) {
    const result = spawnSync(process.execPath, [cli, flag], { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), version, flag);
  }
});

/** A throwaway repository with its own HOME and git config, so the user's real setup is never read. */
function sandbox() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rigdiff-e2e-")));
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  const gitConfig = path.join(root, "gitconfig");
  writeFileSync(gitConfig, "[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: "1",
  };

  const run = (args: string[], options: { input?: string; extraEnv?: NodeJS.ProcessEnv } = {}) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: repo,
      env: { ...env, ...options.extraEnv },
      input: options.input ?? "",
      encoding: "utf8",
    });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  };
  const git = (args: string[], extraEnv: NodeJS.ProcessEnv = {}) => {
    const result = spawnSync("git", args, { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const hook = (agent: "claude" | "codex", at: string, payload: Record<string, unknown>) => {
    const result = run(["hook", agent], { input: JSON.stringify({ cwd: repo, ...payload }), extraEnv: { RIGDIFF_NOW: at } });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "", "hooks must print nothing");
  };
  const commit = (message: string, at: string, files: Record<string, string>) => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), content);
    }
    git(["add", "-A"]);
    git(["commit", "-q", "-m", message], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
    return git(["rev-parse", "HEAD"]);
  };
  git(["init", "-q", "-b", "main"]);
  return { root, repo, home, run, git, hook, commit };
}

test("a two-day timeline: capture, link, revert and report", () => {
  const box = sandbox();
  const transcripts = path.join(box.home, ".claude", "projects");
  mkdirSync(transcripts, {recursive:true});
  mkdirSync(path.join(box.home, ".codex", "sessions"), {recursive:true});
  const claudeA = path.join(transcripts, "a.jsonl");
  const claudeB = path.join(transcripts, "b.jsonl");
  const codexC = path.join(box.home, ".codex", "sessions", "c.jsonl");
  writeFileSync(
    claudeA,
    [
      JSON.stringify({ version: "2.1.340", message: { role: "user", content: "secret prompt text" }, credential: "sk-should-not-leak" }),
      JSON.stringify({ version: "2.1.340", effort: "high", message: { model: "claude-opus-5-5", content: "secret answer" } }),
    ].join("\n"),
  );
  writeFileSync(claudeB, JSON.stringify({ version: "2.1.345", effort: "high", message: { model: "claude-opus-5-5" } }));
  writeFileSync(
    codexC,
    [
      JSON.stringify({ type: "session_meta", payload: { cli_version: "0.144.0" } }),
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.2-sol", effort: "medium", approval_policy: "on-request" } }),
    ].join("\n"),
  );

  writeFileSync(path.join(box.repo, "AGENTS.md"), "Be careful.\n");
  box.commit("Initial", "2026-11-30T09:00:00Z", { "README.md": "hello\n" });

  // Day 1: Claude Code session A edits src/a.ts and commits it.
  box.hook("claude", "2026-12-01T10:00:00Z", {
    hook_event_name: "SessionStart",
    session_id: "session-a",
    model: "claude-opus-5-5",
    source: "startup",
    permission_mode: "acceptEdits",
    transcript_path: claudeA,
  });
  box.hook("claude", "2026-12-01T10:01:00Z", {
    hook_event_name: "UserPromptSubmit",
    session_id: "session-a",
    prompt: "secret prompt text",
    transcript_path: claudeA,
  });
  box.hook("claude", "2026-12-01T10:02:00Z", {
    hook_event_name: "PostToolUse",
    session_id: "session-a",
    tool_name: "Write",
    tool_input: { file_path: path.join(box.repo, "src/a.ts"), content: "secret code" },
  });
  const c1 = box.commit(
    "Add a\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nCo-authored-by: Jane Doe <jane@example.com>",
    "2026-12-01T10:05:00Z",
    { "src/a.ts": "export const a = 1;\n" },
  );
  assert.equal(box.run(["hook", "git"]).status, 0);

  // Day 2: AGENTS.md changed and Claude Code updated; session B's commit is later reverted.
  writeFileSync(path.join(box.repo, "AGENTS.md"), "Be careful. Run the tests.\n");
  box.hook("claude", "2026-12-02T10:00:00Z", {
    hook_event_name: "SessionStart",
    session_id: "session-b",
    model: "claude-opus-5-5",
    permission_mode: "acceptEdits",
    transcript_path: claudeB,
  });
  box.hook("claude", "2026-12-02T10:02:00Z", {
    hook_event_name: "PostToolUse",
    session_id: "session-b",
    tool_name: "Edit",
    tool_input: { file_path: path.join(box.repo, "src/b.ts") },
  });
  const c2 = box.commit("Add b", "2026-12-02T10:05:00Z", { "src/b.ts": "export const b = 2;\n", "AGENTS.md": "Be careful. Run the tests.\n" });
  assert.equal(box.run(["hook", "git"]).status, 0);

  // Day 2: a Codex session edits src/c.ts through apply_patch.
  box.hook("codex", "2026-12-02T11:00:00Z", {
    hook_event_name: "SessionStart",
    session_id: "session-c",
    model: "gpt-6.2-sol",
    source: "startup",
    transcript_path: codexC,
  });
  box.hook("codex", "2026-12-02T11:01:00Z", {
    hook_event_name: "PostToolUse",
    session_id: "session-c",
    turn_id: "t1",
    model: "gpt-6.2-sol",
    tool_name: "apply_patch",
    tool_input: { command: ["apply_patch", "*** Begin Patch\n*** Add File: src/c.ts\n+secret patch body\n*** End Patch"] },
  });
  const c3 = box.commit("Add c", "2026-12-02T11:05:00Z", { "src/c.ts": "export const c = 3;\n" });
  assert.equal(box.run(["hook", "git"]).status, 0);

  box.git(["revert", "--no-edit", c2], { GIT_AUTHOR_DATE: "2026-12-02T15:00:00Z", GIT_COMMITTER_DATE: "2026-12-02T15:00:00Z" });
  assert.equal(box.run(["hook", "git"]).status, 0);

  assert.equal(box.run(["sync"]).status, 0);
  const log = box.run(["log"]);
  assert.equal(log.status, 0, log.stderr);
  assert.match(log.stdout, /3 sessions, 4 commits recorded/);
  assert.match(log.stdout, /codex {2}session-/);
  assert.match(log.stdout, /v0\.144\.0 · gpt-6\.2-sol · effort medium · approval on-request/);
  assert.match(log.stdout, new RegExp(`${c2.slice(0, 7)} \\(strong, reverted by `));

  const changes = box.run(["changes"]);
  assert.equal(changes.status, 0, changes.stderr);
  assert.match(changes.stdout, /claude-code · .* · session session-/);
  assert.match(changes.stdout, /version +2\.1\.340 → 2\.1\.345/);
  assert.match(changes.stdout, /AGENTS\.md +changed/);
  assert.match(changes.stdout, /before +1 session · 1 linked commit · 0 reverted/);
  assert.match(changes.stdout, /after +1 session · 1 linked commit · 1 reverted/);
  assert.match(changes.stdout, /associations, not causes/);

  const show = box.run(["show", c1]);
  assert.match(show.stdout, /Linked sessions\n {2}claude-code session-/);
  assert.match(show.stdout, /strong: edited src\/a\.ts/);
  assert.match(show.stdout, /trailers Co-Authored-By: Claude Opus 5\.5/);
  assert.doesNotMatch(show.stdout, /Jane/);

  const showCodex = box.run(["show", c3]);
  assert.match(showCodex.stdout, /codex session-/);

  const ledger = readFileSync(path.join(box.repo, ".git", "rigdiff", "events.jsonl"), "utf8");
  assert.doesNotMatch(ledger, /secret|sk-should-not-leak|credential|jane@example|Jane|Be careful/);
  assert.equal(existsSync(path.join(box.repo, ".git", "rigdiff", "errors.log")), false);
});

test("init previews, installs, stays idempotent and uninstalls", () => {
  const box = sandbox();
  box.commit("Initial", "2026-11-30T09:00:00Z", { "README.md": "hello\n" });

  const preview = box.run(["init"]);
  assert.match(preview.stdout, /Nothing was changed/);
  assert.equal(existsSync(path.join(box.repo, ".claude", "settings.local.json")), false);

  const install = box.run(["init", "--write"]);
  assert.equal(install.status, 0, install.stderr);
  const claude = JSON.parse(readFileSync(path.join(box.repo, ".claude", "settings.local.json"), "utf8"));
  assert.equal(claude.hooks.PostToolUse[0].matcher, "Write|Edit|MultiEdit|NotebookEdit");
  assert.match(claude.hooks.SessionStart[0].hooks[0].command, /cli\.ts" hook claude$/);
  const codex = JSON.parse(readFileSync(path.join(box.repo, ".codex", "hooks.json"), "utf8"));
  assert.equal(codex.hooks.PostToolUse[0].matcher, "apply_patch");
  assert.match(readFileSync(path.join(box.repo, ".git", "info", "exclude"), "utf8"), /\/\.claude\/settings\.local\.json/);
  assert.equal(box.git(["status", "--porcelain"]), "", "installed files are excluded locally, never committed");

  const again = box.run(["init", "--write"]);
  assert.doesNotMatch(again.stdout, /Applied/);

  box.commit("Second", "2026-12-01T09:00:00Z", { "src/x.ts": "x\n" });
  const status = box.run(["status"]);
  assert.match(status.stdout, /0 hook events, 0 transcript reads, 1 commit\n/);
  assert.match(status.stdout, /claude-code installed · gemini-cli not installed · codex installed · git post-commit installed/);

  const removed = box.run(["uninstall", "--write"]);
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(box.run(["status"]).stdout, /claude-code not installed · gemini-cli not installed · codex not installed · git post-commit not installed/);
});

test("hooks stay silent and succeed outside a repository or on bad input", () => {
  const outside = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rigdiff-outside-")));
  for (const input of ["not json", JSON.stringify({ hook_event_name: "Stop", session_id: "x", cwd: outside })]) {
    const result = spawnSync(process.execPath, [cli, "hook", "claude"], { cwd: outside, input, encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  }
});

test("status shows whether each installed hook has recorded anything", () => {
  const box = sandbox();
  assert.equal(box.run(["init", "--write"]).status, 0);
  const lines = (out: string) => out.trim().split(/\r?\n/);
  const index = (all: string[], prefix: string) => all.findIndex((line) => line.startsWith(prefix));
  // The CLI must format times in the same zone as time() here, so pass TZ through when it is set.
  const status = () => lines(box.run(["status"], { extraEnv: process.env.TZ !== undefined ? { TZ: process.env.TZ } : {} }).stdout);

  const before = status();
  assert.equal(before.filter((line) => line.startsWith("check   ")).length, 3);
  assert.match(before[index(before, "seen")] ?? "", /claude-code nothing yet · codex nothing yet · git post-commit nothing yet/);

  box.hook("claude", "2026-12-18T10:00:00Z", { hook_event_name: "UserPromptSubmit", session_id: "s1" });
  box.commit("first", "2026-12-18T10:05:00Z", { "a.txt": "a" });

  const after = status();
  const [hooksAt, seenAt, checkAt, errorsAt] = ["hooks", "seen", "check", "errors"].map((prefix) => index(after, prefix));
  for (const at of [hooksAt, seenAt, checkAt, errorsAt]) assert.ok(at !== undefined && at >= 0);
  assert.equal(
    after[seenAt as number],
    `seen    claude-code ${time("2026-12-18T10:00:00Z")} · codex nothing yet · git post-commit ${time("2026-12-18T10:05:00Z")}`,
  );
  const checks = after.filter((line) => line.startsWith("check   "));
  assert.equal(checks.length, 1);
  assert.match(checks[0] ?? "", /^check   codex: /);
  assert.ok((hooksAt as number) < (seenAt as number));
  assert.ok((seenAt as number) < (checkAt as number));
  assert.ok((checkAt as number) < (errorsAt as number));
});

test("status explains paused and full recording without changing either", () => {
  const box = sandbox();
  assert.equal(box.run(["init", "--write"]).status, 0);
  box.hook("claude", "2026-12-18T10:00:00Z", { hook_event_name: "UserPromptSubmit", session_id: "s1" });
  const dir = path.join(box.repo, ".git", "rigdiff");
  const ledger = readFileSync(path.join(dir, "events.jsonl"), "utf8");
  const status = (state: string) => {
    const files = readdirSync(dir).sort();
    const { stdout } = box.run(["status"]);
    assert.match(stdout, new RegExp(`event bytes · recording ${state}`));
    assert.match(stdout, /claude-code installed/);
    assert.match(stdout, /seen {4}claude-code 2026-/);
    assert.deepEqual(readdirSync(dir).sort(), files);
    assert.equal(readFileSync(path.join(dir, "events.jsonl"), "utf8"), ledger);
    return stdout.split("\n").filter((line) => line.startsWith("check   "));
  };
  const enabled = status("enabled");
  assert.equal(enabled.length, 2);
  assert.match(enabled.join("\n"), /Make a commit to test it/);

  assert.equal(box.run(["disable"]).status, 0);
  assert.deepEqual(status("paused"), ["check   recording is paused, so hooks record nothing. Resume with rigdiff enable."]);
  assert.equal(box.run(["enable"]).status, 0);
  writeFileSync(path.join(dir, "full"), "");
  const full = status("full");
  assert.equal(full.length, 1);
  assert.match(full[0] ?? "", /recording is full/);
  rmSync(path.join(dir, "full"));
  assert.deepEqual(status("enabled"), enabled);
});

test("pause, preview purge and resume with a retained named baseline", () => {
  const box = sandbox();
  assert.equal(box.run(["snapshot", "--name", "baseline"]).status, 0);
  const send = () => box.hook("codex", "2026-12-18T10:00:00Z", { hook_event_name: "Stop", session_id: "s" });
  send();
  assert.match(box.run(["disable"]).stdout, /paused/);
  send();
  assert.match(box.run(["purge"]).stdout, /Preview/);
  assert.match(box.run(["status"]).stdout, /1 hook event,/);
  assert.match(box.run(["purge", "--write"]).stdout, /removed/);
  assert.match(box.run(["status"]).stdout, /0 hook events/);
  assert.equal(box.run(["compare", "baseline", "current", "--json"]).status, 0);
  assert.match(box.run(["enable"]).stdout, /enabled/);
  send();
  assert.match(box.run(["privacy"]).stdout, /enabled/);
  assert.match(box.run(["status"]).stdout, /1 hook event,/);
});

test("a human commit in a second worktree cannot claim a first-tree edit", () => {
  const box = sandbox();
  box.commit("base", "2026-11-30T09:00:00Z", { "a.txt": "a" });
  const other = path.join(box.root, "other");
  box.git(["worktree", "add", "-b", "second", other]);
  assert.equal(box.run(["init", "--write"]).status, 0);
  box.hook("claude", "2026-12-01T10:00:00Z", {
    hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "a.txt" }, session_id: "first-tree"
  });
  writeFileSync(path.join(other, "a.txt"), "human");
  box.git(["-C", other, "commit", "-am", "human"], { GIT_COMMITTER_DATE: "2026-12-01T10:01:00Z" });
  const result = box.run(["show", "second"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /human/);
  assert.doesNotMatch(result.stdout, /strong:|first-tr/);
  assert.match(box.run(["status"]).stdout, /1 commit\n/);
});

test("invalid write requests cannot alter hooks or recording state", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const settings = path.join(box.repo, ".claude", "settings.local.json");
  const reject = (...args: string[]) => {
    const result = box.run(args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /Usage:/);
    assert.equal(result.stdout, "");
  };
  reject("init", "--write", "--agent");
  reject("init", "--agent", "claude", "--agent", "codex", "--write");
  reject("init", "--write", "--write");
  reject("disable", "--help");
  reject("sync", "--help");
  assert.equal(existsSync(settings), false);
  assert.equal(box.run(["init", "--write", "--agent", "claude"]).status, 0);
  assert.equal(existsSync(path.join(box.repo, ".codex", "hooks.json")), false);
  const original = readFileSync(settings, "utf8");
  reject("uninstall", "--help", "--write");
  assert.equal(readFileSync(settings, "utf8"), original);
  assert.equal(box.run(["disable"]).status, 0);
  reject("enable", "--dry-run");
  reject("purge", "--write", "--unexpected");
  assert.match(box.run(["privacy"]).stdout, /Recording paused/);
});

test("Gemini CLI opt-in installs, captures successful writes only and uninstalls", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const file = path.join(box.repo, ".gemini", "settings.json");
  assert.doesNotMatch(box.run(["init", "--agent", "all"]).stdout, /Gemini CLI/);
  assert.match(box.run(["init", "--agent", "gemini"]).stdout, /Gemini CLI/);
  assert.equal(existsSync(file), false);
  mkdirSync(path.dirname(file));
  writeFileSync(file, JSON.stringify({ theme: "private-marker" }));
  assert.equal(box.run(["init", "--agent", "gemini", "--write"]).status, 0);
  const settings = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(settings.hooks.AfterTool[0].matcher, "^(write_file|replace)$");
  assert.equal(settings.hooks.AfterTool[0].hooks[0].timeout, 10000);
  assert.equal(existsSync(path.join(box.repo, ".codex")), false);
  const send = (hook_event_name: string, extra = {}) => {
    const input = JSON.stringify({ hook_event_name, session_id: "g1", cwd: box.repo,
      transcript_path: "/private-marker", prompt: "private-marker", ...extra });
    const result = box.run(["hook", "gemini"], { input });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "{}\n");
    assert.equal(result.stderr, "");
  };
  send("SessionStart");
  send("BeforeAgent");
  const tool = { tool_name: "write_file", tool_input: { file_path: "file.ts", content: "private-marker" },
    tool_response: { llmContent: "private-marker" } };
  send("AfterTool", tool);
  send("AfterTool", { ...tool, tool_name: "replace" });
  send("AfterTool", { ...tool, tool_name: "read_file" });
  send("AfterTool", { ...tool, tool_response: { error: "failed" } });
  send("AfterTool", { ...tool, tool_response: {} });
  send("AfterTool", { ...tool, tool_input: { file_path: "../outside" } });
  const raw = readFileSync(path.join(box.repo, ".git/rigdiff/events.jsonl"), "utf8");
  assert.doesNotMatch(raw, /private-marker|outside|read_file|transcript/);
  const rows = raw.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[2].files, ["file.ts"]);
  assert.match(rows[0].setup[".gemini/settings.json"], /^[a-f0-9]{16}$/);
  assert.match(box.run(["log"]).stdout, /1 prompt/);
  writeFileSync(path.join(box.repo, "AGENTS.md"), "Use synthetic data.");
  send("SessionStart", { session_id: "g2" });
  const gemini = box.run(["changes", "--agent", "gemini-cli"]);
  assert.equal(gemini.status, 0);
  assert.match(gemini.stdout, /AGENTS\.md/);
  assert.doesNotMatch(box.run(["changes", "--agent", "codex"]).stdout, /AGENTS\.md/);
  assert.equal(box.run(["changes", "--agent", "gemini"]).stdout, gemini.stdout);
  assert.match(box.run(["status"]).stdout, /gemini-cli installed/);
  assert.equal(box.run(["uninstall", "--write"]).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { theme: "private-marker" });
});

test("a payload pointing outside the hook worktree cannot redirect recording", t => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const other = path.join(box.root, "other");
  box.git(["init", "-q", other]);
  for (const agent of ["gemini", "claude", "codex"]) {
    const input = JSON.stringify({ cwd: other, hook_event_name: "SessionStart", session_id: "cross" });
    assert.equal(box.run(["hook", agent], { input }).status, 0);
  }
  for (const dir of [other, box.repo]) assert.equal(existsSync(path.join(dir, ".git", "rigdiff")), false);
});

test("reports skip malformed rows between valid neighbors without echoing their contents", t => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const at = "2026-12-01T10:00:00Z";
  box.hook("claude", at, { session_id: "first", hook_event_name: "SessionStart", model: "alpha" });
  const file = path.join(box.repo, ".git/rigdiff/events.jsonl");
  const invalid = { v: 1, kind: "commit", sha: "private-marker", at, files: 1 };
  writeFileSync(file, JSON.stringify(invalid) + "\n", { flag: "a" });
  box.hook("claude", at, { session_id: "second", hook_event_name: "SessionStart", model: "beta" });
  const report = box.run(["log"]);
  assert.equal(report.status, 0);
  assert.match(report.stdout, /alpha/);
  assert.match(report.stdout, /beta/);
  assert.doesNotMatch(report.stdout + report.stderr, /private-marker/);
});

test("changes filters by agent and rejects invalid filters before reading history", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const start = (agent: "claude" | "codex", at: string, session_id: string, settings: Record<string, unknown>) =>
    box.hook(agent, at, { hook_event_name: "SessionStart", session_id, ...settings });
  start("claude", "2026-01-01T10:00:00Z", "claude-1", { effort: { level: "high" } });
  start("claude", "2026-01-01T11:00:00Z", "claude-2", { effort: { level: "medium" } });
  start("codex", "2026-01-01T12:00:00Z", "codex-1", { model: "gpt-synthetic" });
  const changes = (...args: string[]) => {
    const result = box.run(["changes", ...args]);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const claude = changes("--agent", "claude");
  assert.match(claude, /session claude-2/);
  assert.match(claude, /high → medium/);
  assert.match(claude, /Only 2 sessions/);
  assert.equal(changes("--agent", "claude-code"), claude);
  assert.match(changes(), /high → medium[\s\S]*Only 3 sessions/);
  const codex = changes("--agent", "codex");
  assert.match(codex, /No changes yet/);
  assert.doesNotMatch(codex, /claude/);

  // An unreadable ledger shows that a bad filter is refused before history is opened.
  const events = path.join(box.repo, ".git", "rigdiff", "events.jsonl");
  rmSync(events);
  mkdirSync(events);
  assert.match(box.run(["changes"]).stderr, /Expected a private regular file/);
  for (const args of [["--agent"], ["--agent", ""], ["--agent", "cluade"], ["--agent=claude"], ["--agent", "claude", "--agent", "codex"]]) {
    const result = box.run(["changes", ...args]);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /Usage: rigdiff changes/);
    assert.equal(result.stdout, "");
  }
});

test("log validates -n before loading the ledger and honors valid positive limits", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const invalidCases = [
    ["log", "-n"],
    ["log", "-n", "0"],
    ["log", "-n", "-1"],
    ["log", "-n", "1.5"],
    ["log", "-n", "9007199254740992"],
    ["log", "-n", "abc"],
    ["log", "-n", "1", "-n", "2"],
    ["log", "--bad"],
  ];
  for (const args of invalidCases) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: box.root, encoding: "utf8" });
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, /Usage:/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }

  box.commit("Initial", "2026-12-01T09:00:00Z", { "README.md": "hello\n" });

  box.hook("claude", "2026-12-01T10:00:00Z", {
    hook_event_name: "SessionStart",
    session_id: "sess-one",
    model: "claude-opus-5-5",
  });
  box.hook("claude", "2026-12-01T11:00:00Z", {
    hook_event_name: "SessionStart",
    session_id: "sess-two",
    model: "claude-opus-5-5",
  });

  const limited = box.run(["log", "-n", "1"]);
  assert.equal(limited.status, 0, limited.stderr);
  assert.match(limited.stdout, /sess-two/);
  assert.doesNotMatch(limited.stdout, /sess-one/);

  const defaulted = box.run(["log"]);
  assert.equal(defaulted.status, 0, defaulted.stderr);
  assert.match(defaulted.stdout, /sess-one/);
  assert.match(defaulted.stdout, /sess-two/);
});

test("rigdiff without a command welcomes a newcomer and names the next step", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rigdiff-welcome-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  mkdirSync(project);
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: project, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.match(run(), /Open a Git project first/);
  spawnSync("git", ["init", "-q"], { cwd: project, env });
  assert.match(run(), /No setup files found yet/);
  writeFileSync(path.join(project, "AGENTS.md"), "private rule\n");
  writeFileSync(path.join(project, "GEMINI.md"), "x\n");
  const first = run();
  assert.match(first, /Claude Code +1 file\n/);
  assert.match(first, /Codex CLI +1 file\n/);
  assert.match(first, /Gemini CLI +1 file\n/);
  assert.match(first, /rigdiff snapshot --name good/);
  assert.match(first, /rigdiff help/);
  assert.doesNotMatch(first, /rigdiff since/, "without commits there is no history to show");
  assert.doesNotMatch(first, /private rule|[a-f0-9]{16}/);
  assert.equal(existsSync(path.join(project, ".git", "rigdiff")), false, "looking writes nothing");
  run("snapshot", "--name", "before-upgrade");
  assert.match(run(), /Saved: before-upgrade[\s\S]*rigdiff compare before-upgrade/);
  assert.match(run("help"), /Usage[\s\S]*rigdiff since[\s\S]*rigdiff snapshot/);
});

test("a newcomer with nothing saved is sent to the Git history", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rigdiff-newcomer-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => assert.equal(spawnSync("git", args, { cwd: root, env }).status, 0);
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: root, env, encoding: "utf8" });
  const save = (text: string) => {
    writeFileSync(path.join(root, "AGENTS.md"), text);
    git("add", "AGENTS.md");
    git("-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "rules");
  };
  git("init", "-q");
  save("one\n");
  save("two\n");
  assert.match(run().stdout, /See what changed already: +rigdiff since "last week"/);
  assert.match(run("since", "HEAD~1").stdout, /AGENTS\.md {2}changed in [\s\S]*- one\n {4}\+ two/);
  const missing = run("compare", "good");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No snapshot or commit called "good"\. [\s\S]*rigdiff since "last week"/);
  assert.match(run("compare", "HEAD~1").stderr, /rigdiff since HEAD~1/);
});

test("a folder that cannot be read is never shown as a number of files", { skip: process.getuid?.() === 0 && "root can read everything" }, (t) => {
  const box = sandbox();
  const folder = path.join(box.home, ".gemini");
  t.after(() => {
    chmodSync(folder, 0o700);
    rmSync(box.root, { recursive: true, force: true });
  });
  mkdirSync(folder);
  chmodSync(folder, 0o000);
  assert.match(box.run(["agents"]).stdout, /Gemini CLI +0 +unknown/);
  assert.match(box.run([]).stdout, /Gemini CLI +not readable/);
});

test("the first screen counts home files only for the agents that read them there", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  mkdirSync(path.join(box.home, ".gemini"));
  writeFileSync(path.join(box.home, ".gemini", "GEMINI.md"), "home");
  const home = box.run([]).stdout;
  assert.match(home, /Gemini CLI +1 file\n/);
  assert.doesNotMatch(home, /Copilot/, "Copilot reads GEMINI.md in a project, not in ~/.gemini");
  writeFileSync(path.join(box.repo, "AGENTS.md"), "rules");
  symlinkSync("AGENTS.md", path.join(box.repo, "CLAUDE.md"));
  assert.match(box.run([]).stdout, /Claude Code +1 file, some not readable\n/);
});

test("rigdiff agents lists every agent with file counts and nothing from the files", (t) => {
  const box = sandbox();
  t.after(() => rmSync(box.root, { recursive: true, force: true }));
  const rows = () => {
    const { stdout, status } = box.run(["agents"]);
    assert.equal(status, 0);
    assert.doesNotMatch(stdout, /private-marker|[a-f0-9]{16}/);
    return Object.fromEntries(stdout.split("\n\n")[0]!.split("\n").map((line) => line.split(/ {2,}/)).map(([name, ...counts]) => [name, counts]));
  };
  const empty = rows();
  assert.deepEqual(empty.Agent, ["Project", "Home"]);
  const names = Object.keys(empty).filter((name) => name !== "Agent");
  assert.ok(names.includes("Claude Code") && names.includes("Codex CLI") && names.includes("Gemini CLI"));
  for (const name of names) assert.deepEqual(empty[name], ["0", "0"], name);

  mkdirSync(path.join(box.home, ".gemini"));
  writeFileSync(path.join(box.home, ".gemini", "GEMINI.md"), "private-marker");
  writeFileSync(path.join(box.repo, "GEMINI.md"), "private-marker");
  mkdirSync(path.join(box.repo, ".gemini"));
  writeFileSync(path.join(box.repo, ".gemini", "settings.json"), "private-marker");
  const found = rows();
  assert.deepEqual(found["Gemini CLI"], ["2", "1"]);
  assert.deepEqual(found["Claude Code"], ["0", "0"]);

  // More files than rigdiff will list is not the same as none.
  const rules = path.join(box.repo, ".claude", "rules");
  mkdirSync(rules, { recursive: true });
  for (let i = 0; i <= 500; i++) writeFileSync(path.join(rules, `${i}.md`), "");
  assert.deepEqual(rows()["Claude Code"], ["unknown", "0"]);

  // A link is not followed, so its contents are unknown too.
  symlinkSync(path.join(box.repo, "GEMINI.md"), path.join(box.repo, "CONVENTIONS.md"));
  assert.deepEqual(rows()["Aider"], ["unknown", "0"]);

  assert.match(box.run(["--help"]).stdout, /rigdiff agents/);
  assert.match(box.run(["agents", "extra"]).stderr, /Usage: rigdiff agents/);
});
