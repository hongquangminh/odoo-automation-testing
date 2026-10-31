# Review model comparison implementation plan

> Execution: native in the existing isolated worktree, as authorized by the user's “Làm đi”.

**Goal:** compare two explicitly identified models through the same agent-v4 pipeline, with bounded per-stage work and new fixed historical cases, while keeping shadow.

**Architecture:** manual read-only model catalogue diagnostic; fixed paired-case workflow; same prompts/controller/dependencies and budgets for both models. Independent source/repro labels and complete/incomplete audits remain outside agent snapshots. No production behavior change, merge, or automatic publishing.

**Tech stack:** Node 22, pinned OpenCode 1.19.5, GitHub Actions with SHA-pinned Node 24 actions.

## Constraints and decisions

- Reuse REVIEW_API_KEY in Actions only; never read/print/reuse a pasted key. Query advertised model IDs without calling completions first. A catalogue is not proof of entitlement, quality, backend identity, or price.
- Use the current baseline alias and an advertised model from a different family if available. Same gateway does not establish independent backend. Fail visibly when no usable comparator exists.
- Fix all historical SHAs before calls; remove PR bodies and gold assets from model input. Treat new cases as newly evaluated, not guaranteed unseen by model pretraining.
- One baseline regression plus three new cross-PR cases, one attempt per model/case. No favorable-result reruns. At most two jobs concurrently.
- Initial comparison: 16 turns/stage, 4,000 output tokens/response, 250,000 reported input tokens/stage, 20,000 reported output tokens/stage. Stop on observed usage threshold; one completed/in-flight request can overshoot. These are work/usage guards, not a monetary hard cap. Provider billing remains authoritative and unknown without records.
- Model quality and source-reading strategy are separate experiments: do not change review prompts or source orchestration during A/B.
- Same trusted controller/dependencies; probes no network, no real Odoo/AI. No required merge check or auto-comment.

## Tasks

- [x] Write tests for safe model catalogue parsing (invalid IDs, duplicates, key echo, HTTP/redirect/size failures) and paired-plan input validation (same model, wrong case, budget ceilings).
- [x] Add catalogue diagnostic and paired-plan builder; run red/green tests. Prepare a one-time catalogue GET on branch if connector cannot dispatch manually; remove temporary push trigger before handoff.
- [x] Test/report per-stage observed-usage stop behavior in fake CLI before enabling bounded comparisons; retain partial metrics and failed status rather than a clean report.
- [x] Independently inspect three new PR snapshots and build source/repro gold labels before model calls; document limitations and negative controls.
- [x] Add manual paired comparison workflow with fixed budgets/controller identity, safe matrix values and no publisher; update calibration/audit actions to versions from #79.
- [x] Run unit/CLI fake API smoke/actionlint. Publish a reviewable PR and execute one bounded paired sweep if both models pass capability gates.
- [x] Inspect all reports/partial audits; label candidates and findings, measure recall/precision/coverage/runtime and known billing limitations. Preserve failures and do not combine with old-budget baseline.
- [x] Remove temporary launch triggers, publish results and next decision; keep shadow. Confirm CI; no approve/merge.

Implementation review: fresh reviewer found two P2 gaps (CLI synthesizes zero usage; reasoning output separate). Both reproduced with failing tests, then fixed; all-zero input/cache now stops as usage_missing, output guard counts visible+reasoning, metrics preserve reasoning separately. No other concrete blocker reported. Same-budget comparison awaits actual runs; no quality claim yet.

Offline evaluator added with RED→GREEN tests for incomplete reviews, planned case coverage, duplicate/missing arms, controller/budget/SHA/run/model identity. Reviewer noted whole-case omission and identity/partial-usage assembly risks; explicit experiment manifest and cache/stage totals now address them.

Final sweep: run 41168216887, Sonnet 0/4 complete, GLM 2/4 complete, accepted known bugs 0/5 each. Five input-limit stops, one missing submission. Two GLM candidates unsupported (one interrupted-stage receipt, one independently rejected). Keep shadow and production alias unchanged; no paid retries, actual billing unknown. Report docs/reviews/2026-10-31-review-model-comparison.md.
