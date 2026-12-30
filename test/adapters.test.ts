import "./clean-env.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, rmSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fromClaude } from "../src/adapters/claude.ts";
import { fromCodex, patchFiles } from "../src/adapters/codex.ts";
import { findRepo } from "../src/store.ts";
import { aiTrailers, headCommit } from "../src/adapters/git.ts";
import { git } from "../src/util.ts";

const top = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rigdiff-adapters-")));
after(() => rmSync(top, { recursive: true, force: true }));
mkdirSync(path.join(top, "src"), { recursive: true });
const context = { cwd: top, top, now: "2026-12-01T10:00:00.000Z" };

test("Claude Code: keeps named fields and drops everything else", () => {
  const entry = fromClaude(
    {
      hook_event_name: "SessionStart",
      session_id: "session-a",
      model: "claude-opus-5-5",
      source: "startup",
      permission_mode: "acceptEdits",
      effort: "high",
      transcript_path: "/tmp/a.jsonl",
      credential: "sk-should-not-leak",
      account: { email: "someone@example.com" },
    },
    context,
  );
  assert.ok(entry);
  assert.equal(entry.model, "claude-opus-5-5");
  assert.equal(entry.permission, "acceptEdits");
  assert.equal(entry.effort, "high");
  const serialized = JSON.stringify(entry);
  assert.doesNotMatch(serialized, /sk-should-not-leak|someone@example\.com|credential|account/);
});

test("both agents count prompt submissions without retaining text or a digest", () => {
  for (const adapt of [fromClaude, fromCodex]) {
    const event = { hook_event_name: "UserPromptSubmit", session_id: "s", prompt_id: "p1", turn_id: "p1" };
    const entry = adapt({ ...event, prompt: "fix the login bug" }, context);
    assert.ok(entry);
    assert.equal(entry.turn, "p1");
    assert.deepEqual(entry, adapt(event, context));
    assert.equal("promptSha" in entry, false);
  }
});

test("Claude Code: records edited files relative to the repository only", () => {
  const entry = fromClaude(
    {
      hook_event_name: "PostToolUse",
      session_id: "s",
      tool_name: "Write",
      tool_input: { file_path: path.join(top, "src", "a.ts"), content: "secret code" },
      tool_response: { filePath: "/etc/hosts" },
    },
    context,
  );
  assert.deepEqual(entry?.files, ["src/a.ts"]);
  assert.doesNotMatch(JSON.stringify(entry), /secret code|etc\/hosts/);
});

test("Claude Code: a model switch records both models", () => {
  const entry = fromClaude(
    { hook_event_name: "PostModelSwitch", session_id: "s", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5" },
    context,
  );
  assert.equal(entry?.model, "claude-sonnet-5-5");
  assert.equal(entry?.fromModel, "claude-opus-5-5");
});

test("rejects messages without an event or session", () => {
  assert.equal(fromClaude({ session_id: "s" }, context), null);
  assert.equal(fromCodex({ hook_event_name: "Stop" }, context), null);
});

test("Codex: takes the model from every event and file paths from patch headers", () => {
  const patch = "*** Begin Patch\n*** Update File: src/c.ts\n@@\n-old secret\n+new secret\n*** Add File: docs/x.md\n+hello\n*** End Patch";
  const entry = fromCodex(
    {
      hook_event_name: "PostToolUse",
      session_id: "c",
      turn_id: "t1",
      model: "gpt-6.2-sol",
      permission_mode: "default",
      tool_name: "apply_patch",
      tool_input: { command: ["apply_patch", patch] },
    },
    context,
  );
  assert.equal(entry?.model, "gpt-6.2-sol");
  assert.equal(entry?.turn, "t1");
  assert.deepEqual(entry?.files, ["src/c.ts", "docs/x.md"]);
  assert.doesNotMatch(JSON.stringify(entry), /secret|hello/);
});

test("patchFiles finds headers wherever the patch text sits", () => {
  assert.deepEqual(patchFiles("*** Begin Patch\n*** Delete File: old.ts\n*** End Patch"), ["old.ts"]);
  assert.deepEqual(patchFiles({ input: "*** Update File: a.ts\n*** Move to: b.ts" }), ["a.ts", "b.ts"]);
  assert.deepEqual(patchFiles({ command: "ls -la" }), []);
});

test("aiTrailers keeps AI authors by name and skips humans and emails", () => {
  const block = [
    "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
    "Co-authored-by: Jane Doe <jane@example.com>",
    "Co-authored-by: aider (gpt-6.2-sol) <aider@aider.chat>",
    "Assisted-by: LLM",
    "Agent-Logs-Url: https://github.com/example/repo/actions/runs/1",
    "Signed-off-by: Jane Doe <jane@example.com>",
  ].join("\n");
  const trailers = aiTrailers(block);
  assert.deepEqual(trailers, [
    "Co-Authored-By: Claude Opus 5.5",
    "Co-authored-by: aider (gpt-6.2-sol)",
    "Assisted-by: LLM",
    "Agent-Logs-Url",
  ]);
  assert.doesNotMatch(trailers.join(" "), /Jane|example\.com|noreply|https/);
});

test("AI trailers discard bare emails, multiple addresses and free text", () => {
  assert.deepEqual(aiTrailers("Assisted-by: Claude jane@example.invalid"), ["Assisted-by: Claude"]);
  assert.deepEqual(aiTrailers("Generated-by: Codex <a@b> <c@d> token=secret"), ["Generated-by: Codex"]);
  assert.deepEqual(aiTrailers("Co-authored-by: Jane <noreply@openai.com>"), []);
});

test("Git paths preserve Unicode, spaces and embedded delimiters", () => {
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: top, env: { ...process.env, HOME: top, GIT_CONFIG_GLOBAL: path.join(top, "empty"), GIT_CONFIG_NOSYSTEM: "1" },
  });
  git("init", "-q");
  const files = ["café.ts", "src/a b.ts"];
  if (process.platform !== "win32") files.push("src/tab\tline\nbreak.ts");
  for (const file of files) writeFileSync(path.join(top, file), "x");
  git("add", "--", ...files);
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "test");
  const repo = findRepo(top);
  assert.ok(repo);
  assert.deepEqual(headCommit(repo)?.files.sort(), files.sort());
});

