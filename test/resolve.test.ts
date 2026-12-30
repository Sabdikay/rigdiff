import "./clean-env.ts";
import assert from "node:assert/strict";
import { truncateSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { resolveTranscript, syncRepo } from "../src/resolve.ts";
import { LIMIT, eventsFile } from "../src/store.ts";
import type { EventRecord } from "../src/types.ts";

test("repeated settings preserve the latest value", () => {
  const values = ["high", "medium", "high"];
  const lines = values.map(effort => JSON.stringify({ type: "turn_context", payload: { effort } }));
  assert.deepEqual(resolveTranscript("codex", lines.join("\n")).efforts, ["medium", "high"]);
  const claude = values.map(effort => JSON.stringify({ effort }));
  assert.deepEqual(resolveTranscript("claude-code", claude.join("\n")).efforts, ["medium", "high"]);
});

test("sync limits paths and line sizes, preserves agent and worktree identity, and skips unchanged files", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-sync-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = { top: root, common: root, dir: path.join(root, "rigdiff") };
  const env = { HOME: root, CODEX_HOME: path.join(root, "codex"), CLAUDE_CONFIG_DIR: path.join(root, "claude") };
  const claude = path.join(env.CLAUDE_CONFIG_DIR, "projects");
  const codex = path.join(env.CODEX_HOME, "sessions");
  for (const dir of [claude, codex]) mkdirSync(dir, { recursive: true });
  const a = path.join(claude, "a.jsonl");
  const b = path.join(claude, "b.jsonl");
  const c = path.join(codex, "c.jsonl");
  const d = path.join(root, "outside.jsonl");
  const linked = path.join(claude, "link.jsonl");
  writeFileSync(a, [
    JSON.stringify({ version: "secret", content: "x".repeat(2 ** 21) }),
    JSON.stringify({ version: "1", content: "y".repeat(80000) }),
    "broken",
    JSON.stringify({ version: "2" }),
  ].join("\n"));
  writeFileSync(b, JSON.stringify({ version: "3" }));
  writeFileSync(c, JSON.stringify({ type: "session_meta", payload: { cli_version: "4" } }));
  writeFileSync(d, JSON.stringify({ version: "secret" }));
  if (process.platform !== "win32") symlinkSync(d, linked);
  const event = (worktree: string, transcript: string, agent: EventRecord["agent"] = "claude-code"): EventRecord => ({
    v: 1, kind: "event", at: "2026-01-01T00:00:00Z", session: "same", event: "SessionStart", worktree, transcript, agent,
  });
  const records = [event("x", a), event("y", b), event("x", c, "codex"), event("z", d), event("q", linked)];
  const result = syncRepo(repo, records, env);
  assert.deepEqual(result.map(r => [r.worktree, r.versions]), [["x", ["1", "2"]], ["y", ["3"]], ["x", ["4"]]]);
  assert.deepEqual(syncRepo(repo, [...records, ...result], env), []);
  truncateSync(eventsFile(repo), LIMIT - 1);
  assert.deepEqual(syncRepo(repo, records, env), []);
});

test("sync skips a transcript with excessive distinct labels", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-labels-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = { top: root, common: root, dir: path.join(root, "rigdiff") };
  const env = { HOME: root, CLAUDE_CONFIG_DIR: path.join(root, "claude") };
  const projects = path.join(env.CLAUDE_CONFIG_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  const transcript = path.join(projects, "a.jsonl");
  writeFileSync(transcript, Array.from({ length: 257 }, (_, i) => JSON.stringify({ version: String(i) })).join("\n"));
  const event: EventRecord = {
    v: 1, kind: "event", at: "2026-01-01T00:00:00Z", session: "s", event: "SessionStart", agent: "claude-code", transcript,
  };
  assert.deepEqual(syncRepo(repo, [event], env), []);
});

