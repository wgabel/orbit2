# Agent compliance reports

[Global instructions](contributor-instructions.md) · [Task routes](task-routing.json) · [Work slices](work-slices.md)

## Initialization (before substantive work)

For PRs and delegated work, record the actual consulted paths, routes, revision, constraints and any overlap or blockers. Reuse unchanged evidence when appropriate. Keep this in the PR or coordinator handoff; do not recite it in ordinary chat. Report missing information that affects the result.

## Completion (every task)

Tell the owner what was achieved, why it matters, the PR link if applicable, what was verified, and any material limitation or next action. Use plain language and avoid routine compliance footers, repeated path lists or lengthy progress reports. Cite the authoritative source when it supports a claim. Never imply success without evidence.

### Compact response evidence (including no-PR answers)

Only include source details and limitations useful to the owner. Full consultation and verification evidence remains required in PRs; read-only answers do not need a machine-readable report.

<a id="mandatory-visual-progress-summary-for-multi-step-tasks"></a>

### Progress summaries

Use a brief status or progress display when it is useful or requested. Do not automatically reproduce the full roadmap for every response. Distinguish implemented, verified, merged, blocked and planned work accurately.

## Pull request evidence

For every PR, maintain one machine-readable block in the PR description. CI cannot reliably distinguish human-authored from agent-authored changes, so the structural check applies uniformly to both. Keep normal scope and test summaries outside it. Use the exact marker and JSON fence shown in the [PR template](../../.github/pull_request_template.md). Replace placeholders, do not duplicate blocks, do not use comments or trailing commas inside JSON.

The schema is version 1:

- `schemaVersion`: integer 1.
- `routes`: nonempty array of unique route IDs; include the union across the entire PR, including routes added by later slices or delegates.
- `consulted`: unique repository-relative documentation/configuration paths actually read, unioned across the PR. Include global prerequisites and applicable route requirements; do not include section anchors in this array. State any unresolved or retrospective reads in `limitations`.
- `revision`: full Git commit SHA of the policy/tree used for the latest initialization or reconciliation. This is not a claim that all reads happened at that revision or that it is the tested head.
- `constraints`: nonempty array of brief concrete applicable obligations.
- `verification`: object with `status` (one of `passed`, `failed`, `partial`, `not-run`, `documentation-only-waived`), `checks` (array of actual commands or CI evidence URLs; empty when none) and `testedRevision` (full SHA or null). A passed status requires actual checks and tested SHA. Do not use the documentation-only waiver for a PR containing executable changes.
- `limitations`: array of remaining blockers, missing evidence, retrospective reads or unavailable verification; empty only when none.
- `discoverability`: short factual summary of navigation issues or "No issues found."
- `exceptions`: array of objects with `path`, `reason`, and `authorization` (specific owner approval reference). Empty unless explicitly authorized; self-declared exceptions do not bypass automated checks. Never list an unread document as consulted.

An updated PR must describe cumulative scope, not only the last slice. If onboarding a pre-existing PR, consult any missing required documents now, explicitly label retrospective reads, and never imply earlier agents read them before working. The report is a declaration, not independent proof of reading or comprehension. Automated validation checks the declared evidence; merge requirements and existing testing rules still apply. A report with incomplete verification and truthful limitations can pass structural checks, because requiring successful CI in the report before CI runs would create a circular dependency.

## Automated enforcement

The [Agent documentation compliance workflow](../../.github/workflows/agent-compliance.yml) runs on main pushes and on PR opening, synchronization, reopening, description edits and ready-for-review events. It runs Node's built-in test runner and validates the routing configuration against repository files. On PR events it also parses the single JSON report, validates its fields, requires the union of global and selected-route documentation, and adds conservative route requirements from the PR's changed paths. Deleted paths count; renames are treated as delete/add. The documentation-only waiver is rejected for non-documentation paths. An exception declaration never bypasses a missing required consultation.

