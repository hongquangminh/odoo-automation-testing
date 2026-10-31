# Review quality and calibration

**Approved scope:** after PR #78, verify current callers, calibrate #63 and at least three other PRs, measure correctness/coverage/runtime/cost, keep shadow until quality is demonstrated.

**Design:** Require a stage-verified reachability statement (current entrypoint, actual caller/input, cited/read source) for every confirmed finding. An isolated-helper probe or hypothetical future input cannot establish a current product bug. This is a review gate, not a general static proof of reachability; human labels remain authoritative.

**Dataset:** #63 original/fixes; historical original #47 and #49; final #77; #78 known false-positive control. Fixed immutable SHAs, no gold answers in snapshots or agent prompts. Related UI cases overlap and are not statistically independent.

**Cost:** Preserve reported token/cache counters and CLI estimates; billing is unknown without provider records. Do not turn missing billing or CLI zero into a claim of free runs.

## Execution

- [x] Tests first: reject helper-only/hypothetical/unread reachability; accept cited current caller; preserve uncertainty and valid findings.
- [x] Update schema, verifier prompt, validator and rendered evidence; retain probe scripts for audit with credential guard.
- [x] Add fixed calibration cases and token/cache/source-read metrics with tests.
- [x] Publish isolated branch/PR and run bounded shadow calibration on Actions using trusted controller/dependencies, no real Odoo or AI calls from probes.
- [x] Inspect reports, label every finding, cross-check known bugs, record coverage/runtime/cost limitations.
- [x] Remove temporary push triggers, publish results and recommendation; do not enable auto-comment, approve or merge.

**Kết quả:** xem [báo cáo calibration](../../reviews/2026-10-30-review-calibration.md). Guard và vận hành đã kiểm tra; chất lượng chưa đạt, giữ shadow. Billing thực và human adjudication còn thiếu, không tuyên bố đã đạt threshold.
