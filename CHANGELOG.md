# Release notes

## 0.2.4

- New: GitHub Copilot. rigdiff now watches its instructions, prompts, agents, skills, hooks and settings. Copilot also reads `CLAUDE.md` and `GEMINI.md`, so those files count for it too. Thanks to @k1lst1x.
- New: Cursor, which is now called Grok Build. rigdiff watches its rules, skills, agents, commands, hooks and settings. Thanks to @k1lst1x.
- New: Aider. Aider reads `CONVENTIONS.md` only when you tell it to, and `~/.aider.conf.yml` is not watched yet. Thanks to @Uk4g.
- New: `rigdiff agents` lists every supported agent and how many of its files exist in the project and in your home folder. Thanks to @k1lst1x.
- `rigdiff status` explains what to do when recording is paused or full, instead of asking for activity it can't record. Thanks to @k1lst1x.
- Signed commits are recorded when Git's `log.showSignature` is on. Thanks to @nightlab-agent.
- The first screen no longer counts files it can't read, and no longer lists an agent because of another agent's home file.
- More tests, for Codex file moves, split commits, detached HEADs and the 30-minute edit window. Thanks to @k1lst1x and @manojLuffy. The test suite no longer touches an outside repository when Git variables are set.

## 0.2.3

- New: `rigdiff since "last week"` shows what changed in the project's agent setup, with the lines, the commit and the author. It reads Git, so it works the first time you run it, with nothing saved. A date, commit, tag or branch works too, such as `rigdiff since main`.
- `rigdiff` on its own suggests it when nothing is saved yet, and `compare` points to it when it can't find a snapshot.

## 0.2.2

- Running `rigdiff` or `npx rigdiff` without a command now shows which agent setups it found and the next step. The full list of commands moved to `rigdiff help`.

## 0.2.1

- `init` refuses to install hooks when rigdiff runs through `npx`, because that folder is temporary. Install rigdiff first with `npm install -g rigdiff`.
- The README and guides use the npm package.

## 0.2.0

- `compare` shows the lines that changed in instruction files. `compare good` compares with the current setup.
- Named snapshots keep a local copy of instruction files for this. Add `--no-text` to keep fingerprints only. Settings are never copied or shown.
- With recording on, `compare` and `changes` say when an agent edited its own instructions, rules or skills.
- Changed lines are colored in a terminal. Set `NO_COLOR` to turn that off.
- Skills, subagents, rules, commands, output styles and nested instruction files are watched, in the project and in your home folder.
- Each supported agent is one JSON file in `agents/`. Adding one needs no code.
- A commit made up to 8 hours after the edit keeps its link to the session.
- Switching permission mode during a session no longer drops its commits from the counts.
- If a repository has its own post-commit hook, `init` says which line to add.

Snapshots and events from 0.1.0 still work. Files that 0.1.0 did not watch are reported as unknown, not as added.

## 0.1.0 · candidate

Compare named setup fingerprints or recorded Git work with `rigdiff compare FROM TO --plan`. Add `--json` for tools. A change suggests a test and cannot establish cause.

- Preview setup files without hooks, then choose optional Claude Code, Codex or experimental Gemini CLI recording.
- Ignore read-only Claude tool paths. Exclude conflicting worktree matches and ambiguous abbreviated revert IDs from strong evidence.
- Isolate interrupted ledger rows, skip malformed receipts and count persisted sync results.
- Install a tested local npm archive without runtime dependencies. Registry publishing remains disabled.

### Before upgrading

Review [storage and privacy](docs/PRIVACY.md). Uninstall hooks with the previous CLI before changing installation paths. Keep a private backup of local settings. A new snapshot includes project Gemini fingerprints. Older snapshots may lack them. Both `init` and `init --agent all` retain the two original targets. Use `init --agent gemini` separately.

### Limitations

Git message references do not validate patch reversal. Mixed editing and rewritten history still limit attribution. Vendor-side runtime behavior is unobserved. Gemini coverage uses synthetic fixtures. Live compatibility and Windows installation are unverified.
