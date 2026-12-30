import "./clean-env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, truncateSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { append, bytes, control, eventsFile, LIMIT, logError, readRecords, recording } from "../src/store.ts";

const event = { v: 1, kind: "event", agent: "codex", event: "Stop", session: "test", at: "2026-12-01T10:00:00Z" } as const;

test("ledger stops before the limit and purge preserves unrelated files while paused", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = { top: dir, common: dir, dir };
  const file = eventsFile(repo);
  append(repo, event);
  assert.match(readRecords(repo)[0]!.worktree!, /^[a-f0-9]{16}$/);
  truncateSync(file, LIMIT - 1);
  append(repo, event);
  assert.equal(bytes(file), LIMIT - 1);
  assert.equal(recording(repo), "full");
  writeFileSync(path.join(dir, "keep"), "mine");
  control(repo, "purge");
  append(repo, event);
  assert.equal(bytes(file), 0);
  assert.equal(recording(repo), "paused");
  assert.equal(readFileSync(path.join(dir, "keep"), "utf8"), "mine");
  control(repo, "enable");
  append(repo, event);
  assert.equal(readRecords(repo).length, 1);
  logError(repo, "hook git", new Error("sensitive path"));
  assert.doesNotMatch(readFileSync(path.join(dir, "errors.log"), "utf8"), /sensitive/);
});

test("ledger refuses linked files and skips torn lines", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = { top: dir, common: dir, dir };
  const file = eventsFile(repo);
  const target = path.join(dir, "keep");
  writeFileSync(target, "mine");
  symlinkSync(target, file);
  assert.throws(() => append(repo, event));
  assert.equal(readFileSync(target, "utf8"), "mine");
  rmSync(file);
  writeFileSync(file, "{broken\n");
  append(repo, event);
  assert.equal(readRecords(repo).length, 1);
});

test("append isolates incomplete tails and ignores invalid version-one rows", t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = { top: dir, common: dir, dir };
  const file = eventsFile(repo);
  const invalid = [{ ...event, files: [42] }, { ...event, setup: ["bad"] },
    { ...event, kind: "commit" }, { ...event, kind: "resolved" }];
  writeFileSync(file, invalid.map(x => JSON.stringify(x)).join("\n") + '\n{"v":1');
  assert.equal(append(repo, event), true);
  assert.equal(readRecords(repo).length, 1);
  writeFileSync(file, JSON.stringify(event));
  assert.equal(append(repo, event), true);
  assert.equal(readRecords(repo).length, 2);
  control(repo, "disable");
  assert.equal(append(repo, event), false);
  truncateSync(file, LIMIT + 1);
  assert.throws(() => readRecords(repo), /size limit/);
});

test("logError enforces its 65536-byte cap, discards exceptions, and respects paused/full states", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "errors-cap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = { top: dir, common: dir, dir };
  const errFile = path.join(dir, "errors.log");
  const secretMarker = "SYNTHETIC_SECRET_MARKER_XYZ";

  // Seed near the 65,536-byte cap with room for exactly zero full lines.
  const seed = "x".repeat(65535) + "\n";
  writeFileSync(errFile, seed);
  assert.equal(bytes(errFile), 65536);

  // Normal (enabled) state at cap: refuses to append a partial line and discards exception details.
  logError(repo, "hook codex", new Error(secretMarker));
  assert.equal(bytes(errFile), 65536);
  assert.doesNotMatch(readFileSync(errFile, "utf8"), new RegExp(secretMarker));

  // Leave enough room for one line: enabled state writes exactly one complete line without exception marker.
  const nearCap = "y".repeat(65536 - 100) + "\n";
  writeFileSync(errFile, nearCap);
  const nearBytes = bytes(errFile);
  logError(repo, "hook codex", new Error(secretMarker));
  const after = readFileSync(errFile, "utf8");
  const writtenBytes = bytes(errFile);
  const oneLineBytes = writtenBytes - nearBytes;
  assert.ok(writtenBytes <= 65536);
  assert.ok(oneLineBytes > 0);
  assert.ok(after.endsWith(" hook codex failed\n"));
  assert.doesNotMatch(after, new RegExp(secretMarker));

  // One byte short of a full line: file must remain byte-for-byte unchanged.
  const oneByteShort = "z".repeat(65536 - oneLineBytes) + "\n";
  assert.equal(Buffer.byteLength(oneByteShort, "utf8"), 65536 - oneLineBytes + 1);
  writeFileSync(errFile, oneByteShort);
  logError(repo, "hook codex", new Error(secretMarker));
  assert.equal(readFileSync(errFile, "utf8"), oneByteShort);
  assert.doesNotMatch(readFileSync(errFile, "utf8"), new RegExp(secretMarker));

  // Restore exact one-line-written file for paused/full checks.
  writeFileSync(errFile, after);

  // Paused state: skips logging cleanly.
  control(repo, "disable");
  assert.equal(recording(repo), "paused");
  logError(repo, "hook codex", new Error(secretMarker));
  assert.equal(bytes(errFile), writtenBytes);

  // Full state (events.jsonl exceeding LIMIT): skips logging cleanly.
  control(repo, "enable");
  const evFile = eventsFile(repo);
  writeFileSync(evFile, "");
  truncateSync(evFile, LIMIT - 1);
  append(repo, event);
  assert.equal(recording(repo), "full");
  logError(repo, "hook codex", new Error(secretMarker));
  assert.equal(bytes(errFile), writtenBytes);
  assert.doesNotMatch(readFileSync(errFile, "utf8"), new RegExp(secretMarker));
});
