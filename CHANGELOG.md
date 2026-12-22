# Release notes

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
