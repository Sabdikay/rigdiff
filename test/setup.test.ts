import "./clean-env.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { byKey, covers, isInstruction, scan, setupKeys } from "../src/setup.ts";
import { git } from "../src/util.ts";

const SETUP_KEYS = setupKeys();
const fingerprint = (top: string, env: NodeJS.ProcessEnv) => scan(top, env).setup;

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-setup-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const top = path.join(root, "repo");
  const env = { HOME: root, CODEX_HOME: path.join(root, "x"), CLAUDE_CONFIG_DIR: path.join(root, "c") };
  for (const dir of [top, env.CODEX_HOME, env.CLAUDE_CONFIG_DIR]) mkdirSync(dir);
  git(["init", "-q", "--template="], top);
  return { top, env };
}

test("fingerprints use custom homes, expose stable keys and omit raw contents", (t) => {
  const { top, env } = fixture(t);
  const claude = path.join(env.CLAUDE_CONFIG_DIR, "settings.json");
  writeFileSync(claude, "secret");
  writeFileSync(path.join(env.CODEX_HOME, "AGENTS.md"), "secret");
  const setup = fingerprint(top, env);
  assert.deepEqual(Object.keys(setup), SETUP_KEYS);
  assert.match(setup["~/.claude/settings.json"] ?? "", /^[a-f0-9]{16}$/);
  assert.equal(setup["~/.claude/settings.json"], setup["~/.codex/AGENTS.md"]);
  assert.equal(setup["AGENTS.md"], null);
  assert.doesNotMatch(JSON.stringify(setup), /secret/);
  assert.deepEqual(fingerprint(top, env), setup);
  writeFileSync(claude, "changed");
  assert.notEqual(fingerprint(top, env)["~/.claude/settings.json"], setup["~/.claude/settings.json"]);
});

test("a setup file over the size limit is unavailable, not missing", (t) => {
  const { top, env } = fixture(t);
  const file = path.join(top, "AGENTS.md");
  writeFileSync(file, Buffer.alloc(2_000_000));
  assert.match(fingerprint(top, env)["AGENTS.md"] ?? "", /^[a-f0-9]{16}$/);
  writeFileSync(file, Buffer.alloc(2_000_001));
  assert.equal(fingerprint(top, env)["AGENTS.md"], "unknown");
});

test("setup skips linked files and directories", { skip: process.platform === "win32" }, (t) => {
  const { top, env } = fixture(t);
  const file = path.join(env.CLAUDE_CONFIG_DIR, "settings.json");
  writeFileSync(file, "private");
  symlinkSync(file, path.join(top, "AGENTS.md"));
  symlinkSync(env.CLAUDE_CONFIG_DIR, path.join(top, ".claude"));
  const setup = fingerprint(top, env);
  assert.equal(setup["AGENTS.md"], "unknown");
  assert.equal(setup[".claude/settings.json"], "unknown");
});

test("setup discovery ignores unsupported files and reacts only to allowlisted edits", (t) => {
  const { top, env } = fixture(t);
  const supported = path.join(top, "AGENTS.md");
  const dotenv = path.join(top, ".env");
  const backup = path.join(top, ".claude", "settings.json.bak");
  const lookalike = path.join(top, "docs", "AGENTS.md.txt");
  mkdirSync(path.dirname(backup), { recursive: true });
  mkdirSync(path.dirname(lookalike), { recursive: true });

  writeFileSync(supported, "root-instructions-v1");
  writeFileSync(dotenv, "SECRET=initial");
  writeFileSync(backup, "{}");
  writeFileSync(lookalike, "notes-v1");

  const initial = fingerprint(top, env);
  assert.deepEqual(Object.keys(initial), SETUP_KEYS);
  assert.match(initial["AGENTS.md"] ?? "", /^[a-f0-9]{16}$/);

  // Modify unsupported files: every fingerprint must remain identical.
  writeFileSync(dotenv, "SECRET=changed");
  writeFileSync(backup, '{"backup": true}');
  writeFileSync(lookalike, "notes-v2");
  assert.deepEqual(fingerprint(top, env), initial);

  // Modify the supported root file: exactly one key must change.
  writeFileSync(supported, "root-instructions-v2");
  const after = fingerprint(top, env);
  const changed = SETUP_KEYS.filter((key) => after[key] !== initial[key]);
  assert.deepEqual(changed, ["AGENTS.md"]);
});

test("identical AGENTS.md and CLAUDE.md files in home and project scopes stay isolated", (t) => {
  const { top, env } = fixture(t);
  const homeAgents = path.join(env.CODEX_HOME, "AGENTS.md");
  const projAgents = path.join(top, "AGENTS.md");
  const homeClaude = path.join(env.CLAUDE_CONFIG_DIR, "CLAUDE.md");
  const projClaude = path.join(top, "CLAUDE.md");

  for (const file of [homeAgents, projAgents, homeClaude, projClaude]) {
    writeFileSync(file, "identical-bytes");
  }

  const base = fingerprint(top, env);
  const serialized = JSON.stringify(base);
  assert.equal(serialized.includes(env.HOME), false);
  assert.equal(serialized.includes(env.CODEX_HOME), false);
  assert.equal(serialized.includes(env.CLAUDE_CONFIG_DIR), false);
  assert.equal(base["AGENTS.md"], base["~/.codex/AGENTS.md"]);
  assert.equal(base["CLAUDE.md"], base["~/.claude/CLAUDE.md"]);

  const checkSingleChange = (file: string, expectedKey: string, label: string) => {
    const before = fingerprint(top, env);
    writeFileSync(file, label);
    const after = fingerprint(top, env);
    const changed = SETUP_KEYS.filter((key) => after[key] !== before[key]);
    assert.deepEqual(changed, [expectedKey], label);
  };

  checkSingleChange(homeAgents, "~/.codex/AGENTS.md", "home-agents-updated");
  checkSingleChange(projAgents, "AGENTS.md", "project-agents-updated");
  checkSingleChange(homeClaude, "~/.claude/CLAUDE.md", "home-claude-updated");
  checkSingleChange(projClaude, "CLAUDE.md", "project-claude-updated");
});

