import { execFileSync } from "node:child_process";
import { shortHash, tryGit, unique } from "./util.ts";

export interface Line {
  op: "-" | "+";
  text: string;
}

const MAX_CELLS = 4_000_000;
const MAX_LINES = 12;
const MAX_WIDTH = 160;

function split(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Drop the unchanged start and end, which is most of a typical edit. */
function trim(before: string, after: string): [string[], string[]] {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [a.slice(start, a.length - end), b.slice(start, b.length - end)];
}

/** Longest common subsequence. Setup files are short, so the simple table is fast enough. */
function compare(a: string[], b: string[]): Line[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const lines: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) {
      lines.push({ op: "-", text: a[i++]! });
    } else lines.push({ op: "+", text: b[j++]! });
  }
  return lines;
}

export function changedLines(before: string, after: string): Line[] {
  return compare(...trim(before, after));
}

/** Changed lines for a terminal: short, bounded and without control characters. */
export function renderLines(before: string, after: string): string[] {
  const [a, b] = trim(before, after);
  if (a.length * b.length > MAX_CELLS) return [`${a.length} lines replaced by ${b.length} lines`];
  const lines = compare(a, b);
  if (!lines.length) return ["only line endings or the final newline changed"];
  const shown = lines.slice(0, MAX_LINES).map(({ op, text }) => {
    const visible = text.replace(/[\x00-\x1f\x7f-\x9f]/g, "?");
    return `${op} ${visible.length > MAX_WIDTH ? visible.slice(0, MAX_WIDTH - 1) + "…" : visible}`;
  });
  if (lines.length > MAX_LINES) shown.push(`… ${lines.length - MAX_LINES} more changed lines`);
  return shown;
}

/** Find an earlier version of a project file by fingerprint in its Git history. */
export function textFromGit(top: string, file: string, hash: string): string | undefined {
  const log = tryGit(["log", "--all", "-n", "200", "--format=", "--raw", "--no-abbrev", "--no-renames", "--", `:(top,literal)${file}`], top);
  const blobs = unique((log ?? "").split("\n").flatMap((line) => line.split(/\s+/).slice(2, 4)))
    .filter((id) => /^[0-9a-f]{40,64}$/.test(id) && !/^0+$/.test(id));
  if (!blobs.length) return;
  try {
    const output = execFileSync("git", ["cat-file", "--batch"], {
      cwd: top, input: blobs.join("\n") + "\n", env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
      stdio: ["pipe", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024,
    });
    // Each entry is "<id> blob <size>\n<bytes>\n".
    for (let at = 0; at < output.length;) {
      const newline = output.indexOf(10, at);
      const [, type, size] = output.toString("utf8", at, newline).split(" ");
      at = newline + 1;
      if (type !== "blob") continue;
      const bytes = output.subarray(at, at + Number(size));
      if (shortHash(bytes) === hash) return bytes.toString("utf8");
      at += bytes.length + 1;
    }
  } catch {
    // History that cannot be read leaves the fingerprints as the only evidence.
  }
}
