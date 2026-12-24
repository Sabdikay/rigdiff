import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "rigdiff package "));
const project = join(root, "consumer");
const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
const run = (bin, args, cwd = project) => execFileSync(bin, args, { cwd, env, encoding: "utf8" }).trim();
try {
  mkdirSync(project);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const [packed] = JSON.parse(run("npm", ["pack", "--json", "--offline", "--ignore-scripts", "--pack-destination", root], process.cwd()));
  const file = packed.filename;
  const modules = readdirSync("src", { recursive: true }).filter(f => f.endsWith(".ts"))
    .map(f => "dist/" + f.slice(0, -3) + ".js");
  const agents = readdirSync("agents").filter(f => f.endsWith(".json")).map(f => "agents/" + f);
  // npm includes every README next to a listed file.
  const expected = [...modules, ...agents, "agents/README.md", "package.json", "README.md", "LICENSE", "docs/PRIVACY.md"];
  assert.deepEqual(packed.files.map(f => f.path).sort(), expected.sort(), "Unexpected package contents");
  assert.equal(file, "rigdiff-" + pkg.version + ".tgz");
  writeFileSync(join(project, "package.json"), '{"private":true}');
  run("git", ["init", "-q", "--template="]);
  run("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--save-dev", join(root, file)]);
  const cli = join(project, "node_modules", ".bin", "rigdiff");
  assert.equal(run(cli, ["--version"], root), pkg.version);
  assert.match(run(cli, ["--help"], root), /rigdiff snapshot/);
  assert.match(run(cli, ["snapshot", "--json"]), /AGENTS\.md/);
  assert.ok(!existsSync(join(project, ".git", "rigdiff")));
  run(cli, ["snapshot", "--name", "before"]);
  writeFileSync(join(project, "AGENTS.md"), "Run tests.\n");
  assert.match(run(cli, ["compare", "before"]), /AGENTS\.md  added/);
  const plan = JSON.parse(run(cli, ["compare", "before", "current", "--plan", "--json"]));
  assert.ok(plan.changes.some(change => change.field === "file:AGENTS.md"));
  run(cli, ["init", "--agent", "claude", "--write"]);
  const hook = join(project, ".git", "hooks", "post-commit");
  assert.ok(existsSync(hook));
  run("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "trial"]);
  assert.match(run(cli, ["status"]), /1 commit/);
  run(cli, ["uninstall", "--write"]);
  assert.ok(!existsSync(hook));
  console.log(file + " passed offline installation, comparison, post-commit and uninstall");
} finally {
  rmSync(root, { recursive: true, force: true });
}
