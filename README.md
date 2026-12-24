<div align="center">

<img src="docs/icon.svg" width="84" alt="">

# rigdiff

### Did your agent get worse, or did your setup change?

**`git diff` for your coding agent's setup.**

[Try it](#try-it) · [Add your agent](#is-your-agent-missing-add-one-file) · [For coding agents](#for-coding-agents) · [Privacy](docs/PRIVACY.md)

</div>

Last week it ran the tests. Today it doesn't. Maybe the model changed. Maybe someone edited one line in `AGENTS.md`, or a new skill is steering it.

rigdiff is a change recorder for coding agents. Save your setup on a good day, then see exactly what moved.

![Terminal output of rigdiff compare good. AGENTS.md changed from "Run all tests before committing." to "Run tests when relevant." and a deploy skill was added.](docs/compare.svg)

Runs on your machine. No account, no telemetry, no model calls, no dependencies.

## Try it

You need Git and Node.js 22.18 or newer, on macOS or Linux.

```sh
git clone https://github.com/Sabdikay/rigdiff ~/.rigdiff
alias rigdiff="node ~/.rigdiff/src/cli.ts"
```

Then, in any Git project:

```sh
rigdiff snapshot --name good   # on a day the agent behaves
rigdiff compare good           # on a day it doesn't
```

Add the alias to your shell profile to keep it. To see it work in a few seconds without touching your projects, run `npm run demo` in `~/.rigdiff`.

## When you'd reach for it

| | |
| --- | --- |
| **"It got dumber overnight"** | Rule your own setup in or out before you blame the model. |
| **A teammate edited the rules** | See which line changed, even in a nested `AGENTS.md`. |
| **You're about to upgrade** | Save a baseline, upgrade, then test one change at a time. |
| **A new skill is steering it** | See what was added to the project or to your home folder. |

## What it watches

| Agent | Files |
| --- | --- |
| **Claude Code** | `CLAUDE.md`, `AGENTS.md`, rules, skills, subagents, commands, output styles, `.mcp.json`, settings |
| **Codex CLI** | `AGENTS.md`, `AGENTS.override.md`, skills, hooks, `config.toml` |
| **Gemini CLI** | `GEMINI.md`, settings |

That covers the project, nested folders and your home folder. Changed lines are shown for instruction files only. Settings can hold secrets, so rigdiff tells you that they changed and never shows or copies what is in them.

## Is your agent missing? Add one file

Each agent is one short JSON file that lists what the agent reads. No code, no account with the vendor, and the tests pick it up on their own.

```json
{
  "name": "Your agent",
  "docs": "https://example.com/docs/rules",
  "project": ["YOURAGENT.md", ".youragent/rules/**/*.md"],
  "home": [{ "dir": ".youragent", "files": ["rules/**/*.md"] }]
}
```

Save it as [`agents/your-agent.json`](agents), run `npm test` and open a pull request. [Step-by-step guide](agents/README.md) · [Agents still missing](https://github.com/Sabdikay/rigdiff/issues?q=is%3Aissue+is%3Aopen+label%3A%22add+an+agent%22)

Pull requests written with a coding agent are welcome. [AGENTS.md](AGENTS.md) tells it what to do.

## Which setup produced this commit?

Optional hooks connect Claude Code and Codex sessions to the commits they made, including the ones you later reverted.

```sh
rigdiff init --agent claude          # preview
rigdiff init --agent claude --write  # install
rigdiff changes
```

Watch it find out why an app shows old data, in 56 seconds:

https://github.com/user-attachments/assets/21460f89-ca59-4220-9ebb-e84919ddcc8c

*Simulated Claude Code sessions, real Git commits.* [Set up recording](docs/RECORDING.md)

## For coding agents

One call answers "what changed in my setup?" without loading transcripts:

```sh
rigdiff compare good --json   # fingerprints and field names, no file text
rigdiff compare good          # the same, with changed lines
```

[JSON format and integration guide](docs/AGENTS.md)

## What it can't tell you

rigdiff sees your side only. It can't see a change the vendor made on their servers. A change that came just before a bad result is a lead to test, not proof. Snapshots show what changed and don't restore files. [How it works](docs/DESIGN.md)

## Help out

The quickest contribution is [adding an agent](agents/README.md). After that, pick a [good first issue](https://github.com/Sabdikay/rigdiff/contribute) or tell us about [a day your agent changed](https://github.com/Sabdikay/rigdiff/issues/new?template=agent-got-worse.yml).

If rigdiff saved you an afternoon, a star helps the next person find it.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Responsible use](docs/USAGE.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Apache-2.0](LICENSE)
