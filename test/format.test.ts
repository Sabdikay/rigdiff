import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { renderChanges, renderLog, renderShow, time, paint } from "../src/format.ts";
import { buildLedger, type ChangePoint, type Ledger } from "../src/ledger.ts";
import type { CommitRecord } from "../src/types.ts";

test("time distinguishes repeated local minutes and includes the UTC offset", () => {
  const timesIn = (zone: string) => {
    const script = `
      import { time } from "../src/format.ts";
      console.log(time("2026-11-01T05:30:00Z"));
      console.log(time("2026-11-01T06:30:00Z"));
    `;
    return execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
      cwd: import.meta.dirname,
      env: { ...process.env, TZ: zone },
      encoding: "utf8",
    }).trim().split(/\r?\n/);
  };

  assert.deepEqual(timesIn("America/New_York"), ["2026-11-01 01:30 -04:00", "2026-11-01 01:30 -05:00"]);
  assert.deepEqual(timesIn("UTC"), ["2026-11-01 05:30 +00:00", "2026-11-01 06:30 +00:00"]);
  assert.deepEqual(timesIn("Asia/Kathmandu"), ["2026-11-01 11:15 +05:45", "2026-11-01 12:15 +05:45"]);
});

test("changes notes several changes at once and an open after-stretch", () => {
  const threeChangesOpen: ChangePoint = {
    agent: "claude-code",
    at: "2026-12-02T09:00:00.000Z",
    session: "c93e5a10aaaa",
    changes: [
      { field: "version", from: "2.1.340", to: "2.1.345" },
      { field: "effort", from: "high", to: "medium" },
      { field: "file:AGENTS.md", from: "1f28c803", to: "08e4e162" },
    ],
    before: { sessions: 2, commits: 2, reverted: 0 },
    after: { sessions: 2, commits: 2, reverted: 2 },
    open: true,
  };
  const twoChangesClosed: ChangePoint = {
    agent: "codex",
    at: "2026-12-01T08:00:00.000Z",
    session: "a1b2c3d4eeee",
    changes: [
      { field: "version", from: "0.143.0", to: "0.144.0" },
      { field: "effort", from: "low", to: "medium" },
    ],
    before: { sessions: 1, commits: 1, reverted: 0 },
    after: { sessions: 1, commits: 1, reverted: 0 },
    open: false,
  };
  const oneChangeClosed: ChangePoint = {
    agent: "claude-code",
    at: "2026-12-01T12:00:00.000Z",
    session: "d4e5f6a7bbbb",
    changes: [{ field: "model", from: "claude-sonnet-4", to: "claude-opus-5-5" }],
    before: { sessions: 1, commits: 0, reverted: 0 },
    after: { sessions: 1, commits: 1, reverted: 0 },
    open: false,
  };

  const threeLines = renderChanges([threeChangesOpen], 4).split("\n");
  const idxThreeLastChange = threeLines.indexOf("  AGENTS.md  changed (1f28c803 → 08e4e162)");
  assert.notEqual(idxThreeLastChange, -1);
  assert.equal(
    threeLines[idxThreeLastChange + 1],
    "  note       3 changes at once: these counts cannot tell which one mattered.",
  );
  assert.equal(
    threeLines[idxThreeLastChange + 2],
    "  before     2 sessions · 2 linked commits · 0 reverted",
  );
  assert.equal(
    threeLines[idxThreeLastChange + 3],
    "  after      2 sessions · 2 linked commits · 2 reverted · so far",
  );

  const twoLines = renderChanges([twoChangesClosed], 4).split("\n");
  const idxTwoLastChange = twoLines.indexOf("  effort   low → medium");
  assert.notEqual(idxTwoLastChange, -1);
  assert.equal(
    twoLines[idxTwoLastChange + 1],
    "  note     2 changes at once: these counts cannot tell which one mattered.",
  );
  assert.equal(
    twoLines[idxTwoLastChange + 2],
    "  before   1 session · 1 linked commit · 0 reverted",
  );
  assert.equal(
    twoLines[idxTwoLastChange + 3],
    "  after    1 session · 1 linked commit · 0 reverted",
  );

  const oneLines = renderChanges([oneChangeClosed], 4).split("\n");
  const idxOneLastChange = oneLines.indexOf("  model   claude-sonnet-4 → claude-opus-5-5");
  assert.notEqual(idxOneLastChange, -1);
  assert.equal(
    oneLines[idxOneLastChange + 1],
    "  before  1 session · 0 linked commits · 0 reverted",
  );
  assert.equal(
    oneLines[idxOneLastChange + 2],
    "  after   1 session · 1 linked commit · 0 reverted",
  );
  assert.equal(oneLines.some((line) => line.trimStart().startsWith("note")), false);
});

