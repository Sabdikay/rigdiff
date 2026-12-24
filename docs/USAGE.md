# Responsible use and legal notices

rigdiff helps investigate a change in a coding agent's observable setup. Start with a manual snapshot. Add recording only if you need session history.

This guide gives practical recommendations. The [Apache License 2.0](../LICENSE) governs the software. This guide adds no license conditions and provides no legal advice or certification.

## Decide what to record

| Goal | Start here | What to consider |
| --- | --- | --- |
| Inspect supported files once | `rigdiff snapshot` | Prints fingerprints without saving a named baseline or any text. Terminal history and tool output may persist elsewhere. |
| Compare an instruction change | `rigdiff snapshot --name before`, then `rigdiff compare before current --plan` | The snapshot keeps a local copy of instruction files, including personal ones in your home folder. Add `--no-text` to keep fingerprints only. It cannot restore a file. |
| Investigate past work | Preview `rigdiff init` in a trusted repository, inspect the proposed commands and back up settings before writing | Hooks run local programs. Post-commit recording can include human commits. Worktrees share Git storage. |
| Fill in missing metadata | Review [transcript handling](PRIVACY.md) before `rigdiff sync` | The process may read sensitive transcript contents even though only selected metadata is retained. |

**Private by design** describes the local CLI. rigdiff has no telemetry client or model API calls. Anyone with sufficient filesystem access may read the data. A remote development machine, backup service, terminal recorder, CI job or coding agent can copy or transmit it independently. A model reading command output can use tokens.

Use `rigdiff status` to locate the ledger. `disable` pauses recording across worktrees. Review `uninstall` and `purge` separately before applying either with `--write`. Purging leaves named snapshots, installed hooks and external copies in place. See [retention, limits and cleanup](PRIVACY.md).

## Shared repositories and workplace use

Use only repositories, configuration files and transcripts you are authorized to inspect. Before enabling shared recording, identify who can access the data, explain the purpose to affected people, agree on retention and deletion, and decide how to handle access requests and incidents. Prefer a disposable test project when evaluating the tool.

For workplace deployments, ask the relevant privacy, security and employee representatives to review the intended use. Consider applicable data protection and employment rules, including the [EU GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) and, in Germany, [BDSG §26](https://www.gesetze-im-internet.de/bdsg_2018/__26.html) and [BetrVG §87](https://www.gesetze-im-internet.de/betrvg/__87.html). Applicability depends on the deployment. Local storage alone does not establish compliance.

Avoid using session matches to evaluate individuals. File overlap can include other edits. A revert message cannot establish who made a mistake or why. Reported values can differ from effective settings. Hidden vendor changes may never appear.

## Public reports and integrations

Use synthetic examples on GitHub. Remove private paths, branch names, identifiers, secrets and client details. Never upload raw ledgers, transcripts or settings. If a credential was exposed, revoke or rotate it promptly and follow your incident process. Report software vulnerabilities through [SECURITY.md](../SECURITY.md).

Treat repository data and CLI output as untrusted input. Review generated commands and proposed disclosures before acting. Check each provider's terms and your organization's policies before connecting another service. Product names identify integrations and imply no endorsement.

## Distribution and contributions

Review sections 4–9 of the [license](../LICENSE) before redistribution. Include the license, identify modifications, preserve applicable notices and check whether any bundled components carry separate terms. The license contains warranty and liability provisions subject to applicable law. This project makes no guarantee of complete recording, correct attribution, recovery or legal compliance.

Contribute only material you have the right to submit. Check third-party code, media and AI-assisted contributions for permissions and attribution. Follow [CONTRIBUTING.md](../CONTRIBUTING.md) and the [code of conduct](../CODE_OF_CONDUCT.md).
