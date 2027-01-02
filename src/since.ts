import { execFileSync } from "node:child_process";
import { expandFileAlternatives, loadAgents } from "./agents.ts";
import { editedBy } from "./format.ts";
import { lastEdit, UNKNOWN, type Edit, type Ledger } from "./ledger.ts";
import { renderLines } from "./lines.ts";
import { byKey, covers, instructionText, isInstruction, scan } from "./setup.ts";
import { bytes, eventsFile, type Repo } from "./store.ts";
import { nowIso, shortHash, tryGit, unique } from "./util.ts";
import { snapshotNames } from "./welcome.ts";

const USAGE = `Usage: rigdiff since ["last week" | 2026-12-01 | a commit, tag or branch] [--json]`;
const MAX_BYTES = 2_000_000;
const LINK = "120000";

interface Change {
  file: string;
  from: string;
  to: string;
  before?: Buffer;
  link: boolean;
  commits: number;
  latest?: { sha: string; author: string; day: string; subject: string };
  committed: boolean;
  edit?: Edit;
}

const visible = (text: string): string => text.replace(/[\x00-\x1f\x7f-\x9f]/g, "?");
const short = (text: string, max = 72): string => (text.length > max ? text.slice(0, max - 1) + "…" : text);

/** A commit, tag or branch by name. Otherwise a date, and the last commit made before it. */
function startOf(when: string, top: string): { sha: string; oldest: boolean } {
  if (!tryGit(["rev-parse", "--verify", "HEAD^{commit}"], top)) {
    throw new Error("No commits yet, so Git has no history to compare with. Try rigdiff snapshot --name good.");
  }
  const named = tryGit(["rev-parse", "--verify", "--end-of-options", when + "^{commit}"], top);
  if (named) return { sha: named, oldest: false };
  const seconds = Number(tryGit(["rev-parse", "--since=" + when], top)?.match(/^--max-age=(\d+)$/)?.[1]);
  // Git reads words it does not know as "now", which would look like "nothing changed".
  if (!seconds || Math.abs(Date.now() / 1000 - seconds) < 5) {
    throw new Error(`Cannot read "${visible(when)}" as a date or a commit. Try "last week", "3 days ago" or 2026-12-01.`);
  }
  const before = tryGit(["rev-list", "-1", `--before=${seconds}`, "HEAD"], top);
  if (before) return { sha: before, oldest: false };
  const root = tryGit(["rev-list", "--max-parents=0", "HEAD"], top)?.split("\n").at(-1);
  if (!root) throw new Error("Cannot read the Git history here.");
  return { sha: root, oldest: true };
}

function blob(sha: string, file: string, top: string): Buffer | undefined {
  try {
    return execFileSync("git", ["cat-file", "blob", `${sha}:${file}`], {
      cwd: top, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" }, stdio: ["ignore", "pipe", "ignore"], maxBuffer: MAX_BYTES,
    });
  } catch {
    return;
  }
}

/** Setup files that differ between a commit and the working tree. Git decides, so its line-ending rules apply. */
function changedSince(sha: string, patterns: string[], setup: Record<string, string | null>, top: string): Change[] {
  const paths = patterns.flatMap((pattern) => {
    const alternatives = expandFileAlternatives(pattern);
    return alternatives ? alternatives.map((file) => ":(top,literal)" + file) : [":(top,glob)" + pattern];
  });
  const diff = (from: string, ...format: string[]) => tryGit(
    ["--no-optional-locks", "diff", ...format, "-z", "--no-renames", "--no-ext-diff", "--no-relative", "--ignore-submodules", from, "--", ...paths], top);
  const raw = diff(sha, "--raw");
  if (raw === null) throw new Error("Cannot compare with this commit. Part of its history may be missing here.");
  const pending = new Set((diff("HEAD", "--name-only") ?? "").split("\0"));
  const parts = raw.split("\0");
  const changes: Change[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode = "", newMode = "", , , status = ""] = parts[i]!.slice(1).split(" ");
    const file = parts[i + 1]!;
    if (!covers(patterns, file)) continue;
    const link = oldMode === LINK || newMode === LINK;
    const before = status === "A" || oldMode === LINK ? undefined : blob(sha, file, top);
    const from = status === "A" ? "absent" : before ? shortHash(before) : UNKNOWN;
    const to = status === "D" ? "absent" : (setup[file] ?? UNKNOWN);
    // Only the permission bits changed.
    if (from === to && from !== UNKNOWN) continue;
    const log = tryGit(["log", "--no-show-signature", "--format=%h%x1f%H%x1f%an%x1f%cs%x1f%s", `${sha}..HEAD`, "--", `:(top,literal)${file}`], top);
    const rows = (log ?? "").split("\n").filter(Boolean);
    const [, full = "", author = "", day = "", subject = ""] = rows[0]?.split("\x1f") ?? [];
    changes.push({ file, from, to, link, commits: rows.length, committed: !pending.has(file),
      ...(before ? { before } : {}), ...(rows.length ? { latest: { sha: full, author, day, subject } } : {}) });
  }
  return changes.sort((a, b) => byKey(a.file, b.file));
}

