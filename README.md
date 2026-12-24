<div align="center">

<img src="docs/icon.svg" width="84" alt="">

# rigdiff

### Did your agent get worse, or did your setup change?

**`git diff` for your coding agent's setup.**

[Try it](#try-it) · [Add your agent](#is-your-agent-missing-add-one-file) · [For coding agents](#for-coding-agents) · [Privacy](docs/PRIVACY.md)

</div>

Last week it ran the tests. Today it doesn't.

Maybe the model changed. Maybe a teammate edited one line in `AGENTS.md`. **Maybe the agent rewrote its own rules.**

rigdiff is a change recorder for coding agents. Save your setup on a good day, then see exactly what moved. With recording on, it also tells you when the agent did it.

![Demo. On a good day, rigdiff snapshot saves the setup. A week later the agent stops running the tests. rigdiff compare good shows that Claude Code edited AGENTS.md, changing "Run all tests before committing." to "Run tests when relevant.", and that a deploy skill was added.](docs/demo.gif)

*Real output from a simulated session.*

Runs on your machine. No account, no telemetry, no model calls, no dependencies.

## Try it

In any Git project, with nothing to install or save first:

```sh
npx rigdiff since "last week"
```

```diff
  AGENTS.md  changed in 3f2a91c by Sam, 2026-12-20: docs: tidy up
-   Run all tests before committing.
+   Run tests when relevant.
```

That reads your Git history. To cover your home folder and files outside Git too, save a good day:

```sh
npx rigdiff snapshot --name good   # on a day the agent behaves
npx rigdiff compare good           # on a day it doesn't
```

To keep it, run `npm install -g rigdiff`. Then the command is just `rigdiff`. You need Git and Node.js 22.18 or newer, on macOS or Linux.

## When you'd reach for it

| | |
| --- | --- |
| **"It got dumber overnight"** | Rule your own setup in or out before you blame the model. |
| **The agent rewrote its own rules** | With [recording](docs/RECORDING.md) on, see which agent edited `AGENTS.md`, a skill or a rule, and when. |
| **A teammate edited the rules** | See which line changed, even in a nested `AGENTS.md`. |
| **A new skill is steering it** | See what was added to the project or to your home folder. |
| **You're reviewing a branch** | `rigdiff since main` shows what it does to the agents' instructions. |
| **You're about to upgrade** | Save a baseline, upgrade, then test one change at a time. |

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

Optional hooks connect Claude Code and Codex sessions to the commits they made, including the ones you later reverted. They also note when an agent edits its own instructions.

```sh
npm install -g rigdiff
rigdiff init --agent claude          # preview
rigdiff init --agent claude --write  # install
rigdiff changes
```

Watch it look into why an app shows old data, in 56 seconds:

https://github.com/user-attachments/assets/21460f89-ca59-4220-9ebb-e84919ddcc8c

*Simulated Claude Code sessions, real Git commits.* [Set up recording](docs/RECORDING.md)

## For coding agents

One call answers "what changed in my setup?" without loading transcripts:

```sh
npx -y rigdiff since "last week" --json   # from Git, nothing saved needed
npx -y rigdiff compare good --json   # fingerprints and field names, no file text
npx -y rigdiff compare good          # the same, with changed lines
```

[JSON format and integration guide](docs/AGENTS.md)

## What it can't tell you

rigdiff sees your side only. It can't see a change the vendor made on their servers. A change that came just before a bad result is a lead to test, not proof. Snapshots show what changed and don't restore files. [How it works](docs/DESIGN.md)

## Made better by

<a href="https://github.com/olaf6630" title="olaf6630"><img src="https://github.com/olaf6630.png?size=96" width="48" height="48" alt="olaf6630"></a>
<a href="https://github.com/TariQMah" title="TariQMah"><img src="https://github.com/TariQMah.png?size=96" width="48" height="48" alt="TariQMah"></a>
<a href="https://github.com/Asra-jml" title="Asra-jml"><img src="https://github.com/Asra-jml.png?size=96" width="48" height="48" alt="Asra-jml"></a>
<a href="https://github.com/AndresBarriosProgramacion26" title="AndresBarriosProgramacion26"><img src="https://github.com/AndresBarriosProgramacion26.png?size=96" width="48" height="48" alt="AndresBarriosProgramacion26"></a>
<a href="https://github.com/nightlab-agent" title="nightlab-agent"><img src="https://github.com/nightlab-agent.png?size=96" width="48" height="48" alt="nightlab-agent"></a>
<a href="https://github.com/himanshujain112" title="himanshujain112"><img src="https://github.com/himanshujain112.png?size=96" width="48" height="48" alt="himanshujain112"></a>
<a href="https://github.com/mo143on286" title="mo143on286"><img src="https://github.com/mo143on286.png?size=96" width="48" height="48" alt="mo143on286"></a>

Your first pull request can be one small file. Everyone whose work is merged is added here.

## Help out

The quickest contribution is [adding an agent](agents/README.md). After that, pick a [good first issue](https://github.com/Sabdikay/rigdiff/contribute) or tell us about [a day your agent changed](https://github.com/Sabdikay/rigdiff/issues/new?template=agent-got-worse.yml).

If rigdiff saved you an afternoon, a star helps the next person find it.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Responsible use](docs/USAGE.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Apache-2.0](LICENSE)

<sub>rigdiff is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI, Google or any other vendor named here.</sub>
