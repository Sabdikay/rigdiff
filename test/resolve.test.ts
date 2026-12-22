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

test("sync handles LF and CRLF transcripts with an unterminated final record equally", (t) => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-crlf-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = { top: root, common: root, dir: path.join(root, "rigdiff") };
  const env = { HOME: root, CLAUDE_CONFIG_DIR: path.join(root, "claude") };
  const projects = path.join(env.CLAUDE_CONFIG_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  const lines = [
    JSON.stringify({ version: "1.0", message: "private-marker-1" }),
    JSON.stringify({ version: "2.0", message: "private-marker-2" }),
  ];
  const lf = path.join(projects, "lf.jsonl");
  const crlf = path.join(projects, "crlf.jsonl");
  writeFileSync(lf, lines.join("\n"));
  writeFileSync(crlf, lines.join("\r\n"));
  const mkEvent = (transcript: string): EventRecord => ({
    v: 1, kind: "event", at: "2026-01-01T00:00:00Z", session: "s", event: "SessionStart", agent: "claude-code", transcript,
  });
  const lfResult = syncRepo(repo, [mkEvent(lf)], env);
  const crlfResult = syncRepo(repo, [mkEvent(crlf)], env);
  assert.deepEqual(lfResult.map(r => r.versions), [["1.0", "2.0"]]);
  assert.deepEqual(crlfResult.map(r => r.versions), lfResult.map(r => r.versions));
  assert.doesNotMatch(JSON.stringify(lfResult), /private-marker/);
  assert.doesNotMatch(JSON.stringify(crlfResult), /private-marker/);
});
