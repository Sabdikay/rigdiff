# Working on rigdiff

rigdiff compares a coding agent's setup at two points in time. TypeScript, run directly by Node.js 22.18+. No runtime dependencies, and please don't add any.

## Commands

```sh
node --test test/agents.test.ts   # one test file, no install needed
npm test                          # all tests, no install needed
npm ci --ignore-scripts           # needed once for the full check
npm run check                     # types, tests, build and package. Run before a pull request
```

## The most useful task: add an agent

1. Pick an unassigned issue labeled [`add an agent`](https://github.com/Sabdikay/rigdiff/issues?q=is%3Aissue+is%3Aopen+label%3A%22add+an+agent%22) with no linked pull request.
2. Follow [agents/README.md](agents/README.md). Create one file, `agents/<id>.json`. Take every path from the vendor's current documentation, not from memory.
3. Run `node --test test/agents.test.ts`.
4. Change nothing else. No new test or README edit is needed.

## Where things are

| Path | Purpose |
| --- | --- |
| `agents/*.json` | Which files each agent reads |
| `src/setup.ts` | Finds and fingerprints those files |
| `src/compare.ts`, `src/lines.ts` | Snapshots, comparisons and changed lines |
| `src/adapters/`, `src/ledger.ts` | Recorded sessions and how they link to commits |
| `src/install.ts` | Adds and removes hooks |

## Rules

- For a behavior change, write the failing test first. Tests use invented data in temporary folders.
- Never store or print the contents of a settings file, a prompt or a transcript.
- If something can't be read, report it as unknown. Never report it as absent or unchanged.
- Hooks must stay silent and must never block the agent or a commit.
- Keep a pull request to one issue. Say what you ran, what you couldn't verify, and that an agent helped.
- A person must review the change and approve opening the pull request.
