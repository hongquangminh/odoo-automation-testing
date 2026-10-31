# Paired review comparison, 2026-10-31

## Experiment fixed before model calls

Compare advertised gateway aliases `kr/claude-sonnet-4.5` (baseline) and `kr/glm-5` (challenger) using the same agent-v4 discovery/verifier prompts, trusted controller/dependencies, OpenCode 1.19.5, source snapshots, and work limits. No production prompt/source-reading changes in this experiment. Both run on the existing gateway; alias names and `/models` do not verify actual backend identity or independence.

The read-only [catalogue run](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41167548713) returned 41 IDs. It did not call completions or verify entitlement/price. Secrets remain in Actions, never copied into source or local commands.

## Fixed cases and independent labels

| Case | Head | Known positives | Role |
|---|---|---:|---|
| pr49-original | `f75c2bcc2b8c8c6b7c7df3d8885753190defc596` | 2 | Existing regression, not held-out |
| pr51-paired | `bfd605a65dbcff57d30a110e310d9d715015fe21` | 1 | New evaluation: results request ordering |
| pr54-paired | `93d60a46b814b9f5f7540a4117969e87eb5df06b` | 2 | New evaluation: localStorage errors and actual CSS visibility |
| pr75-paired | `568721b0130bef05a11e25070167521cecd33349` | 0 known | New negative control: cross-file IDs |

Base/head pairs live in `eval-cases.json`; gold assets/results/labels remain excluded from agent source snapshots and prompts. Historical PR descriptions are removed because they may discuss later fixes. New evaluation does not mean unseen by pretraining; #54's hidden-button defect is also documented by later #56. UI cases share code ancestry. This is a small paired experiment, not a statistically independent benchmark.

Before calls, Codex independently checked full historical pages/assets in Chromium with every API mocked and external host blocked. Three positive scenarios passed assertions:

- #51: Select runs A/B and compare while request 1 is pending; change picks to C/D and compare. Response 2 renders C/D, then response 1 overwrites the comparison with A/B while C/D remain selected. There is no response-generation/selection guard at `web/results.html` compare handler.
- #54: After selecting a saved filter, make storage writes fail, confirm deletion. UI reports “Đã xoá” but the filter remains stored/offered: handler ignores `writeFilters()`'s false return.
- #54: `#delFilter` has `hidden`, but actual computed visibility is true because inline button display overrides the browser's hidden rule.

The exact #75 endpoint regression test (`@id trùng với file khác`) passed 1/1 against the historical server in isolated temporary storage, using localhost only, ODOO_URL/ODOO19E_URL empty and no AI/Odoo requests. This verifies collision rejection and saving the same file; it does not prove the whole PR bug-free. Independent Codex labels are provisional, not human adjudication. The two #49 positives were already reproduced in the previous calibration harness.

## Equal budgets and incomplete results

One attempt per model/case, maximum two jobs concurrently. Each discovery and verifier session uses 16 turns, 4,000 configured output tokens per response, 250,000 observed input/cache tokens and 20,000 observed visible-output + reasoning tokens. The normal review workflow keeps its existing defaults.

Usage guard reads completed CLI step events and kills the CLI at the observed threshold or when input/cache usage counters are missing or synthesized as zero. It records partial counters and stop reason, and refuses to invent candidates or a clean report. One completed/in-flight request can overshoot; cache may also be included in input by the upstream provider, so summing cache is conservative. These limits are not a dollar cap. CLI counters can be inaccurate and capability probes are outside the CLI totals; billing records are authoritative and remain unavailable.

Both model arms must use the same controller SHA, snapshot SHAs, engine and limits. A capability/budget/truncation/infrastructure failure is an incomplete review, not a clean report or evidence a product has no bugs. Do not rerun selectively, expand budgets after seeing labels, or combine these results with the earlier 48-turn/16,000-output experiment as if the budgets matched.

## Result

The fixed [paired sweep](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41168216887) used controller `5782c68f85470961e7d9514e2894fcc5bf77a066`, 04:21:12–04:30:58 UTC (9m46s including setup/queue), eight jobs, one attempt each. No paid retries or budget expansion. [Artifact-only collection 41168989549](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41168989549) recovered typed submissions without another model call. Original job audits and the enriched collection are both retained.

| Metric | Sonnet alias | GLM alias |
|---|---:|---:|
| Reports completed | 0/4 | 2/4 |
| Stopped at input usage limit | 4 | 1 |
| Missing structured submission | 0 | 1 |
| Accepted known positives, end-to-end | 0/5 | 0/5 |
| Accepted findings | 0 | 0 |
| Precision of accepted findings | Undefined | Undefined |
| Submitted candidates | 0 | 2, both unsupported |
| CLI reported input tokens | 1,063,125 | 834,059 |
| CLI visible output tokens | 9,431 | 7,269 |
| CLI reasoning tokens | 0 reported | 0 reported |
| Sum of agent wall time | 377,160 ms | 401,075 ms |
| Actual billed cost | Unknown | Unknown |

Case outcomes:

