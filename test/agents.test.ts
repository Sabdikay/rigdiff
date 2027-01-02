import "./clean-env.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { expandFileAlternatives, loadAgents, parseAgent } from "../src/agents.ts";
import { covers, scan, setupKeys } from "../src/setup.ts";
import { fileValue } from "../src/ledger.ts";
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
const examples = (pattern: string) => expandFileAlternatives(pattern) ??
  [pattern.replaceAll("**", "sample").replaceAll("*", "sample")];

test("every file in agents/ is loaded", () => {
  assert.deepEqual(loadAgents().map((agent) => agent.id + ".json").sort(), files.sort());
});

// Contributors add one JSON file. This checks each path in it, so no new test is needed.
for (const name of files) {
  test(`agents/${name}: rigdiff notices a change to every listed file`, (t) => {
    const agent = parseAgent(name.slice(0, -5), JSON.parse(readFileSync(new URL(name, folder), "utf8")));
    const { top, env } = sandbox(t);
    const cases = [
      ...agent.project.flatMap(examples).map((file) => ({ key: file, file: path.join(top, file) })),
      ...agent.home.flatMap(({ dir, files }) => files.flatMap(examples).map((file) => ({
        key: `~/${dir}/${file}`, file: path.join(env.HOME, dir, file),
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

test("literal filename alternatives are finite and don't accept lookalikes or credential paths", () => {
  const pattern = "hooks/{Before,After}{,.sh,.ps1}";
  const valid = ["hooks/Before", "hooks/Before.sh", "hooks/Before.ps1",
    "hooks/After", "hooks/After.sh", "hooks/After.ps1"];
  assert.deepEqual(expandFileAlternatives(pattern), valid);
  for (const name of valid) assert.ok(covers([pattern], name), name);
  for (const name of ["hooks/Before.md", "hooks/After.sh.bak", "hooks/sub/After", "hooks/BeforeX", pattern]) {
    assert.equal(covers([pattern], name), false, name);
  }
  assert.equal(expandFileAlternatives("hooks/*.sh"), undefined);
  assert.equal(covers(["hooks/{Broken"], "hooks/Broken"), false);
  // Persisted watched entries bypass manifest parsing. Invalid syntax must
  // never turn an unknown path into a reported absence.
  assert.equal(covers(["hooks/{Before,After}.sh?"], "hooks/Before.s"), false);
  assert.equal(covers(["hooks/{Before,After}.s?h"], "hooks/Before.sh"), false);
  assert.equal(covers(["hooks/{Before,After}.sh+"], "hooks/Before.sh"), false);
  assert.equal(fileValue({}, ["hooks/{Before,After}.s?h"], "hooks/Before.sh"), "unknown");
  assert.equal(covers(["hooks/{auth,normal}.json"], "hooks/normal.json"), false);
  assert.equal(covers(["~/../hooks/{Before,After}.sh"], "~/../hooks/Before.sh"), false);
  assert.equal(covers(["~/.fixture/" + pattern], "~/.fixture/hooks/After.ps1"), true);
  assert.equal(covers(["~/.fixture/" + pattern], "~/.fixture/hooks/after.ps1"), false);
  const manifest = { name: "Example", docs: "https://example.com", project: [pattern] };
  assert.deepEqual(parseAgent("example", manifest).project, [pattern]);
  for (const invalid of [
    "hooks/{Before,After}*", "{root,a}/Before", "**/hooks/{A,B}",
    "hooks/{A,../B}", "hooks/{A,A}", "hooks/{A}", "hooks/{A,{B,C}}",
    "hooks/{A,B}{.sh,.ps1}{a,b}", "hooks/{A,,}", "hooks/{.,..}", "hooks/{A,B}.s?h", "~/hooks/{A,B}",
    "hooks/{auth,normal}.json", "hooks/{private,public}.key", "hooks/{.env,plain}",
    "hooks/{" + Array.from({ length: 257 }, (_, i) => "N" + i).join(",") + "}",
  ]) assert.throws(() => parseAgent("example", { ...manifest, project: [invalid] }), Error, invalid);
  assert.throws(() => parseAgent("example", { ...manifest, home: [{ dir: ".{a,b}", files: ["README.md"] }] }), /home folder/);
});

test("finite alternatives report absence, removal and unreadable files without null-key bloat", (t) => {
  const { top, env } = sandbox(t);
  const expression = "hooks/{Before,After}{,.sh,.ps1}";
  const agent = parseAgent("example", {
    name: "Synthetic",
    docs: "https://example.com",
    project: [".fixture/" + expression, ".fixture/settings.json"],
    home: [{ dir: ".fixture", files: [expression] }],
  });
  const read = () => scan(top, env, [agent]);
  const patterns = [".fixture/" + expression, "~/.fixture/" + expression];
  const alternatives = patterns.flatMap((pattern) => expandFileAlternatives(pattern)!);
  const absent = read();
  assert.equal(alternatives.length, 12); // non-vacuous without any real manifest
  assert.deepEqual(absent.setup, { ".fixture/settings.json": null });
  assert.ok(patterns.every((pattern) => absent.watched.includes(pattern)));
  assert.ok(alternatives.every((file) => !Object.hasOwn(absent.setup, file)));
  assert.ok(alternatives.every((file) => fileValue(absent.setup, absent.watched, file) === "absent"));
  assert.deepEqual(setupKeys([agent]), [".fixture/settings.json"]);
  assert.ok(JSON.stringify(absent).length < JSON.stringify({
    setup: { ...absent.setup, ...Object.fromEntries(alternatives.map((file) => [file, null])) },
    watched: [...absent.watched.filter((pattern) => !patterns.includes(pattern)), ...alternatives],
  }).length);
  const unrelated = path.join(top, ".fixture/hooks/Before.md");
  write(unrelated, "private synthetic notes");
  assert.deepEqual(read(), absent);
  // A known exact path is still discovered even when ignored by Git.
  write(path.join(top, ".gitignore"), ".fixture/\n");
  for (const key of [".fixture/hooks/Before.sh", "~/.fixture/hooks/After.ps1"]) {
    const file = key.startsWith("~/") ? path.join(env.HOME, key.slice(2)) : path.join(top, key);
    write(file, "first");
    assert.match(read().setup[key] ?? "", /^[a-f0-9]{16}$/);
    rmSync(file);
    const removed = read();
    assert.equal(fileValue(removed.setup, removed.watched, key), "absent");
    writeFileSync(file, Buffer.alloc(2_000_001));
    const unreadable = read();
    assert.equal(fileValue(unreadable.setup, unreadable.watched, key), "unknown");
    rmSync(file);
    if (process.platform !== "win32") {
      symlinkSync(path.join(top, "not-there"), file);
      assert.equal(read().setup[key], "unknown");
      rmSync(file);
    }
  }
  assert.equal(fileValue(absent.setup, absent.watched, ".fixture/hooks/Before.md"), "unknown");
});