test("a signed commit is recorded when log.showSignature is on", () => {
  const git = (args: string[], input?: string) => execFileSync("git", args, {
    cwd: top, input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, HOME: top, GIT_CONFIG_GLOBAL: path.join(top, "empty"), GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0", GIT_CONFIG_PARAMETERS: "", GIT_DEFAULT_HASH: "sha1" },
  }).trimEnd();
  git(["init", "-q"]);
  git(["config", "log.showSignature", "true"]);
  writeFileSync(path.join(top, "a.ts"), "x");
  git(["read-tree", "--empty"]);
  git(["add", "a.ts"]);
  // A made-up signature needs no key. Git still prints "No signature" before the format.
  const who = "Test <test@example.invalid> 1790000000 +0000";
  const sha = git(["hash-object", "-t", "commit", "-w", "--stdin"], [
    `tree ${git(["write-tree"])}`, `author ${who}`, `committer ${who}`,
    "gpgsig -----BEGIN SSH SIGNATURE-----", " ", " synthetic", " -----END SSH SIGNATURE-----",
    "", "signed", "", "Co-authored-by: Claude <noreply@example.invalid>", "",
  ].join("\n"));
  git(["update-ref", "HEAD", sha]);
  assert.notEqual(git(["log", "-1", "--format=%cI"]), git(["log", "-1", "--no-show-signature", "--format=%cI"]));
  const repo = findRepo(top);
  assert.ok(repo);
  const commit = headCommit(repo);
  assert.equal(commit?.at, "2026-09-21T14:13:20.000Z");
  assert.deepEqual(commit?.parents, []);
  assert.deepEqual(commit?.files, ["a.ts"]);
  assert.deepEqual(commit?.aiTrailers, ["Co-authored-by: Claude"]);
});

test("git log is read as UTF-8 whatever i18n.logOutputEncoding says", () => {
  const run = (args: string[], encoding: "utf8" | "latin1" = "utf8") => execFileSync("git", args, {
    cwd: top, encoding, stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, HOME: top, GIT_CONFIG_GLOBAL: path.join(top, "empty"), GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0", GIT_CONFIG_PARAMETERS: "", GIT_DEFAULT_HASH: "sha1" },
  }).trimEnd();
  run(["init", "-q"]);
  run(["config", "i18n.logOutputEncoding", "ISO-8859-1"]);
  run(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "caf\u00e9"]);
  assert.equal(run(["log", "-1", "--format=%s"], "latin1"), "caf\u00e9");
  assert.equal(git(["log", "-1", "--format=%s"], top), "caf\u00e9");
});

test("read-only Claude tools do not create edit evidence", () => {
  for (const tool_name of ["Read", "Unrecognized", "Edit"]) {
    const event = fromClaude({ session_id: "s", hook_event_name: "PostToolUse", tool_name,
      tool_input: { file_path: "x.ts" } }, context);
    assert.deepEqual(event?.files, tool_name === "Edit" ? ["x.ts"] : undefined);
  }
});