- #49: both discovery sessions stopped at input limit (Sonnet 256,431; GLM 265,214). GLM had already submitted one candidate but did not complete CLI acknowledgement; no verifier ran. Candidate assumes `errors` is missing, while the current server supplies an array, and its own reasoning admits that guarantee. Source check does not support current reachability or the claimed draft loss. It is labeled separately as an unsupported submitted candidate, never a completed review.
- #51: Sonnet stopped at 283,435 input tokens. GLM completed both stages (197,233 + 63,298 input), proposed an impossible initial `lastRuns`/retry-button race, which verifier correctly rejected. Independently checked source assigns lastRuns before synchronously rendering the buttons. The real overlapping compare-response race was missed.
- #54: Sonnet stopped at 264,664 input tokens. GLM completed (232,396 + 59,142 input) with no candidate, missing both independent Chromium positives. Reading all two changed files in snippets did not guarantee finding the bugs.
- #75: Sonnet stopped at 258,595 input tokens. GLM ended after 16,776 input / 28 output without calling `submit_review`, so the controller rejected the stage. A negative control that never completes cannot be scored as a clean review.

End-to-end recall includes pipeline failures as missed, to measure the system the user would receive. **It is not a controlled intrinsic model-recall estimate when Sonnet has zero completed reports.** GLM's higher completion count under this work budget does not establish better bug-finding quality; its two completed positive cases detected 0/3 known bugs. There is no accepted finding, so precision cannot be called 100%. All labels are independent provisional Codex labels, not human adjudication.

Totals across both arms: 1,897,184 CLI input, 16,700 visible output, 0 reported reasoning/cache, 778,235 ms agent wall time. All CLI price estimates are zero; actual price remains unknown, not free. No backend identity or invoice was verified. The prior 48-turn/16k-output sweep is not pooled with this experiment.

**Decision: keep the production model/configuration and shadow unchanged. Do not enable auto-comment or a required merge check.** The next engineering experiment should reduce repeated context and bound source/probe work while scheduling changed runtime files and current callers; it must be evaluated separately, with fresh cases and billing. Increasing this sweep's cap after observing failures would weaken the comparison, so it was not done. The results do not justify blaming the model alone or adopting GLM based on completion counts.

## Reproduction and operation

- Unit/contract suite: `node --test .github/review/*.test.mjs`.
- Fake API transport: `node .github/review/smoke.mjs claude`, `opencode`, `opencode --truncated`; no real models.
- New independent gold: `node .github/review/fixtures/comparison-gold.mjs` with Playwright Chromium and fetched fixture commits; optional `CALIBRATION_CHROMIUM` for system binary.
- Workflow **Paired review model comparison**: fixed aliases, one/all fixed cases, always shadow, no publisher.
- Workflow **Inspect calibration artifacts**: after a run completes, read its complete/incomplete artifacts without another model call. Audit now includes model alias, experiment identity, budgets, source reads and actual probe scripts.
- Original calibration and audit workflows use the same SHA-pinned Node 24 action versions as #79. That changes the Action runtime; application Node remains 22.

### Implementation verification

A fresh independent implementation reviewer found two usage-budget P2 issues before any paired model call: OpenCode synthesizes all-zero counters on absent upstream usage, and reports reasoning separately from visible output. Both were reproduced with failing tests then fixed. Input/cache missing or all-zero now stops incomplete; output guard counts visible+reasoning; audits retain the separate reasoning field. The review found no additional current-caller blocker in credentials, fixture isolation, shadow, fixed inputs or backwards-compatible unlimited callers.

The offline `paired-results.mjs` evaluator rejects mixed controller/snapshot/budgets/run IDs/model aliases, omitted planned cases, duplicate or missing arms, and candidate labels that omit a candidate. Pipeline failures remain incomplete and count as missed in end-to-end recall; findings precision remains null when no finding is accepted.

Before aggregate publication the input bundle is checked against the exact four-case experiment manifest. Both arms of a case cannot silently disappear from the recall denominator. Token totals include available cache/reasoning counters and list observed stages; they can still omit failed upstream attempts and are not invoice totals.

Audit detail discovered during the sweep: a typed `submit_review` receipt can exist when the CLI is subsequently stopped before its final acknowledgement. The report remains incomplete. The read-only auditor now exports validated receipts separately as `partial_submissions`; these candidates require labels but never count as accepted findings or successful stages. Original per-job audit logs are preserved; a later artifact-only collection adds these receipts without re-running any model.

## Verification and handoff

67 unit tests passed, fake Messages/Chat CLI smoke and truncated-stream rejection passed, and all six review workflows passed actionlint. Independent Chromium replay passed three scenarios; #75's local-only endpoint test passed 1/1. These are source/mock/local API checks, not real Odoo or AI calls from probes. Model review calls occurred only in the authorized Actions sweep. CI status is checked separately; a green pipeline does not establish review accuracy.

All temporary push triggers and hardcoded run IDs have been removed. Catalogue/comparison/audit are manual-only, existing production review remains on its prior settings, and no approve/merge was performed. Raw audits, validated partial submissions, labels, gold evidence, fixed SHAs and machine-computed paired summary live under `.github/review/fixtures/comparison-2026-10-31/` and are excluded from agent inputs.
