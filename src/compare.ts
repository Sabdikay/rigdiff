import { closeSync, fstatSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { editedBy } from "./format.ts";
import { fileValue, lastEdit, mixedFields, rigOf, sessionForLink, UNKNOWN, type Change, type Ledger } from "./ledger.ts";
import { renderLines, textFromGit } from "./lines.ts";
import { investigationPlan } from "./plan.ts";
import { byKey, instructionText, isInstruction, openRegular, scan, setupKeys, type Setup } from "./setup.ts";
import { bytes, eventsFile, locked, type Repo } from "./store.ts";
import type { SetupHashes } from "./types.ts";
import { nowIso, record, shortHash, tryGit, unique } from "./util.ts";

const NAME = /^[a-z][a-z0-9_-]{0,47}$/;
const LIMIT = 32;
const MAX_SNAPSHOT = 4 * 1024 * 1024;
const MAX_TEXT = 128 * 1024;
const MAX_TEXTS = 2 * 1024 * 1024;
const SESSION_KEYS = ["agent", "model", "version", "effort", "permission", "approval", "sandbox"];

interface Snapshot extends Setup {
  v: 1;
  at: string;
  /** Copies of instruction files by fingerprint. Settings are never copied. */
  texts?: Record<string, string>;
}

interface Source {
  label: string;
  evidence: "snapshot" | "current" | "file-overlap";
  at: string;
  fields: Record<string, string>;
  file: (key: string) => string;
  keys: string[];
  text: (key: string, hash: string) => string | undefined;
}

function snapshotFile(repo: Repo, name: string, create: boolean): string {
  if (!NAME.test(name) || name === "current") {
    throw new Error("Use 1–48 lowercase letters, digits, _ or - starting with a letter. 'current' is reserved.");
  }
  const folder = path.join(repo.dir, "snapshots");
  const stat = lstatSync(folder, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error("Unsafe snapshot directory.");
  if (!stat && create) mkdirSync(folder, { mode: 0o700 });
  if (create && readdirSync(folder).length >= LIMIT) throw new Error("Snapshot limit reached (32).");
  return path.join(folder, name + ".json");
}

function readSnapshot(file: string): Omit<Snapshot, "v"> | undefined {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_SNAPSHOT) throw new Error("Unsafe snapshot file.");
  const fd = openRegular(file);
  if (fd === undefined) throw new Error("Unsafe snapshot file.");
  let data;
  try {
    if (fstatSync(fd).size > MAX_SNAPSHOT) throw new Error();
    data = record(JSON.parse(readFileSync(fd, "utf8")));
  } catch {
    throw new Error("Cannot read snapshot.");
  } finally {
    closeSync(fd);
  }
  const setup = record(data?.setup);
  if (data?.v !== 1 || !setup) throw new Error("Unsupported snapshot.");
  const hashes: SetupHashes = {};
  for (const [key, value] of Object.entries(setup)) {
    if (/[\x00-\x1f\x7f-\x9f]/.test(key)) throw new Error("Invalid snapshot file name.");
    if (value !== null && (typeof value !== "string" || !/^(?:unknown|[a-f0-9]{16})$/.test(value))) {
      throw new Error("Invalid snapshot fingerprint.");
    }
    hashes[key] = value;
  }
  const watched = Array.isArray(data.watched) ? data.watched.filter((item) => typeof item === "string") : [];
  const texts: Record<string, string> = {};
  for (const [hash, text] of Object.entries(record(data.texts) ?? {})) {
    if (typeof text === "string" && shortHash(text) === hash) texts[hash] = text;
  }
  return { at: typeof data.at === "string" ? data.at : "", setup: hashes, watched, texts };
}

function instructionTexts(top: string, setup: SetupHashes): Record<string, string> {
  const texts: Record<string, string> = {};
  let total = 0;
  for (const [key, hash] of Object.entries(setup)) {
    const text = hash && !texts[hash] ? instructionText(top, key, hash) : undefined;
    // A file that is not valid UTF-8 would not survive JSON, so its fingerprint would no longer match.
    if (!hash || text === undefined || shortHash(text) !== hash) continue;
    const size = Buffer.byteLength(text);
    if (size > MAX_TEXT || total + size > MAX_TEXTS) continue;
    total += size;
    texts[hash] = text;
  }
  return texts;
}

function snapshot(args: string[], repo: Repo, json: boolean): string {
  const rest = args.filter((arg) => arg !== "--no-text");
  const name = rest[1];
  if ((rest.length || args.length) && (rest.length !== 2 || rest[0] !== "--name" || !name || args.length - rest.length > 1)) {
    throw new Error("Usage: rigdiff snapshot [--name known-good [--no-text]] [--json]");
  }
  const data: Snapshot = { v: 1, at: nowIso(), ...scan(repo.top) };
  const texts = name && rest.length === args.length ? instructionTexts(repo.top, data.setup) : {};
  const copies = Object.keys(texts).length;
  if (name) {
    locked(repo, () => {
      const file = snapshotFile(repo, name, true);
      if (lstatSync(file, { throwIfNoEntry: false })) throw new Error("Snapshot already exists. Choose another name.");
      writeFileSync(file, JSON.stringify(copies ? { ...data, texts } : data) + "\n", { mode: 0o600, flag: "wx" });
    });
  }
  const next = name ? `rigdiff compare ${name}` : "rigdiff snapshot --name known-good";
  if (json) return JSON.stringify({ ...data, name: name ?? null, next });
  const present = Object.entries(data.setup).filter(([, hash]) => hash);
  return [
    name ? `Saved setup snapshot · ${name}` : "Current setup · preview only",
    ...present.map(([key, hash]) => `  ${key}  ${hash}`),
    ...(present.length ? [] : ["  No setup files found for the agents rigdiff knows."]),
    copies
      ? `Kept a local copy of ${copies} instruction file${copies === 1 ? "" : "s"} under .git, to show changed lines later.`
      : "Fingerprints only, no file text.",
    copies ? "Settings are fingerprints only. Model and effort are not part of a snapshot." : "Model and effort are not part of a snapshot.",
    `Next: ${next}`,
  ].join("\n");
}

function fromSetup({ setup, watched }: Setup, text: Source["text"]): Pick<Source, "file" | "keys" | "text"> {
  return { file: (key) => fileValue(setup, watched, key), keys: Object.keys(setup), text };
}

function source(ref: string, repo: Repo, load: () => Ledger): Source {
  if (ref === "current") {
    const text: Source["text"] = (key, hash) => instructionText(repo.top, key, hash);
    return { label: ref, evidence: "current", at: nowIso(), fields: {}, ...fromSetup(scan(repo.top), text) };
  }
  const saved = NAME.test(ref) ? readSnapshot(snapshotFile(repo, ref, false)) : undefined;
  if (saved) return { label: ref, evidence: "snapshot", at: saved.at, fields: {}, ...fromSetup(saved, (_key, hash) => saved.texts?.[hash]) };
  const revision = ref.replace(/^git:/, "");
  const sha = tryGit(["rev-parse", "--verify", "--end-of-options", revision + "^{commit}"], repo.top);
  if (!sha) throw new Error(`No snapshot or commit called "${ref.replace(/[\x00-\x1f\x7f-\x9f]/g, "?")}". See what changed already with rigdiff since "last week".`);
  const ledger = load();
  const links = ledger.links.filter((link) => link.sha === sha);
  const link = links[0];
  if (!link || links.length !== 1 || link.strength !== "strong") {
    throw new Error(`${sha.slice(0, 10)} requires a single file-supported session. Inspect with rigdiff show ${sha.slice(0, 10)}. For file changes alone, use rigdiff since ${revision}.`);
  }
  const session = sessionForLink(ledger, link);
  if (!session) throw new Error("Linked session unavailable.");
  const fields: Record<string, string> = { agent: session.agent, ...rigOf(session) };
  for (const field of mixedFields(session)) if (field !== "setup") fields[field] = UNKNOWN;
  const { setup = {}, watched = [] } = session;
  // The setup changed while this session ran, so no single version belongs to the commit.
  const files = session.setupChanged
    ? { file: () => UNKNOWN, keys: unique([...setupKeys(), ...Object.keys(setup)]), text: () => undefined }
    : fromSetup({ setup, watched }, () => undefined);
  return { label: sha, evidence: "file-overlap", at: ledger.commits.find((commit) => commit.sha === sha)?.at ?? "", fields, ...files };
}

/** Any snapshot may hold the text. Identical text has the same fingerprint wherever it came from. */
function savedText(repo: Repo, hash: string): string | undefined {
  const folder = path.join(repo.dir, "snapshots");
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".json")).sort()) {
    try {
      const text = readSnapshot(path.join(folder, file))?.texts?.[hash];
      if (text !== undefined) return text;
    } catch {
      // One damaged snapshot must not hide the others.
    }
  }
}

