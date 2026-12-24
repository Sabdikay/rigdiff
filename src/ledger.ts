import { covers } from "./setup.ts";
import type { AgentName, CommitRecord, LedgerRecord, ResolvedRecord, SetupHashes } from "./types.ts";
import { last, unique } from "./util.ts";

export const UNKNOWN = "unknown";
const WINDOW_MS = 30 * 60_000;
/** Reviewing before a commit takes time. Used only when no session edited the file more recently. */
const REVIEW_WINDOW_MS = 8 * 60 * 60_000;

export interface Session {
  agent: AgentName;
  id: string;
  worktree?: string;
  start: string;
  end: string;
  events: number;
  prompts: number;
  models: string[];
  versions: string[];
  efforts: string[];
  permissions: string[];
  approvals: string[];
  sandboxes: string[];
  setup?: SetupHashes;
  watched?: string[];
  setupChanged?: boolean;
  files: Set<string>;
}

export interface Link {
  sha: string;
  session: string;
  agent: AgentName;
  worktree?: string;
  strength: "strong" | "weak" | "ambiguous";
  /** Only paths with prior edit evidence, never the full session's file set. */
  files: string[];
  /** Minutes between the last matching edit and the commit, when that is over 30 minutes. */
  gapMinutes?: number;
}

/** An agent reported writing this file. People and shell commands leave no such record. */
export interface Edit {
  agent: AgentName;
  at: string;
}

export interface Ledger {
  sessions: Session[];
  commits: CommitRecord[];
  links: Link[];
  /** Every reported write, by worktree and file. */
  edits?: Map<string, Edit[]>;
}

const editKey = (worktree: string | undefined, file: string): string => JSON.stringify([worktree, file]);

/** The latest reported write to a file after one moment and up to another. */
export function lastEdit(ledger: Ledger, worktree: string | undefined, file: string, after: string, until: string): Edit | undefined {
  const [start, end] = [Date.parse(after), Date.parse(until)];
  let latest: Edit | undefined;
  for (const edit of ledger.edits?.get(editKey(worktree, file)) ?? []) {
    const at = Date.parse(edit.at);
    if (at > start && at <= end && (!latest || at >= Date.parse(latest.at))) latest = edit;
  }
  return latest;
}

export function sessionKey(agent: AgentName, worktree: string | undefined, id: string): string {
  return JSON.stringify([agent, worktree, id]);
}

export function matchesSession(link: Link, session: Session): boolean {
  return link.session === session.id && link.worktree === session.worktree && link.agent === session.agent;
}

export function sessionForLink(ledger: Ledger, link: Link): Session | undefined {
  return ledger.sessions.find((session) => matchesSession(link, session));
}

/** Distinct values ordered by last occurrence, so A → B → A ends in A. */
function latest(values: string[]): string[] {
  return unique([...values].reverse()).reverse();
}

/** A session summary is not a per-commit rig when values varied within it. */
export function mixedFields(session: Session): string[] {
  const values = {
    version: session.versions,
    model: session.models,
    effort: session.efforts,
    permission: session.permissions,
    approval: session.approvals,
    sandbox: session.sandboxes,
  };
  const mixed = Object.entries(values).filter(([, observations]) => new Set(observations).size > 1).map(([field]) => field);
  if (session.setupChanged) mixed.push("setup");
  return mixed;
}

interface Activity {
  session: Session;
  lastEvent: number;
  pending: Map<string, number>;
}

/**
 * Consume evidence once per path. Use append order as well as timestamps:
 * a late event cannot retroactively claim a previously recorded commit.
 */