Local commands: `node --test tests/tooling/AgentCompliance.test.mjs` and `node scripts/check-agent-compliance.mjs`. The latter checks routing and repository-wide documentation coverage outside a GitHub pull-request event; PR-body checks use the event payload and Git history in CI. Run both tooling test files with `node --test tests/tooling/AgentCompliance.test.mjs tests/tooling/DocumentationCoverage.test.mjs`.

Repository owners can require the status check named **Agent documentation compliance** in the main branch's GitHub ruleset or branch protection. Until configured as required, a failed check does not necessarily prevent a merge. Keep existing build/test checks required as appropriate. Protect review of changes to the workflow, checker and route policy themselves; a PR can modify its own checker, and this is not an adversarial attestation system.

This check verifies structural consistency, not actual reading, understanding, semantic completeness, claimed test execution or owner authorization. It cannot infer every task category from paths; reviewers and agents must still apply the semantic routes. Read-only work without a PR still requires relevant evidence. The workflow cannot block or inspect a standalone conversational response.

## Repository-wide documentation coverage

The coverage audit is part of the existing compliance and documentation-link checks. It inventories tracked Markdown using Git (including files outside docs), validates local destinations and supported Markdown/HTML anchors, and builds a directed discovery graph. The forward walk starts at AGENTS.md, follows real links to the documentation map and routing JSON, then adds declared route edges. A separate Markdown-only path check prevents routing entries from hiding disconnected navigation. The reverse walk follows inbound edges from each file back to AGENTS.md, detecting unreachable islands and cycles. `node scripts/check-doc-links.mjs --report` prints each file's priority, classification, shortest navigation/route/reverse chains and the reason for an exception. Deep navigation beyond the configured depth is reported as a warning for review, not a reason to force bulk reads.

Every active Markdown file needs an explicit routing owner and an actual navigation path. Required/recommended/reference are different consultation levels: task-relevant reference files are mandatory when they directly answer the task under the contributor policy. Narrow semantic routes make frequently missed research and feature owners mandatory only for the matching task. The coverage metadata in [task-routing.json](task-routing.json) permits exact, reasoned classifications for archived references, the PR template, alternate entry points and compatibility redirects. Archives/templates must still be reachable; alternate entries and redirects must link directly to a reachable canonical target. No wildcard exemption or stale exception is permitted. Review the exact route and link when adding a document.

The scenario catalogue asserts explicit route unions and expected mandatory documents for representative work (harmonizing oscillators, layered bass, phrasing, genres, instrument models, sequencing, GPU layout and performance). It guards declared routing semantics, **not natural-language understanding or proof that an external agent read the file**. Agents still classify tasks semantically and must consult all applicable owners. The checker covers ordinary Markdown inline/reference links, explicit HTML links/anchors, headings and same-repository main links; external sites, historical commit links and nonstandard/generated anchor syntax need manual review where relevant. No network requests or npm dependencies are needed. The executable check is not covered by the documentation-only test waiver.

## Compact examples

These are illustrative task summaries, not claims of completed reads. Every real declaration includes the actual global prerequisites and required route documents.

| Task | Example routes | Example constraints / handoff |
|---|---|---|
| Node fold and click behavior | implementation, roadmap, editor-ui, node-layout, interaction-change, usage, documentation if editing docs | Preserve ports, avoid gesture collisions, one slice; report actual UI tests and CI. |
| Documentation reorganization | documentation, roadmap when tracked | Preserve canonical owners and links; owner-waived documentation-only verification; next slice. |
| Pitched musical piece | music, pitched-composition, music-theory, synth-voice, instrument-selection, composition-development and mix-analysis as applicable | Verify current node behavior and distinguish listening from measurements; report unavailable audition honestly. |
| Delegated DSP fix | implementation, dsp, performance if latency/glitches are involved | Delegate reads relevant rules independently; coordinator records actual consulted paths and regression evidence. |
