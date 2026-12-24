# What stays on disk

rigdiff has no telemetry client, model API, account or upload command. It runs locally and calls Git. Local files can still be read by tools with filesystem access, copied by backups or shared in reports. Treat the ledger as private.

## Choose a recording level

| Action | Reads | Writes |
| --- | --- | --- |
| `snapshot` | Setup files of the supported agents | Nothing unless you add `--name`. Then fingerprints, plus copies of instruction files unless you add `--no-text` |
| `since` | Current setup files, their Git history and recorded events | Nothing |
| `compare baseline` | The snapshot, current setup files and, if needed, their Git history and recorded events | Nothing |
| `init` | Local settings, hook paths and Git state | Only with `--write`, see below |
| Installed hooks | Hook payloads, selected setup files on SessionStart, Git metadata on commit | Events and generic recording errors |
| `log`, `show`, `changes`, Git comparisons | Ledger and local Git data as needed | Nothing |
| `sync` | Eligible local transcript files | Selected metadata for new or changed transcripts |

Hooks do not send output to the model. They do run a Node process and perform local I/O. rigdiff does not add the ledger to instruction files, model context or a tracked project folder. Another agent may still inspect files explicitly. Running commands through a model may incur costs for tool calls and returned text. Prefer a single [JSON comparison](AGENTS.md) over dumping logs.

## Inspect and control storage

Run `rigdiff privacy` or `rigdiff status` with the same CLI you installed. The Git common directory is shared by all worktrees. To locate it, run `git rev-parse --git-common-dir`.

| Under `<git common dir>/rigdiff/` | Lifecycle |
| --- | --- |
| `events.jsonl` | One line per receipt. New writes stop before exceeding 32 MiB. No automatic deletion or rotation. |
| `errors.log` | New entries record time and failed hook category, capped at 64 KiB. Older versions could include error details. |
| `snapshots/<name>.json` | Up to 32 named baselines of at most 4 MiB each, separate from the event limit. Shared between worktrees. Holds copies of instruction files, see below. |
| `full`, `paused`, `writer.lock/` | Recording state and short-lived write lock. |

A synthetic test with 20 session starts and 980 single-file Claude edits used 223,340 bytes. This example used short paths, no transcripts and no commits. Real sizes depend on paths, metadata and commit size. Reports refuse oversized event logs. An interrupted final row is isolated on the next append. Malformed rows are skipped. Busy or interrupted writers can lose individual events. If a crash leaves an empty writer.lock directory, stop writers first and remove only that empty directory.

1. `disable` pauses automatic recording and sync across worktrees. Explicit snapshot saves are still available. `enable` resumes unless full.
2. `uninstall` previews changes. `uninstall --write` removes recognized agent handlers in the current worktree and an unchanged managed Git hook shared by all worktrees. Repeat for other worktrees with agent handlers. Inspect refused or hand-edited hooks manually.
3. `purge` previews deletion. `purge --write` removes the shared event and error logs and full marker, leaving recording paused. This is irreversible. It leaves snapshots and hooks alone.
4. To remove saved baselines, delete the intended named JSON files from the snapshots directory. For complete cleanup after uninstalling all hooks, inspect the reported rigdiff directory and remove any remaining rigdiff state. Remove only exclusion entries you recognize as rigdiff additions.

## Data retained

- Event time, agent, event name, session and turn or prompt IDs, supported tool names, source, subagent type, model labels and switches, permission and effort fields, eligible transcript paths and repository-relative edited paths. A truncated hash of the worktree root separates edit evidence.
- Session-start setup fingerprints, the file names and patterns that were checked, and named baselines. Fingerprints use the first 16 hexadecimal characters of SHA-256. Identical values can be recognized and predictable inputs guessed. No file contents are included in fingerprints.
- **Copies of instruction files, only in named snapshots.** `snapshot --name` saves the text of watched prose files (`.md`, `.mdc` and names such as `.cursorrules`) so that `compare` can show changed lines. This includes personal ones in your home folder, such as `~/.claude/CLAUDE.md`. Files over 128 KiB, and anything beyond 2 MiB in total, keep a fingerprint only. Add `--no-text` to save fingerprints only. Hooks never save text. Everything else, such as `.json` and `.toml` settings, is never copied, because they can hold credentials.
- Commit SHA, parents, committer time, branch, paths and recognized AI trailer labels. Git subjects and bodies can be read for display and revert lookup. They are outside the ledger.
- After explicit sync, version, reported and requested models, effort, approval and sandbox labels, transcript modification time and identifiers.

Hook input may contain prompts, source, patches and responses. The process parses these transiently. New receipts omit prompt hashes, prompt bodies, source text and raw responses. Existing receipts may still include prompt hashes. Metadata such as paths, branch names and agent-provided strings can themselves contain personal information or secrets. No blanket redaction is possible. Never publish raw files.

## Files read

The files in [`agents/`](../agents) are the complete list. Each one names the exact files and patterns for one agent, in the project and in its folder in your home directory. Nothing else is opened. The `env` entries, such as CLAUDE_CONFIG_DIR and CODEX_HOME, and HOME decide where those folders are. rigdiff does not dump the environment.

Nested names such as `**/AGENTS.md` come from `git ls-files`, so ignored folders are skipped. Folder patterns stop at 500 files. Links are never followed. A folder that is too large, linked or unreadable is reported as unknown, and so are files above 2,000,000 bytes. Missing files are distinct.

`compare` and `since` print changed lines from instruction files to your terminal. `since` also prints commit authors and subjects. If a coding agent runs the command, that output goes to its model. `--json` never includes file text.

Only explicit sync processes reported absolute JSONL paths under Claude's projects or Codex's sessions and archived_sessions. It checks for links and regular files. It parses complete supported lines in memory, including unrelated fields, and retains selected metadata. Files over 300 MiB, lines over 2 MiB and excessive distinct label sets can be skipped. Formats are internal and may change. Missing metadata stays unknown.

## Installation artifacts

Gemini CLI hooks return an empty JSON object. Fingerprints of Gemini files are included even without installing Gemini hooks. Gemini transcripts are excluded. Only explicit `init --agent gemini --write` installs Gemini hooks in untracked `.gemini/settings.json`.

Installation may rewrite untracked `.claude/settings.local.json` and `.codex/hooks.json`, add local entries to Git's info/exclude and create hooks/post-commit. Agent commands contain absolute local paths. Settings are serialized as JSON using a temporary private file in the common Git directory. A crash can leave a temporary file. No new persistent backup is created. Existing `.rigdiff-backup` files from earlier versions can contain complete settings. Review those separately. Uninstall leaves JSON files, formatting changes, exclusion entries and old backups. Git ignore rules do not prevent force-adding files.