function linkCommit(activity: Iterable<Activity>, commit: CommitRecord): Link[] {
  const at = Date.parse(commit.at);
  const recent = (when: number) => when <= at && at - when <= WINDOW_MS;
  const nearby: Link[] = [];
  const recentEdits: Link[] = [];
  const reviewedEdits: Link[] = [];
  for (const { session, lastEvent, pending } of activity) {
    if (session.worktree !== commit.worktree) continue;
    const files: string[] = [];
    const reviewed: string[] = [];
    let lastEdit = -Infinity;
    for (const file of pending.size ? commit.files : []) {
      const edited = pending.get(file);
      if (edited === undefined) continue;
      pending.delete(file);
      if (!commit.worktree || commit.parents.length >= 2) continue;
      if (recent(edited)) files.push(file);
      else if (edited <= at && at - edited <= REVIEW_WINDOW_MS) {
        reviewed.push(file);
        lastEdit = Math.max(lastEdit, edited);
      }
    }
    const base = { sha: commit.sha, session: session.id, agent: session.agent, worktree: session.worktree };
    if (files.length) recentEdits.push({ ...base, strength: "strong", files });
    else {
      if (reviewed.length) {
        reviewedEdits.push({ ...base, strength: "strong", files: reviewed, gapMinutes: Math.round((at - lastEdit) / 60_000) });
      }
      if (recent(lastEvent)) nearby.push({ ...base, strength: "weak", files });
    }
  }
  const supported = recentEdits.length ? recentEdits : reviewedEdits;
  if (supported.length > 1) for (const link of supported) link.strength = "ambiguous";
  return supported.length ? supported : nearby;
}

/** Rebuild sessions and links in receipt order, then sort reports by time. */
export function buildLedger(records: LedgerRecord[]): Ledger {
  const activity = new Map<string, Activity>();
  const resolved = new Map<string, ResolvedRecord>();
  const commits = new Map<string, CommitRecord>();
  const links: Link[] = [];
  const edits = new Map<string, Edit[]>();

  const receipts = new Map<string, Set<string | undefined>>();
  for (const entry of records) {
    if (entry.kind === "commit") {
      const trees = receipts.get(entry.sha) ?? new Set<string | undefined>();
      if (trees.has(entry.worktree)) continue;
      trees.add(entry.worktree);
      receipts.set(entry.sha, trees);
      if (!commits.has(entry.sha)) commits.set(entry.sha, entry);
      links.push(...linkCommit(activity.values(), entry));
      continue;
    }
    const key = sessionKey(entry.agent, entry.worktree, entry.session);
    if (entry.kind === "resolved") {
      const previous = resolved.get(key);
      if (!previous || previous.transcriptMtimeMs <= entry.transcriptMtimeMs) resolved.set(key, entry);
      continue;
    }
    const at = Date.parse(entry.at);
    let state = activity.get(key);
    if (!state) {
      state = {
        session: {
          agent: entry.agent, id: entry.session, worktree: entry.worktree, start: entry.at, end: entry.at,
          events: 0, prompts: 0, models: [], versions: [], efforts: [], permissions: [],
          approvals: [], sandboxes: [], files: new Set(),
        },
        lastEvent: at,
        pending: new Map(),
      };
      activity.set(key, state);
    }
    const session = state.session;
    state.lastEvent = Math.max(at, state.lastEvent);
    session.events += 1;
    if (entry.at < session.start) session.start = entry.at;
    if (entry.at > session.end) session.end = entry.at;
    if (entry.event === "UserPromptSubmit" || (entry.agent === "gemini-cli" && entry.event === "BeforeAgent")) session.prompts += 1;
    if (entry.fromModel) session.models.push(entry.fromModel);
    if (entry.model) session.models.push(entry.model);
    if (entry.effort) session.efforts.push(entry.effort);
    if (entry.permission) session.permissions.push(entry.permission);
    if (entry.setup && entry.event === "SessionStart") {
      if (session.setup && JSON.stringify(session.setup) !== JSON.stringify(entry.setup)) session.setupChanged = true;
      session.setup = entry.setup;
      session.watched = entry.watched;
    }
    for (const file of entry.files ?? []) {
      session.files.add(file);
      state.pending.set(file, at);
      const key = editKey(entry.worktree, file);
      const known = edits.get(key);
      const edit = { agent: entry.agent, at: entry.at };
      if (known) known.push(edit);
      else edits.set(key, [edit]);
    }
  }

  const sessions: Session[] = [];
  for (const [key, { session }] of activity) {
    const transcript = resolved.get(key);
    // Transcript models are frequency-ranked. Show the most recent hook model as fallback.
    session.models = unique([...(transcript?.models ?? []), ...session.models.reverse()]);
    session.versions = transcript?.versions ?? [];
    session.efforts = latest([...session.efforts, ...(transcript?.efforts ?? [])]);
    session.permissions = latest(session.permissions);
    session.approvals = transcript?.approvals ?? [];
    session.sandboxes = transcript?.sandboxes ?? [];
    sessions.push(session);
  }
  sessions.sort((a, b) => a.start.localeCompare(b.start));
  for (const link of links) {
    if ((receipts.get(link.sha)?.size ?? 0) > 1) link.strength = "ambiguous";
  }
  const sortedCommits = [...commits.values()].sort((a, b) => a.at.localeCompare(b.at));
  return { sessions, commits: sortedCommits, links, edits };
}

