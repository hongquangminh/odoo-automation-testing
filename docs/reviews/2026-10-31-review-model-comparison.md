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

The fixed [paired sweep](https://github.com/minhhq-a1/odoo-automation-testing/actions/runs/41168216887) uses controller `5782c68f85470961e7d9514e2894fcc5bf77a066`. Results and all failures are recorded after inspection. No model switch or auto-comment decision is made from a catalogue entry or a pipeline passing tests. Keep shadow.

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