test("LF and CRLF transcripts with no final newline resolve identically without retaining message fields", () => {
  const codexLines = [
    JSON.stringify({ type: "session_meta", payload: { cli_version: "1.0.0" }, secret: "drop-me" }),
    JSON.stringify({ type: "turn_context", payload: { effort: "high" }, content: "unrelated-prompt" }),
  ];
  const codexLf = resolveTranscript("codex", codexLines.join("\n"));
  const codexCrlf = resolveTranscript("codex", codexLines.join("\r\n"));
  assert.deepEqual(codexCrlf, codexLf);
  assert.deepEqual(codexCrlf.versions, ["1.0.0"]);
  assert.deepEqual(codexCrlf.efforts, ["high"]);
  assert.doesNotMatch(JSON.stringify(codexCrlf), /drop-me|unrelated-prompt/);

  const claudeLines = [
    JSON.stringify({ version: "2.0.0", message: { role: "user", content: "unrelated-claude" } }),
    JSON.stringify({ effort: "medium", message: { model: "m-claude", content: "secret-reply" } }),
  ];
  const claudeLf = resolveTranscript("claude-code", claudeLines.join("\n"));
  const claudeCrlf = resolveTranscript("claude-code", claudeLines.join("\r\n"));
  assert.deepEqual(claudeCrlf, claudeLf);
  assert.deepEqual(claudeCrlf.versions, ["2.0.0"]);
  assert.deepEqual(claudeCrlf.efforts, ["medium"]);
  assert.doesNotMatch(JSON.stringify(claudeCrlf), /unrelated-claude|secret-reply/);
});

test("syncRepo resolves LF and CRLF unterminated transcript files identically including final effort", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-crlf-sync-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = { top: root, common: root, dir: path.join(root, "rigdiff") };
  const env = { HOME: root, CODEX_HOME: path.join(root, "codex"), CLAUDE_CONFIG_DIR: path.join(root, "claude") };
  const codexDir = path.join(env.CODEX_HOME, "sessions");
  const claudeDir = path.join(env.CLAUDE_CONFIG_DIR, "projects");
  mkdirSync(codexDir, { recursive: true });
  mkdirSync(claudeDir, { recursive: true });
  const codexLines = [
    JSON.stringify({ type: "session_meta", payload: { cli_version: "1.0.0" }, secret: "drop-me" }),
    JSON.stringify({ type: "turn_context", payload: { effort: "high" }, content: "unrelated-prompt" }),
  ];
  const claudeLines = [
    JSON.stringify({ version: "2.0.0", message: { role: "user", content: "unrelated-claude" } }),
    JSON.stringify({ effort: "medium", message: { model: "m-claude", content: "secret-reply" } }),
  ];
  const codexLf = path.join(codexDir, "lf.jsonl");
  const codexCrlf = path.join(codexDir, "crlf.jsonl");
  const claudeLf = path.join(claudeDir, "lf.jsonl");
  const claudeCrlf = path.join(claudeDir, "crlf.jsonl");
  writeFileSync(codexLf, codexLines.join("\n"));
  writeFileSync(codexCrlf, codexLines.join("\r\n"));
  writeFileSync(claudeLf, claudeLines.join("\n"));
  writeFileSync(claudeCrlf, claudeLines.join("\r\n"));

  const mk = (agent: EventRecord["agent"], transcript: string): EventRecord => ({
    v: 1, kind: "event", at: "2026-01-01T00:00:00Z", session: "s", event: "SessionStart", agent, transcript,
  });
  const codexRes = (f: string) => syncRepo(repo, [mk("codex", f)], env);
  const claudeRes = (f: string) => syncRepo(repo, [mk("claude-code", f)], env);
  assert.deepEqual(codexRes(codexCrlf).map(r => [r.versions, r.efforts]), [[["1.0.0"], ["high"]]]);
  assert.deepEqual(codexRes(codexCrlf).map(r => [r.versions, r.efforts]), codexRes(codexLf).map(r => [r.versions, r.efforts]));
  assert.deepEqual(claudeRes(claudeCrlf).map(r => [r.versions, r.efforts]), [[["2.0.0"], ["medium"]]]);
  assert.deepEqual(claudeRes(claudeCrlf).map(r => [r.versions, r.efforts]), claudeRes(claudeLf).map(r => [r.versions, r.efforts]));
  assert.doesNotMatch(JSON.stringify(codexRes(codexCrlf)), /drop-me|unrelated-prompt/);
  assert.doesNotMatch(JSON.stringify(claudeRes(claudeCrlf)), /unrelated-claude|secret-reply/);
});