/** Reverted commit SHA (or prefix) mapped to the SHA of the commit that reverted it. */
export function parseReverts(log: string, candidates: string[] = []): Map<string, string> {
  const known = new Set(candidates);
  const reverts = new Map<string, string>();
  for (const entry of log.split("\u001e")) {
    const [sha, body] = entry.split("\u001f");
    if (!sha?.trim()) continue;
    known.add(sha.trim());
    if (!body) continue;
    for (const match of body.matchAll(/^This reverts commit ([0-9a-f]{7,64})(?:\.|,)?[ \t]*$/gm)) {
      if (match[1] && !reverts.has(match[1])) reverts.set(match[1], sha.trim());
    }
  }
  const ids = [...known].sort();
  for (const prefix of reverts.keys()) {
    if (known.has(prefix)) continue;
    // Matching IDs are adjacent. Locate the first without scanning a large ledger per revert.
    let low = 0, high = ids.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (ids[mid]! < prefix) low = mid + 1;
      else high = mid;
    }
    if (ids[low]?.startsWith(prefix) && ids[low + 1]?.startsWith(prefix)) reverts.delete(prefix);
  }
  return reverts;
}

export function revertedBy(sha: string, reverts: Map<string, string>): string | undefined {
  if (reverts.has(sha)) return reverts.get(sha);
  for (const [reverted, by] of reverts) if (sha.startsWith(reverted)) return by;
  return undefined;
}

/** One setup file as seen by a session or snapshot: a fingerprint, "absent" or "unknown". */
export function fileValue(setup: SetupHashes | undefined, watched: string[] | undefined, key: string): string {
  if (setup && Object.hasOwn(setup, key)) return setup[key] ?? "absent";
  return watched && covers(watched, key) ? "absent" : UNKNOWN;
}

/** The fields that make up a rig. Setup files appear as `file:<path>`. */
export function rigOf(session: Session): Record<string, string> {
  const rig: Record<string, string> = {
    version: last(session.versions) ?? UNKNOWN,
    model: session.models[0] ?? UNKNOWN,
    effort: last(session.efforts) ?? UNKNOWN,
    permission: last(session.permissions) ?? UNKNOWN,
    approval: last(session.approvals) ?? UNKNOWN,
    sandbox: last(session.sandboxes) ?? UNKNOWN,
  };
  for (const [file, hash] of Object.entries(session.setup ?? {})) rig[`file:${file}`] = hash ?? "absent";
  return rig;
}

export interface Change {
  field: string;
  from: string;
  to: string;
  /** Set when an agent reported writing this file in between. It may not be the only writer. */
  edit?: Edit;
}

export interface Stretch {
  sessions: number;
  commits: number;
  reverted: number;
}

export interface ChangePoint {
  worktree?: string;
  agent: AgentName;
  at: string;
  session: string;
  changes: Change[];
  before: Stretch;
  after: Stretch;
  open: boolean;
}