test("show says how many matched paths it omitted", () => {
  const sha = "a".repeat(40);
  const commit: CommitRecord = { v: 1, kind: "commit", at: "2026-12-02T09:00:00.000Z", sha, parents: [], files: [], aiTrailers: [] };
  const show = (files: string[], strength: "strong" | "weak") => {
    const ledger: Ledger = {
      sessions: [{ agent: "codex", id: "session-1", start: "2026-12-02T08:00:00.000Z", end: "2026-12-02T08:30:00.000Z", events: 1, prompts: 1, models: ["model-a"], versions: [], efforts: [], permissions: [], approvals: [], sandboxes: [], files: new Set(files) }],
      commits: [commit],
      links: [{ sha, session: "session-1", agent: "codex", strength, files }],
    };
    return renderShow(sha, "subject", commit, ledger, new Map());
  };
  assert.ok(show(["a.ts", "b.ts", "c.ts"], "strong").includes("strong: edited a.ts, b.ts, c.ts)"));
  const four = show(["a.ts", "b.ts", "c.ts", "d.ts"], "strong");
  assert.ok(four.includes("strong: edited a.ts, b.ts, c.ts … and 1 more)"));
  assert.equal(four.includes("d.ts"), false);
  const six = show(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"], "strong");
  assert.ok(six.includes("… and 3 more)"));
  assert.equal(six.includes("d.ts"), false);
  assert.ok(show(["a.ts", "b.ts", "c.ts", "d.ts"], "weak").includes("weak: nearby activity only"));
});

test("show labels a revert reference exactly once with or without a recorded commit", () => {
  const sha = "a".repeat(40);
  const commit: CommitRecord = { v: 1, kind: "commit", at: "2026-12-02T09:00:00Z", sha, parents: [], files: [], aiTrailers: [] };
  const ledger: Ledger = { sessions: [], commits: [], links: [] };
  for (const record of [commit, undefined]) {
    const output = renderShow(sha, "subject", record, ledger, new Map([[sha, "b".repeat(40)]]));
    const references = output.split("\n").filter(line => line.includes("reverted by"));
    assert.deepEqual(references, ["  reverted by bbbbbbb (Git message reference only, patch unverified)"]);
    assert.equal(output.includes("no record"), !record);
  }
});

test("log distinguishes reused session IDs by short worktree identity", () => {
  const event = {
    v: 1, kind: "event", event: "SessionStart", agent: "codex",
    session: "same-session-id",
  } as const;
  const legacyAt = "2026-12-02T08:00:00.000Z";
  const firstAt = "2026-12-02T09:00:00.000Z";
  const secondAt = "2026-12-02T10:00:00.000Z";
  const ledger = buildLedger([
    { ...event, at: legacyAt },
    { ...event, at: firstAt, worktree: "a1b2c3d4e5f6", transcript: "/synthetic/first/session.jsonl" },
    { ...event, at: secondAt, worktree: "f6e5d4c3b2a1", transcript: "/synthetic/second/session.jsonl" },
  ]);
  const output = renderLog(ledger, new Map(), 20);
  const headings = output.split("\n").filter((line) => line.includes("  codex  same-ses"));
  assert.deepEqual(headings, [
    `${time(secondAt)}  codex  same-ses · tree f6e5d4c3`,
    `${time(firstAt)}  codex  same-ses · tree a1b2c3d4`,
    `${time(legacyAt)}  codex  same-ses`,
  ]);
  assert.doesNotMatch(output, /a1b2c3d4e5f6|f6e5d4c3b2a1|\/synthetic\//);
});

test("empty log suggests read-only diagnostics before installation", () => {
  const emptyLedger: Ledger = { sessions: [], commits: [], links: [] };
  const output = renderLog(emptyLedger, new Map(), 20);
  assert.match(output, /rigdiff status/);
  assert.match(output, /rigdiff snapshot` to preview setup fingerprints/);
  assert.match(output, /rigdiff init\b/);
  assert.doesNotMatch(output, /--write/);
});

test("color marks only changed lines and leaves the text itself alone", () => {
  const plain = "good → current · 1 change\n  AGENTS.md  changed\n    - old\n    + new\nNext: undo";
  const painted = paint(plain);
  assert.equal(painted.split("\n")[2], "\u001b[36m    - old\u001b[39m");
  assert.equal(painted.split("\n")[3], "\u001b[33m    + new\u001b[39m");
  assert.equal(paint("  AGENTS.md  changed · edited by Codex CLI now"), "  AGENTS.md  changed · \u001b[1medited by Codex CLI now\u001b[22m");
  assert.equal(painted.replace(/\u001b\[\d+m/g, ""), plain);
});
