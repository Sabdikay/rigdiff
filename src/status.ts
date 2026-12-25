import { time } from "./format.ts";
import type { LedgerRecord } from "./types.ts";

const CHECKS: Record<string, string> = {
  "claude-code": "installed but nothing recorded yet. Hooks load when a new Claude Code session starts in this repository.",
  "gemini-cli": "installed but nothing recorded yet. Review project hooks in a trusted Gemini CLI workspace.",
  codex: "installed but nothing recorded yet. Codex runs new hooks only after you review and trust them with /hooks.",
  "git post-commit": "installed but no commit recorded yet. Make a commit to test it.",
};

/** While recording is stopped no activity can be recorded, so say how to continue instead of asking for some. */
const STOPPED: Record<string, string> = {
  paused: "check   recording is paused, so hooks record nothing. Resume with rigdiff enable.",
  full: "check   recording is full, so hooks record nothing. Review storage with rigdiff privacy, then preview a cleanup with rigdiff purge.",
};

/** Latest recorded time for one hook, or undefined if it has recorded nothing. */
function lastSeen(name: string, records: LedgerRecord[]): string | undefined {
  let best: string | undefined;
  let latest = -Infinity;
  for (const entry of records) {
    const matches = name === "git post-commit" ? entry.kind === "commit" : entry.kind === "event" && entry.agent === name;
    const parsed = Date.parse(entry.at);
    if (matches && parsed > latest) {
      latest = parsed;
      best = entry.at;
    }
  }
  return best;
}

/** The `seen` line, then what to check: why recording is stopped, or each installed hook that has recorded nothing. */
export function seenLines(installed: Record<string, boolean>, records: LedgerRecord[], state = "enabled"): string[] {
  const names = Object.keys(installed).filter((name) => installed[name]);
  const stopped = STOPPED[state];
  if (!names.length) return stopped ? [stopped] : [];
  const seen = names.map((name) => ({ name, at: lastSeen(name, records) }));
  return [
    `seen    ${seen.map(({ name, at }) => `${name} ${at ? time(at) : "nothing yet"}`).join(" · ")}`,
    ...(stopped ? [stopped] : seen.filter(({ at }) => !at).map(({ name }) => `check   ${name}: ${CHECKS[name]}`)),
  ];
}
