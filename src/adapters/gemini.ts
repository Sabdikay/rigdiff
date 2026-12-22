import type { AdapterContext } from "./claude.ts";
import type { EventRecord } from "../types.ts";
import { record, relativeToRepo } from "../util.ts";

/** Project hooks only. Never copy a prompt, model request, response or transcript path. */
export function fromGemini(payload: Record<string, unknown>, context: AdapterContext): EventRecord | null {
  const { session_id: session, hook_event_name: event } = payload;
  if (typeof session !== "string" || !/^[a-zA-Z0-9._:-]{1,120}$/.test(session)) return null;
  if (event !== "SessionStart" && event !== "BeforeAgent" && event !== "AfterTool") return null;
  const entry: EventRecord = { v: 1, kind: "event", agent: "gemini-cli", session, event, at: context.now };
  if (event === "AfterTool") {
    const tool = payload.tool_name;
    if (tool !== "write_file" && tool !== "replace") return null;
    const response = record(payload.tool_response);
    const file = record(payload.tool_input)?.file_path;
    if (!response || response.error != null || response.success === false ||
        !["llmContent", "returnDisplay"].some(k => response[k] != null)) return null;
    if (typeof file !== "string" || !file.trim() || file.length > 1000 || /[\x00-\x1f]/.test(file)) return null;
    const relative = relativeToRepo(file, context.cwd, context.top);
    if (!relative) return null;
    entry.files = [relative];
    entry.tool = tool;
  }
  return entry;
}