test("headCommit unfolds multiline AI trailers without keeping addresses, URLs or continuation text", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rig-trailers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: dir, env: { ...process.env, HOME: dir, GIT_CONFIG_GLOBAL: path.join(dir, "empty"), GIT_CONFIG_NOSYSTEM: "1" },
  });
  git("init", "-q");
  writeFileSync(path.join(dir, "file.txt"), "synthetic");
  git("add", "file.txt");
  const message = [
    "Synthetic commit",
    "",
    "Co-Authored-By: Claude Opus",
    "  5.5 <assistant@example.invalid>",
    "Agent-Logs-Url: https://private.example.invalid/runs/42",
    "  continuation-secret-marker",
  ].join("\n");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message);
  const repo = findRepo(dir);
  assert.ok(repo);
  const commit = headCommit(repo);
  assert.ok(commit);
  assert.deepEqual(commit.aiTrailers, ["Co-Authored-By: Claude Opus 5.5", "Agent-Logs-Url"]);
  assert.doesNotMatch(JSON.stringify(commit), /example\.invalid|https:|continuation-secret-marker/);
});

test("Claude NotebookEdit from nested cwd keeps one repo-relative path and drops cell content", () => {
  const nested = { ...context, cwd: path.join(top, "packages", "app") };
  const event = fromClaude(
    {
      session_id: "s",
      hook_event_name: "PostToolUse",
      tool_name: "NotebookEdit",
      tool_input: {
        notebook_path: "analysis.ipynb",
        new_source: "print('private-cell-marker')",
      },
      tool_response: {
        filePath: path.join(top, "packages", "app", "analysis.ipynb"),
      },
    },
    nested,
  );
  assert.deepEqual(event?.files, ["packages/app/analysis.ipynb"]);
  assert.doesNotMatch(JSON.stringify(event), /private-cell-marker/);

  const inputOnly = fromClaude(
    {
      session_id: "s",
      hook_event_name: "PostToolUse",
      tool_name: "NotebookEdit",
      tool_input: {
        notebook_path: "input-only.ipynb",
        new_source: "print('private-input-only-marker')",
      },
    },
    nested,
  );
  assert.deepEqual(inputOnly?.files, ["packages/app/input-only.ipynb"]);
  assert.doesNotMatch(JSON.stringify(inputOnly), /private-input-only-marker/);
});

test("Codex apply_patch ignores fake patch headers inside added and removed lines", () => {
  const patch = [
    "*** Begin Patch",
    "*** Update File: src/real.ts",
    "@@",
    "+*** Add File: src/fake-added.ts",
    "-*** Update File: src/fake-removed.ts",
    "+const marker = 'private-line-marker';",
    "*** End Patch",
  ].join("\n");
  const patched = fromCodex(
    { session_id: "s", hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { patch } },
    context,
  );
  assert.deepEqual(patched?.files, ["src/real.ts"]);
  assert.doesNotMatch(JSON.stringify(patched), /fake-added|fake-removed|private-line-marker/);
  const other = fromCodex(
    { session_id: "s", hook_event_name: "PostToolUse", tool_name: "shell", tool_input: { patch } },
    context,
  );
  assert.equal(other?.files, undefined);
});

test("Codex apply_patch with a string command keeps both sides of a move and drops outside paths", () => {
  const command = [
    "*** Begin Patch",
    "*** Update File: src/old.ts",
    "*** Move to: src/new.ts",
    "@@",
    "-const before = 'private-patch-marker';",
    "+const after = 'private-patch-marker';",
    "*** Delete File: src/gone.ts",
    "*** Add File: docs/added.md",
    "+private-patch-marker",
    "*** Add File: ../outside-marker.ts",
    "+private-patch-marker",
    "*** End Patch",
  ].join("\n");
  const payload = { hook_event_name: "PostToolUse", session_id: "s", tool_name: "apply_patch" };
  const entry = fromCodex({ ...payload, tool_input: { command } }, context);
  assert.deepEqual(entry?.files, ["src/old.ts", "src/new.ts", "src/gone.ts", "docs/added.md"]);
  assert.doesNotMatch(JSON.stringify(entry), /private-patch-marker|outside-marker/);
  // The same patch in a command array gives the same receipt.
  assert.deepEqual(entry, fromCodex({ ...payload, tool_input: { command: ["apply_patch", command] } }, context));
});

test("headCommit records a detached commit without a branch, and names the branch once restored", (t) => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-detached-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: dir, encoding: "utf8", env: { ...process.env, HOME: dir, GIT_CONFIG_GLOBAL: path.join(dir, "empty"), GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
  const commit = (file: string) => {
    writeFileSync(path.join(dir, file), "synthetic");
    git("add", "--", file);
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", file);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "trunk");
  const first = commit("first.txt");
  git("checkout", "-q", "--detach");
  const detached = commit("detached.txt");
  const repo = findRepo(dir);
  assert.ok(repo);

  const entry = headCommit(repo);
  assert.ok(entry);
  assert.equal(entry.sha, detached);
  assert.deepEqual(entry.parents, [first]);
  assert.deepEqual(entry.files, ["detached.txt"]);
  assert.equal("branch" in entry, false, "HEAD is not a branch name");

  git("checkout", "-q", "trunk");
  const restored = headCommit(repo);
  assert.equal(restored?.sha, first);
  assert.equal(restored?.branch, "trunk");
});