function describe(change: Change, top: string): string[] {
  const verb = change.from === "absent" ? "added" : change.to === "absent" ? "removed" : "changed";
  const { latest, commits } = change;
  const by = latest && `${latest.sha.slice(0, 7)} by ${visible(latest.author)}, ${latest.day}: ${short(visible(latest.subject))}`;
  const pending = change.committed ? "" : by ? ", plus edits not committed yet" : ", not committed yet";
  const where = (!by ? "" : commits > 1 ? ` in ${commits} commits, latest ${by}` : ` in ${by}`) + pending;
  const line = `  ${visible(change.file)}  ${verb}${where}${editedBy(change.edit)}`;
  if (verb !== "changed") return [line];
  if (change.link) return [`${line} (it is or was a link, so contents are not shown)`];
  if (!isInstruction(change.file)) return [`${line} (settings can hold secrets, so contents are not shown)`];
  const after = instructionText(top, change.file, change.to);
  if (!change.before) return [`${line} (this clone does not have the older text)`];
  if (after === undefined) return [`${line} (the current text cannot be read)`];
  return [line, ...renderLines(change.before.toString("utf8"), after).map((text) => "    " + text)];
}

/** What changed in the project's setup since a date or commit. Needs only Git, so it works before anything was saved. */
export function runSince(args: string[], repo: Repo, load: () => Ledger, command = "rigdiff"): string {
  const json = args.includes("--json");
  const rest = args.filter((arg) => arg !== "--json");
  if (rest.length > 1) throw new Error(`Put the date in quotes. ${USAGE}`);
  if (rest[0]?.startsWith("-") || rest[0] === "") throw new Error(USAGE);
  const start = startOf(rest[0] ?? "1 week ago", repo.top);
  const at = new Date(tryGit(["show", "-s", "--no-show-signature", "--format=%cI", start.sha], repo.top) ?? "").toISOString();
  const patterns = unique(loadAgents().flatMap((agent) => agent.project));
  const { setup } = scan(repo.top);
  const changes = changedSince(start.sha, patterns, setup, repo.top);
  if (changes.length && bytes(eventsFile(repo))) {
    const ledger = load();
    for (const change of changes) {
      const edit = lastEdit(ledger, shortHash(repo.top), change.file, at, nowIso());
      if (edit) change.edit = edit;
    }
  }
  const present = Object.keys(setup).filter((key) => setup[key]);
  const project = present.filter((key) => !key.startsWith("~/") && !key.includes("*"));
  const tracked = new Set((tryGit(["ls-files", "-z", "--full-name", "--", ...project.map((key) => ":(top,literal)" + key)], repo.top) ?? "").split("\0"));
  const untracked = project.length ? project.filter((key) => !tracked.has(key)) : [];
  const home = present.some((key) => key.startsWith("~/"));
  if (json) {
    return JSON.stringify({ v: 1, from: { label: start.sha, evidence: "git", at }, to: { label: "current", evidence: "current" },
      changes: changes.map(({ file, from, to, commits, latest, committed, edit }) =>
        ({ field: "file:" + file, from, to, commits, ...(latest ? { latest: latest.sha } : {}), committed, ...(edit ? { edit } : {}) })),
      unknown: [...untracked.map((key) => "file:" + key), ...present.filter((key) => key.startsWith("~/")).map((key) => "file:" + key)],
      note: "Read from Git. Files outside Git have no history here." });
  }
  const count = changes.length ? ` · ${changes.length} change${changes.length === 1 ? "" : "s"}` : "";
  const saved = snapshotNames(repo)[0];
  const gap = home || untracked.length;
  const next = saved ? `${command} compare ${saved}${gap ? ", which also covers the files outside Git." : ""}`
    : `${command} snapshot --name good${gap ? ", which also covers the files outside Git." : ", so you can compare with today."}`;
  return [
    `${at.slice(0, 10)} (${start.sha.slice(0, 7)}) → current${count}`,
    ...(start.oldest ? ["Nothing is older than that date, so this starts at the oldest commit here."] : []),
    ...changes.flatMap((change) => describe(change, repo.top)),
    ...(changes.length ? [] : ["No setup file changed in this project's Git history."]),
    ...(untracked.length ? [`Not in Git, so there is no history: ${untracked.map(visible).join(", ")}`] : []),
    ...(home ? ["Git does not cover the setup in your home folder."] : []),
    `Next: ${next}`,
    ...(changes.length ? ["A change is a lead to test, not proof of a cause."] : []),
  ].join("\n");
}
