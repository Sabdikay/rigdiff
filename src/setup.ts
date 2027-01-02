import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expandFileAlternatives, loadAgents, type Agent } from "./agents.ts";
import type { AgentName, SetupHashes } from "./types.ts";
import { shortHash, tryGit, unique } from "./util.ts";

const MAX_FILES = 500;
const MAX_ENTRIES = 5_000;
const MAX_DEPTH = 8;
const MAX_BYTES = 2_000_000;

function configHome(agent: AgentName, env: NodeJS.ProcessEnv): string {
  const home = env.HOME || os.homedir();
  return agent === "claude-code"
    ? env.CLAUDE_CONFIG_DIR || path.join(home, ".claude")
    : env.CODEX_HOME || path.join(home, ".codex");
}

/** Normalize reported paths without opening arbitrary files. Recheck before synchronization. */
export function transcriptPath(agent: AgentName, value: unknown, env = process.env): string | undefined {
  if (agent === "gemini-cli") return;
  if (typeof value !== "string" || !path.isAbsolute(value) || !value.endsWith(".jsonl")) return;
  if (value.length > 4096 || /[\x00-\x1f]/.test(value)) return;
  const home = configHome(agent, env);
  if (!path.isAbsolute(home)) return;
  const relative = path.relative(home, value);
  const folders = agent === "claude-code" ? ["projects"] : ["sessions", "archived_sessions"];
  if (folders.some((dir) => relative.startsWith(dir + path.sep))) return path.resolve(value);
}

/** Refuse links, including symlinked directories and dangling links. */
export function openRegular(file: string): number | undefined {
  const absolute = path.resolve(file);
  let current = path.parse(absolute).root;
  for (const component of absolute.slice(current.length).split(path.sep)) {
    current = path.join(current, component);
    if (lstatSync(current).isSymbolicLink()) return;
  }
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.nlink !== 1) return;
  const fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.isFile() && opened.dev === stat.dev && opened.ino === stat.ino && opened.nlink === 1) return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  closeSync(fd);
}

