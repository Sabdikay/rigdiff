# Add an agent in one file

Every file here tells rigdiff which setup files one coding agent reads. That is all it takes to support an agent in `rigdiff snapshot` and `rigdiff compare`.

You need Git and Node.js 22.18+. You don't need an account with the vendor, and there is nothing to install.

## Steps

1. **Check it isn't taken.** Look at the [open agents](https://github.com/Sabdikay/rigdiff/issues?q=is%3Aissue+is%3Aopen+label%3A%22add+an+agent%22) and their linked pull requests.
2. **Find the vendor's documentation** page that says which instruction and settings files the agent reads.
3. **Copy [`gemini-cli.json`](gemini-cli.json)** to `agents/your-agent.json` and change it. The file name becomes the agent's ID.
4. **Run the test.** It finds your file and checks every path in it.

   ```sh
   node --test test/agents.test.ts
   ```

5. **Open a pull request** with that one file. Paste the sentence from the docs that names the files.

## The fields

| Field | What goes in it |
| --- | --- |
| `name` | The agent's name as its vendor writes it |
| `docs` | The https link you used in step 2 |
| `project` | Paths from the repository root |
| `home` | Folders in the user's home. Each has `dir`, `files`, and `env` if an environment variable can move the folder |

`home` is optional. So is `project`, as long as one of them lists a file.

## Paths

| Pattern | Finds |
| --- | --- |
| `YOURAGENT.md` | That file in the root |
| `**/YOURAGENT.md` | That name in the root or any folder, except ignored ones |
| `.youragent/rules/**/*.md` | Every `.md` file anywhere below `.youragent/rules` |
| `.youragent/*.toml` | `.toml` files directly in `.youragent` |
| `.youragent/hooks/{Before,After}{,.sh,.ps1}` | Those exact six names, including extensionless files (up to two final-filename alternative groups, maximum 256 combinations; no wildcards) |

Finite filename alternatives list literal names without case folding or trimming. Use the vendor's documented canonical spelling; noncanonical case or whitespace aliases are not explicitly represented. Existing literal paths and wildcards are unchanged. Missing alternatives are represented by the watch expression, not individual null entries.

## What belongs here

- **Yes:** instructions, rules, skills, subagents, custom commands, and settings that change behavior.
- **No:** sign-in files, tokens, `.env`, logs, history or caches. The test refuses names that look like credentials.

Changed lines are shown for prose only: `.md`, `.mdc` and files such as `.cursorrules`. Everything else is compared by fingerprint, so listing a settings file is safe.

## Recording sessions

Linking an agent's sessions to commits needs hooks and a small adapter in [`src/adapters`](../src/adapters). That is a bigger step. Please [open an issue](https://github.com/Sabdikay/rigdiff/issues/new) first.
