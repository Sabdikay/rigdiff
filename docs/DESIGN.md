# How rigdiff connects a setup to work

Two paths answer different questions. A snapshot works before the first session. A commit comparison needs a recorded history.

```mermaid
flowchart TD
    A["Selected setup files"] --> B["Fingerprints"]
    B --> C["Named snapshot"]
    B --> D["Session start"]
    E["Agent hook events"] --> D
    D --> F["Local event ledger"]
    G["Git post-commit"] --> F
    H["Explicit transcript sync"] --> F
    F --> I["Match prior edits in this worktree"]
    I --> J["Compare observed fields"]
    C --> J
    I --> K["Timeline by agent and worktree"]
    L["Recent Git revert references"] --> K
```

## Recording

[CLI](../src/cli.ts) dispatches events to [adapters](../src/adapters) and uses [setup](../src/setup.ts) for fingerprints of the files listed in [agents/](../agents). Each scan also stores what it watched, so a file that disappeared differs from one that an older version never looked for. Claude hooks target Write, Edit, MultiEdit and NotebookEdit. Codex paths come from apply_patch headers. Shell writes, unsupported events and managed configuration are invisible. A reported path is evidence of tool activity.

[Store](../src/store.ts) serializes appends with a short-lived lock and limits event and error bytes. Recording failures should leave the agent usable. An interrupted or malformed JSON line may be skipped. Reports rebuild sessions in memory. [Sync](../src/resolve.ts) is explicit and can change session summaries when additional observations become available. Read the [privacy guide](PRIVACY.md) before enabling it.

## Matching policy

[Ledger](../src/ledger.ts) groups events by agent, worktree fingerprint and session ID. It processes receipts in append order. For each commit, it considers prior matching edits in the same worktree within 30 minutes of the committer timestamp. If no session has one, it accepts edits up to 8 hours old, because people review before they commit. A recent match always wins over an older one. A matching path consumes pending evidence. Merges cannot get file-supported links. Clock skew, second-resolution Git timestamps and delayed events can miss real edits. Moving a worktree changes its fingerprint.

| Evidence | Display | Default outcome counts |
| --- | --- | --- |
| One matching session | strong, with overlapping paths | Included unless the session has mixed observations. A switch of permission mode alone does not exclude it, unless permission mode is the change being counted |
| Several file matches across sessions | ambiguous | Excluded |
| Nearby activity only | weak | Excluded |
| No matching activity | no link | Excluded |

Legacy events without a worktree ID cannot establish a file-supported link. Mixed fields are unavailable for comparisons. Session summaries may include events after a commit. A prior file match cannot exclude a later human rewrite. The algorithm does not trace lines, model authorship or reconstruct effective runtime settings.

## Outcomes and comparison

[Changes](../src/format.ts) summarizes adjacent stretches by agent and worktree. Unknown and mixed fields do not trigger a difference. A Git message line referencing a reverted SHA in the latest 5,000 commits reachable from the current revision is evidence of a reference only. The shared ledger may include other branches. An abbreviation matching several known IDs in the ledger, visible log or requested commit is ignored. Unseen history can still hide collisions. Repeated receipts of one SHA across worktrees make its links ambiguous. Repeated receipts in the same tree are ignored. No semantic patch checks, rebase mapping, squash lineage, cherry-pick reconciliation or net revert-of-revert accounting are performed.

[Comparison](../src/compare.ts) accepts named snapshots, current fingerprints or Git revisions with one supported link. It reports observable differences, missing evidence and suggested checks. For instruction files it also shows [changed lines](../src/lines.ts), taken from a named snapshot, the current file or Git history, and only when the text matches the recorded fingerprint. Settings are compared by fingerprint alone. If recorded events show an agent writing a changed project file between the two moments, the comparison names the most recent one. It does not execute suggestions or restore files. See the [integration guide](AGENTS.md).
