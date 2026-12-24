# Record sessions and link them to commits

Snapshots work without any setup. Add recording if you also want to know which model, effort and instructions were in use when a commit was made, and whether it was later reverted.

![A timeline from the demo. Reasoning effort changed from high to medium, AGENTS.md changed, and a later commit was reverted.](timeline.svg)

Preview the changes first. Without a selector, `init` targets Claude Code and Codex. Select `claude`, `codex` or `gemini` individually. For compatibility, `--agent all` still targets Claude Code and Codex. Experimental Gemini CLI hooks require a separate `--agent gemini`. Installing hooks changes local settings and Git exclusions. Take a private backup of any settings you need to restore byte for byte.

```sh
npm install -g rigdiff
rigdiff init --agent claude
rigdiff init --agent claude --write
rigdiff status
```

Start a new Claude Code session. For Codex, review the commands in `/hooks` and trust them only after checking the paths. Check `status` again after activity. Install agent hooks separately in each worktree. The Git hook and storage are shared. Read each step for refusals.

**Using Husky or your own Git hook?** rigdiff will not edit a shared hook. Put `rigdiff` on your PATH and add this line to your post-commit hook, for example `.husky/post-commit`:

```sh
rigdiff hook git >/dev/null 2>&1 || true
```

| Command | What you get |
| --- | --- |
| `rigdiff changes` | Changes by agent and worktree, with counts before and after |
| `rigdiff show HEAD` · `rigdiff log -n 5` | Evidence linking work to sessions |
| `rigdiff sync` | Explicitly read eligible local transcripts for additional metadata |
| `rigdiff privacy` · `rigdiff status` | Local storage, recording state and hook diagnostics |
| `rigdiff disable` · `rigdiff enable` | Pause or resume automatic recording across worktrees |
| `rigdiff uninstall` | Preview hook removal. Add `--write` to apply. |
| `rigdiff purge` | Preview event and error deletion. Add `--write` to delete and stay paused. Named snapshots remain. |

**Storage and cost.** Hooks append metadata under the Git common directory. New event writes stop at 32 MiB. No transcript sync runs automatically. Hooks return no context to the model. Running a command through a coding agent may use tokens for the request and its output. [What is stored and how to remove it](PRIVACY.md).

## Gemini CLI · experimental

Preview with `rigdiff init --agent gemini`. In a trusted test project, add `--write` after reviewing the commands. Start a new session, edit a disposable file and check `rigdiff status` and `rigdiff changes --agent gemini-cli`.

The adapter uses [Gemini CLI project hooks](https://geminicli.com/docs/hooks/reference/) for session starts, turn counts and reported writes through `write_file` and `replace`. Tests use simulated hook messages. Live compatibility still needs verification. Model, effort, version and transcript data remain unknown. Share the CLI version and which events appeared, without raw payloads.

## See when an agent changed its own rules

With hooks installed, rigdiff knows which files an agent wrote. If one of them is a setup file, such as `AGENTS.md`, a rule or a skill, `compare` and `changes` say so:

```text
AGENTS.md  changed · edited by Claude Code 2026-12-18 15:32 +01:00
```

This means the agent reported writing the file in that period. A person may have edited it too. It covers project files changed with the agent's own editing tools. Edits through shell commands and to files in your home folder are not reported, so a missing note does not mean that a person made the change.

## Compare two commits

```sh
rigdiff compare git:HEAD~1 git:HEAD --plan
```

![An example plan. Compare high effort and the earlier instructions in two separate trials, changing one thing at a time.](investigation.svg)

Both commits need a recorded session. The plan suggests checks. You run them yourself. rigdiff never restores files or starts a model.

## What the evidence means

A commit links to a session that edited one of its files in the previous 30 minutes. If there is none, rigdiff looks back up to 8 hours, so time spent reviewing does not lose the link. This suggests a connection. Humans can edit the same file. Counts omit ambiguous and time-only links. They also omit sessions whose model, effort or setup varied. Switching only the permission mode does not exclude a session. Revert references come from Git messages in recent reachable history. They cannot establish why work changed.

[Anthropic's April postmortem](https://www.anthropic.com/research/april-23-postmortem) describes how effort, caching and system instructions affected coding behavior. rigdiff may see reported effort or version changes. Hidden prompts, routing and cache behavior remain invisible.

**Known gaps.** A squash merge or rebase creates new commits that rigdiff cannot link to the original session. Edits made through shell commands count as nearby activity only. If you need line-by-line authorship that survives rebases, use a dedicated attribution tool next to rigdiff.