/** File bytes, null when absent, or "unknown" when present but unavailable. */
function readSetup(file: string): Buffer | null | "unknown" {
  let fd: number | undefined;
  try {
    if (!path.isAbsolute(file)) return "unknown";
    fd = openRegular(file);
    if (fd === undefined || fstatSync(fd).size > MAX_BYTES) return "unknown";
    return readFileSync(fd);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unknown";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Folders rigdiff watches: the repository, then each agent's folder in the home directory. */
function roots(top: string, env: NodeJS.ProcessEnv, agents: readonly Agent[] = loadAgents()): { base: string; prefix: string; patterns: string[] }[] {
  const home = env.HOME || os.homedir();
  return [
    { base: top, prefix: "", patterns: unique(agents.flatMap((agent) => agent.project)) },
    ...agents.flatMap((agent) => agent.home.map(({ dir, env: name, files }) => ({
      base: (name && env[name]) || path.join(home, dir), prefix: `~/${dir}/`, patterns: files,
    }))),
  ];
}

const isPattern = (value: string): boolean => /[*{}]/.test(value);

/** Main instructions, then dot folders, then settings. Project files come before home files. */
export function byKey(a: string, b: string): number {
  const rank = (key: string) => (key.startsWith("~/") ? 4 : 0) + (isInstruction(key) ? 0 : 2) + (key.startsWith(".") ? 1 : 0);
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Prose the agent reads. Settings stay out because they can hold credentials. */
export function isInstruction(key: string): boolean {
  return /(\.(md|mdc)|(^|\/)\.\w+(rules|hints))$/.test(key);
}

/** Files watched by exact name, so their absence is always reported. */
export function setupKeys(agents: readonly Agent[] = loadAgents()): string[] {
  const keys = roots("", {}, agents).flatMap(({ prefix, patterns }) => patterns.filter((p) => !isPattern(p)).map((p) => prefix + p));
  return unique(keys).sort(byKey);
}

const compiled = new Map<string, RegExp>();

function matcher(pattern: string): RegExp {
  let regex = compiled.get(pattern);
  if (!regex) {
    const escape = (text: string) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
    regex = new RegExp("^" + pattern.split("/").map((part, i, all) =>
      part === "**" ? "(?:[^/]+/)*" : escape(part) + (i < all.length - 1 ? "/" : "")).join("") + "$");
    compiled.set(pattern, regex);
  }
  return regex;
}

const literalAlternatives = new Map<string, ReadonlySet<string>>();

function includesAlternative(pattern: string, key: string): boolean {
  let names = literalAlternatives.get(pattern);
  if (!names) {
    // Snapshots and ledger rows can contain malformed watch expressions.
    // Only validated literal names can establish a file's absence.
    try { names = new Set(expandFileAlternatives(pattern)); }
    catch { names = new Set(); }
    literalAlternatives.set(pattern, names);
  }
  return names.has(key);
}

/** Whether a missing file is known to be absent, because something watched for it. */
export function covers(watched: string[], key: string): boolean {
  return watched.some((pattern) => /[{}]/.test(pattern) ? includesAlternative(pattern, key) :
    pattern === key || (isPattern(pattern) && matcher(pattern).test(key)));
}

/** Git knows which nested files matter: tracked ones and new ones that are not ignored. */
function nested(top: string, patterns: string[]): string[] | undefined {
  if (!patterns.length) return [];
  const list = tryGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
    ...patterns.map((pattern) => ":(top,glob)" + pattern)], top);
  return list === null ? undefined : unique(list.split("\0"));
}

/** List files below the fixed part of a pattern without following links. */
function walk(base: string, pattern: string): string[] | undefined {
  const parts = pattern.split("/");
  const fixed = parts.slice(0, parts.findIndex(isPattern));
  const matches = matcher(pattern);
  const found: string[] = [];
  let entries = 0;
  const visit = (relative: string, depth: number): boolean => {
    let items;
    try {
      const folder = path.join(base, relative);
      if (lstatSync(folder).isSymbolicLink()) return found.push(relative) <= MAX_FILES;
      items = readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      return ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
    }
    for (const item of items) {
      if (++entries > MAX_ENTRIES || found.length > MAX_FILES) return false;
      const child = relative ? `${relative}/${item.name}` : item.name;
      if (item.isDirectory()) {
        if (item.name === "node_modules" || item.name === ".git") continue;
        if (depth >= MAX_DEPTH || !visit(child, depth + 1)) return false;
      } else if (matches.test(child) || (item.isSymbolicLink() && !path.extname(item.name))) {
        // A linked folder is not followed. Listing it makes the gap visible as unknown.
        found.push(child);
      }
    }
    return true;
  };
  return visit(fixed.join("/"), 0) && found.length <= MAX_FILES ? found : undefined;
}

export interface Setup {
  setup: SetupHashes;
  /** Names and patterns that were fully checked. A file they cover but do not list is absent. */
  watched: string[];
}

/** Only confirmed absence uses null. Unavailable inputs cannot imply a deletion. */
export function scan(top: string, env: NodeJS.ProcessEnv = process.env, agents: readonly Agent[] = loadAgents()): Setup {
  const hashes = new Map<string, string | null>();
  const watched: string[] = [];
  for (const { base, prefix, patterns } of roots(top, env, agents)) {
    const add = (file: string, listed: boolean) => {
      const key = prefix + file;
      if (hashes.has(key)) return;
      const bytes = readSetup(path.join(base, file));
      // A pattern can match a tracked file that was just deleted. Only exact names report absence.
      if (bytes !== null || listed) hashes.set(key, Buffer.isBuffer(bytes) ? shortHash(bytes) : bytes);
    };
    const fromGit = patterns.filter((pattern) => pattern.startsWith("**/"));
    const listed = nested(base, fromGit);
    for (const pattern of patterns) {
      const alternatives = expandFileAlternatives(pattern);
      if (alternatives) {
        // These are exact names, not a recursive directory walk. Known absence
        // is represented by the compact watch pattern, not hundreds of nulls.
        for (const file of alternatives) add(file, false);
      } else if (!isPattern(pattern)) add(pattern, true);
      else {
        const files = fromGit.includes(pattern) ? listed?.filter((file) => matcher(pattern).test(file)) : walk(base, pattern);
        if (!files || files.length > MAX_FILES) {
          hashes.set(prefix + pattern, "unknown");
          continue;
        }
        for (const file of files) add(file, false);
      }
      watched.push(prefix + pattern);
    }
  }
  const setup = Object.fromEntries([...hashes].sort(([a], [b]) => byKey(a, b)));
  return { setup, watched: unique(watched) };
}

/** Current text of an instruction file, only while it still matches the given fingerprint. */
export function instructionText(top: string, key: string, hash: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!isInstruction(key)) return;
  for (const { base, prefix } of roots(top, env)) {
    if (!key.startsWith(prefix) || (!prefix && key.startsWith("~/"))) continue;
    const bytes = readSetup(path.join(base, key.slice(prefix.length)));
    if (Buffer.isBuffer(bytes) && shortHash(bytes) === hash) return bytes.toString("utf8");
  }
}
