import "./clean-env.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { loadAgents, parseAgent } from "../src/agents.ts";
import { covers, scan } from "../src/setup.ts";
import { git } from "../src/util.ts";

const folder = new URL("../agents/", import.meta.url);
const files = readdirSync(folder).filter((name) => name.endsWith(".json"));

function sandbox(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rig-agents-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const top = path.join(root, "repo");
  mkdirSync(top);
  git(["init", "-q", "--template="], top);
  return { top, env: { HOME: root } };
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A path the pattern should find: ** becomes a folder and * becomes a name. */
const example = (pattern: string) => pattern.replaceAll("**", "sample").replaceAll("*", "sample");

test("every file in agents/ is loaded", () => {
  assert.deepEqual(loadAgents().map((agent) => agent.id + ".json").sort(), files.sort());
});

// Contributors add one JSON file. This checks each path in it, so no new test is needed.
for (const name of files) {
  test(`agents/${name}: rigdiff notices a change to every listed file`, (t) => {
    const agent = parseAgent(name.slice(0, -5), JSON.parse(readFileSync(new URL(name, folder), "utf8")));
    const { top, env } = sandbox(t);
    const cases = [
      ...agent.project.map((pattern) => ({ key: example(pattern), file: path.join(top, example(pattern)) })),
      ...agent.home.flatMap(({ dir, files }) => files.map((pattern) => ({
        key: `~/${dir}/${example(pattern)}`, file: path.join(env.HOME, dir, example(pattern)),
      }))),
    ];
    for (const { key, file } of cases) {
      assert.equal(scan(top, env).setup[key] ?? null, null, `${key} starts absent`);
      write(file, "before");
      const before = scan(top, env).setup[key];
      assert.match(before ?? "", /^[a-f0-9]{16}$/, `${key} is found`);
      write(file, "after");
      assert.notEqual(scan(top, env).setup[key], before, `${key} changes`);
      rmSync(file);
    }
  });
}

test("OpenCode skills are found in nested folders, as SKILL.md and as flat Markdown", (t) => {
  const agent = loadAgents().find(({ id }) => id === "opencode");
  assert.ok(agent);
  const { top, env } = sandbox(t);
  for (const folder of [".opencode", ".claude", ".agents"]) {
    const skills = `packages/web/${folder}/skills`;
    for (const key of [`${skills}/review.md`, `${skills}/release/SKILL.md`, `${skills}/team/release/SKILL.md`]) {
      write(path.join(top, key), "synthetic");
      // Other agents share these folders, so check OpenCode's own list too.
      assert.ok(covers(agent.project, key), `${key} is listed for OpenCode`);
      assert.match(scan(top, env).setup[key] ?? "", /^[a-f0-9]{16}$/, `${key} is found`);
    }
    // Files that support a skill are not skills.
    const support = `${skills}/release/references/policy.md`;
    write(path.join(top, support), "synthetic");
    assert.equal(support in scan(top, env).setup, false, `${support} is left out`);
  }
});

test("agent files explain what is wrong with them", () => {
  const good = { name: "Example", docs: "https://example.com/docs", project: ["EXAMPLE.md"] };
  assert.deepEqual(parseAgent("example", good), { id: "example", ...good, home: [] });
  const broken: [unknown, RegExp][] = [
    [[], /JSON object/],
    [{ ...good, name: "" }, /"name"/],
    [{ ...good, docs: "example.com" }, /"docs".*https/],
    [{ ...good, project: [] }, /at least one file/],
    [{ ...good, projects: ["x"] }, /unknown field "projects"/],
    [{ ...good, project: ["/etc/passwd"] }, /relative/],
    [{ ...good, project: ["../other/AGENTS.md"] }, /relative/],
    [{ ...good, project: [".example/**"] }, /end with a file name/],
    [{ ...good, project: [".example/*"] }, /extension/],
    [{ ...good, project: [".env"] }, /secrets/],
    [{ ...good, home: [{ dir: ".ssh", files: ["config"] }] }, /secrets/],
    [{ ...good, home: [{ dir: "Documents", files: ["notes.md"] }] }, /start with a dot/],
    [{ ...good, home: [{ dir: ".example", files: ["auth.json"] }] }, /secrets/],
  ];
  for (const [value, message] of broken) assert.throws(() => parseAgent("example", value), message);
  assert.throws(() => parseAgent("Bad Name", good), /file name/);
});