/**
 * A session that varied cannot count for either side of a change. Permission mode is the exception:
 * people switch it all the time, and it says what the agent may do unasked rather than how it works.
 */
export function countsToward(session: Session, changes: Change[] = []): boolean {
  return mixedFields(session).every((field) => field === "permission" && !changes.some((change) => change.field === field));
}

function stretch(slice: Session[], changes: Change[], supported: Map<string, string[]>, reverts: Map<string, string>): Stretch {
  const shas = new Set<string>();
  for (const session of slice) {
    if (!countsToward(session, changes)) continue;
    const id = sessionKey(session.agent, session.worktree, session.id);
    for (const sha of supported.get(id) ?? []) shas.add(sha);
  }
  let reverted = 0;
  for (const sha of shas) if (revertedBy(sha, reverts)) reverted += 1;
  return { sessions: slice.length, commits: shas.size, reverted };
}

/**
 * Points where a known rig field differs from its last known value, per
 * agent, with counts for the stretch before and after. Unknown values never
 * create a change point.
 */
export function changePoints(ledger: Ledger, reverts: Map<string, string>): ChangePoint[] {
  const points: ChangePoint[] = [];
  // Index once. Scanning every link for every change becomes quadratic on long histories.
  const supported = new Map<string, string[]>();
  for (const link of ledger.links) {
    if (link.strength !== "strong") continue;
    const id = sessionKey(link.agent, link.worktree, link.session);
    const matches = supported.get(id) ?? [];
    matches.push(link.sha);
    supported.set(id, matches);
  }
  const groups = new Map<string, Session[]>();
  for (const session of ledger.sessions) {
    const key = JSON.stringify([session.agent, session.worktree]);
    const group = groups.get(key) ?? [];
    group.push(session);
    groups.set(key, group);
  }
  for (const sessions of groups.values()) {
    const known = new Map<string, string>();
    // What the last session with a usable setup watched, to tell a new file from newly watched ones.
    let watched: string[] | undefined;
    const marks: { index: number; changes: Change[] }[] = [];
    sessions.forEach((session, index) => {
      const changes: Change[] = [];
      const mixed = mixedFields(session);
      const rig = rigOf(session);
      for (const field of known.keys()) {
        if (field.startsWith("file:")) rig[field] ??= fileValue(session.setup, session.watched, field.slice(5));
      }
      for (const [field, value] of Object.entries(rig)) {
        if (value === UNKNOWN || mixed.includes(field) || (field.startsWith("file:") && session.setupChanged)) continue;
        const previous = known.get(field) ??
          (field.startsWith("file:") && watched && covers(watched, field.slice(5)) ? "absent" : undefined);
        if (previous !== undefined && previous !== value) {
          const before = sessions[index - 1];
          const edit = field.startsWith("file:") && before
            ? lastEdit(ledger, session.worktree, field.slice(5), before.start, session.start) : undefined;
          changes.push({ field, from: previous, to: value, ...(edit ? { edit } : {}) });
        }
        known.set(field, value);
      }
      if (session.setup && !session.setupChanged) watched = session.watched;
      if (changes.length) marks.push({ index, changes });
    });
    marks.forEach((mark, position) => {
      const previousIndex = marks[position - 1]?.index ?? 0;
      const nextIndex = marks[position + 1]?.index ?? sessions.length;
      const session = sessions[mark.index];
      if (!session) return;
      points.push({
        agent: session.agent,
        worktree: session.worktree,
        at: session.start,
        session: session.id,
        changes: mark.changes,
        before: stretch(sessions.slice(previousIndex, mark.index), mark.changes, supported, reverts),
        after: stretch(sessions.slice(mark.index, nextIndex), mark.changes, supported, reverts),
        open: position === marks.length - 1,
      });
    });
  }
  return points.sort((a, b) => a.at.localeCompare(b.at));
}
