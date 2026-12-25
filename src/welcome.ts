import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { loadAgents } from "./agents.ts";
import { UNKNOWN } from "./ledger.ts";
import { covers, scan } from "./setup.ts";
import type { Repo } from "./store.ts";
import { tryGit } from "./util.ts";

/** Names of saved snapshots, newest first. */
export function snapshotNames(repo: Repo): string[] {
  const folder = path.join(repo.dir, "snapshots");
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(folder).filter((file) => /^[a-z][a-z0-9_-]*\.json$/.test(file))
    .map((file) => ({ name: file.slice(0, -5), at: lstatSync(path.join(folder, file)).mtimeMs }))
    .sort((a, b) => b.at - a.at).map(({ name }) => name);
}

interface Count {
  files: number;
  /** Something is there that could not be read: a link, a file without permission or a folder that was not listed in full. */
  unknown: boolean;
}

/** Every supported agent and how many of its files exist. Shared files count for each agent that reads them. */
function countFiles(repo: Repo): { name: string; project: Count; home: Count }[] {
  const present = Object.entries(scan(repo.top).setup).filter(([, value]) => value);
  return loadAgents().map((agent) => {
    // "**/NAME.md" would also match a key in the home folder, so count each place on its own.
    const count = (patterns: string[], home: boolean): Count => {
      const found = present.filter(([key]) => key.startsWith("~/") === home && covers(patterns, key));
      const known = found.filter(([, value]) => value !== UNKNOWN);
      return { files: known.length, unknown: known.length < found.length };
    };
    return { name: agent.name, project: count(agent.project, false),
      home: count(agent.home.flatMap(({ dir, files }) => files.map((file) => `~/${dir}/${file}`)), true) };
  });
}

export function agentTable(repo: Repo): string {
  const rows = countFiles(repo).map(({ name, project, home }) =>
    [name, ...[project, home].map(({ files, unknown }) => (unknown ? UNKNOWN : String(files)))]);
  const table = [["Agent", "Project", "Home"], ...rows];
  const widths = [0, 1].map((column) => Math.max(...table.map((row) => row[column]!.length)));
  return [
    ...table.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ")),
    "",
    "A file that several agents read counts for each of them.",
    ...(rows.some((row) => row.includes(UNKNOWN)) ? ["unknown: something there is a link or cannot be read."] : []),
  ].join("\n");
}

/** What someone sees when they type only the name of the tool. Reads, never writes. */
export function welcome(repo: Repo | null, command: string): string {
  const lines = ["rigdiff: did your agent get worse, or did your setup change?", ""];
  const more = `Everything else: ${command} help`;
  if (!repo) return [...lines, "Open a Git project first, then run this again.", "", more].join("\n");
  const found = countFiles(repo).map(({ name, project, home }) =>
    ({ name, count: project.files + home.files, unknown: project.unknown || home.unknown })).filter(({ count, unknown }) => count || unknown);
  if (!found.length) {
    return [...lines, "No setup files found yet. They are the files that guide a coding agent, such as AGENTS.md or CLAUDE.md.",
      `Agents rigdiff knows: ${loadAgents().map((agent) => agent.name).join(", ")}.`, "", more].join("\n");
  }
  const width = Math.max(...found.map(({ name }) => name.length));
  lines.push("Setup found here and in your home folder", ...found.map(({ name, count, unknown }) =>
    `  ${name.padEnd(width)}  ${count ? `${count} file${count === 1 ? "" : "s"}${unknown ? ", some not readable" : ""}` : "not readable"}`), "");
  const saved = snapshotNames(repo);
  if (saved.length) {
    lines.push(`Saved: ${saved.slice(0, 5).join(", ")}${saved.length > 5 ? ` and ${saved.length - 5} more` : ""}`,
      `See what changed since then: ${command} compare ${saved[0]}`);
  } else {
    // Git may already know the answer, so a first visit does not have to end in waiting.
    if (tryGit(["rev-parse", "--verify", "HEAD^{commit}"], repo.top)) {
      lines.push(`See what changed already:        ${command} since "last week"`, "");
    }
    lines.push(`1. On a good day, save it:       ${command} snapshot --name good`,
      `2. When something feels off:     ${command} compare good`);
  }
  return [...lines, "", more].join("\n");
}