test("empty setup file keeps a stable hash distinct from absence across delete and recreate", (t) => {
  const { top, env } = fixture(t);
  const file = path.join(top, "AGENTS.md");
  const unrelated = (a: Record<string, string | null>, b: Record<string, string | null>) => {
    for (const key of SETUP_KEYS) {
      if (key !== "AGENTS.md") assert.equal(a[key], b[key], key);
    }
  };

  const before = fingerprint(top, env);
  assert.equal(before["AGENTS.md"], null);

  writeFileSync(file, "");
  const created = fingerprint(top, env);
  assert.match(created["AGENTS.md"] ?? "", /^[a-f0-9]{16}$/);
  assert.notEqual(created["AGENTS.md"], null);
  unrelated(before, created);

  rmSync(file);
  const deleted = fingerprint(top, env);
  assert.equal(deleted["AGENTS.md"], null);
  unrelated(before, deleted);

  writeFileSync(file, "");
  const recreated = fingerprint(top, env);
  assert.equal(recreated["AGENTS.md"], created["AGENTS.md"]);
  unrelated(before, recreated);
});

test("nested instructions, skills, subagents and rules are found, ignored folders are not", (t) => {
  const { top, env } = fixture(t);
  const put = (file: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "x");
  };
  for (const file of [
    ".gitignore", "api/AGENTS.md", "api/v2/CLAUDE.md", "node_modules/pkg/AGENTS.md",
    ".claude/skills/deploy/SKILL.md", ".claude/skills/deploy/run.sh", ".claude/agents/reviewer.md",
    ".claude/rules/team/style.md", ".claude/commands/ship.md",
  ]) put(path.join(top, file));
  writeFileSync(path.join(top, ".gitignore"), "node_modules/\n.claude/skills/\n");
  put(path.join(env.CLAUDE_CONFIG_DIR, "skills/mine/SKILL.md"));
  const found = Object.entries(fingerprint(top, env)).filter(([, hash]) => hash).map(([key]) => key);
  assert.deepEqual(found.sort(), [
    ".claude/agents/reviewer.md", ".claude/commands/ship.md", ".claude/rules/team/style.md",
    ".claude/skills/deploy/SKILL.md", "api/AGENTS.md", "api/v2/CLAUDE.md", "~/.claude/skills/mine/SKILL.md",
  ]);
});

test("a folder with too many files, or behind a link, is unknown rather than empty", { skip: process.platform === "win32" }, (t) => {
  const { top, env } = fixture(t);
  const commands = path.join(top, ".claude", "commands");
  mkdirSync(commands, { recursive: true });
  for (let i = 0; i <= 500; i++) writeFileSync(path.join(commands, i + ".md"), "x");
  mkdirSync(path.join(top, ".claude", "skills"));
  symlinkSync(commands, path.join(top, ".claude", "skills", "linked"));
  symlinkSync(commands, path.join(top, ".claude", "skills", "logo.png"));
  const { setup, watched } = scan(top, env);
  assert.equal(setup[".claude/commands/**/*.md"], "unknown");
  assert.equal(watched.includes(".claude/commands/**/*.md"), false);
  assert.equal(setup[".claude/skills/linked"], "unknown");
  assert.equal(".claude/skills/logo.png" in setup, false, "a link that cannot be a watched file or a folder is ignored");
});

test("covers tells a removed file from one that was never watched", () => {
  const watched = ["AGENTS.md", "**/CLAUDE.md", ".claude/skills/**/SKILL.md"];
  for (const key of ["AGENTS.md", "CLAUDE.md", "a/b/CLAUDE.md", ".claude/skills/x/SKILL.md"]) assert.ok(covers(watched, key), key);
  for (const key of ["a/AGENTS.md", "xCLAUDE.md", ".claude/skills/x/run.sh", ".cursorrules"]) assert.ok(!covers(watched, key), key);
});

test("only prose counts as instructions whose text may be saved and shown", () => {
  for (const key of ["AGENTS.md", ".cursor/rules/style.mdc", ".cursorrules", "api/.windsurfrules", ".goosehints", "~/.claude/CLAUDE.md"]) {
    assert.ok(isInstruction(key), key);
  }
  for (const key of [".mcp.json", "~/.codex/config.toml", ".aider.conf.yml", "rules", ".env.md.bak"]) assert.ok(!isInstruction(key), key);
});

test("files are listed with main instructions first, then dot folders, settings and home files", () => {
  const order = ["AGENTS.md", "api/AGENTS.md", ".claude/skills/a/SKILL.md", ".mcp.json", "~/.claude/CLAUDE.md", "~/.claude/settings.json"];
  assert.deepEqual([...order].reverse().sort(byKey), order);
});