/** Watched but unreadable, as opposed to never watched. */
const unavailable = (side: Source, key: string): boolean => side.keys.includes(key) && side.file(key) === UNKNOWN;

/** Named and current comparisons never read transcripts. They read recorded events only to name an editor. */
export function runComparison(command: "snapshot" | "compare", args: string[], repo: Repo, load: () => Ledger): string {
  const json = args.includes("--json");
  const inputs = args.filter((arg) => arg !== "--json");
  if (command === "snapshot") return snapshot(inputs, repo, json);
  const explain = inputs.includes("--plan");
  const refs = inputs.filter(arg => arg !== "--plan");
  if (inputs.length - refs.length > 1) throw new Error("Specify --plan only once.");
  if (refs.length === 1) refs.push("current");
  if (refs.length !== 2 || !refs[0] || !refs[1]) throw new Error("Usage: rigdiff compare <from> [<to>] [--plan] [--json]");
  let ledger: Ledger | undefined;
  const once = () => (ledger ??= load());
  const before = source(refs[0], repo, once);
  const after = source(refs[1], repo, once);
  const from = { label: before.label, evidence: before.evidence };
  const to = { label: after.label, evidence: after.evidence };
  const changes: Change[] = [];
  const unknown: string[] = [];
  for (const field of SESSION_KEYS) {
    const a = before.fields[field] ?? UNKNOWN;
    const b = after.fields[field] ?? UNKNOWN;
    if (a === UNKNOWN || b === UNKNOWN) unknown.push(field);
    else if (a !== b) changes.push({ field, from: a, to: b });
  }
  for (const key of unique([...after.keys, ...before.keys]).sort(byKey)) {
    const a = before.file(key);
    const b = after.file(key);
    if (a === b && a !== UNKNOWN) continue;
    if (a !== UNKNOWN && b !== UNKNOWN) changes.push({ field: "file:" + key, from: a, to: b });
    // One side never watched this name and the other has no such file: nothing worth reporting.
    else if (unavailable(before, key) || unavailable(after, key) || (a !== "absent" && b !== "absent")) unknown.push("file:" + key);
  }
  // Skip the recorded history unless it exists and could say something about a changed project file.
  const projectFiles = changes.filter(({ field }) => field.startsWith("file:") && !field.startsWith("file:~/"));
  if (projectFiles.length && bytes(eventsFile(repo))) {
    const [start, end] = Date.parse(before.at) <= Date.parse(after.at) ? [before.at, after.at] : [after.at, before.at];
    for (const change of projectFiles) {
      const edit = lastEdit(once(), shortHash(repo.top), change.field.slice(5), start, end);
      if (edit) change.edit = edit;
    }
  }
  const next: string[] = [];
  if (changes.some((c) => c.field.startsWith("file:"))) next.push("Next: undo one change, then repeat the same small task.");
  if (changes.some((c) => !c.field.startsWith("file:"))) next.push("Next: check the reported settings in the agent, then change one at a time.");
  if (!changes.length) next.push("Next: check the model, effort and the agent's release notes.");
  const note = "Local observations only. Session overlap cannot prove authorship or causation.";
  const plan = explain ? investigationPlan(changes, unknown) : undefined;
  if (json) return JSON.stringify({ v: 1, from, to, changes, unknown, next, note, plan });
  const title = (s: Pick<Source, "label" | "evidence">) => s.evidence === "file-overlap" ? s.label.slice(0, 10) + " (file overlap)" : s.label;
  const key = (s: string) => s.replace(/^file:/, "");
  const visible = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, "?");
  const describe = (c: Change): string[] => {
    const name = visible(key(c.field));
    if (!c.field.startsWith("file:")) return [`  ${name}  ${visible(c.from)} → ${visible(c.to)}`];
    const by = editedBy(c.edit);
    if (c.from === "absent") return [`  ${name}  added${by}`];
    if (c.to === "absent") return [`  ${name}  removed${by}`];
    if (!isInstruction(name)) return [`  ${name}  changed (settings can hold secrets, so contents are not shown)${by}`];
    const text = (side: Source, hash: string) => side.text(name, hash) ?? instructionText(repo.top, name, hash) ??
      savedText(repo, hash) ?? (name.startsWith("~/") ? undefined : textFromGit(repo.top, name, hash));
    const a = text(before, c.from);
    const b = text(after, c.to);
    if (a === undefined || b === undefined) return [`  ${name}  changed (${a === undefined ? "earlier" : "later"} text was not saved)${by}`];
    return [`  ${name}  changed${by}`, ...renderLines(a, b).map((line) => "    " + line)];
  };
  // Snapshots never contain a model or effort, so listing them as unknown every time says nothing.
  const sessions = from.evidence === "file-overlap" || to.evidence === "file-overlap";
  const missing = sessions ? unknown : unknown.filter((field) => field.startsWith("file:"));
  return [
    `${title(from)} → ${title(to)}${changes.length ? ` · ${changes.length} change${changes.length === 1 ? "" : "s"}` : ""}`,
    ...changes.flatMap(describe),
    ...(!changes.length ? ["No observed differences."] : []),
    ...(missing.length ? [(sessions ? "Unknown or mixed: " : "Unknown: ") + missing.map(key).join(", ")] : []),
    ...(plan ? [
      "Investigation plan",
      ...plan.steps.map(({ field, kind, check }, i) => `${i + 1}. ${key(field)} (${kind})  ${check}`),
      ...plan.guidance,
    ] : next),
    sessions ? note : "A change is a lead to test, not proof of a cause.",
  ].join("\n");
}
