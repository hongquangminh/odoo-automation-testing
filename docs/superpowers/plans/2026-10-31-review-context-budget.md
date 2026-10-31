# Review context and source scheduling

Execution: native in the existing isolated worktree, explicitly authorized by “Làm bước tiếp theo”. Base PR #81 is still open; the new PR is stacked on codex/review-model-comparison until #81 merges. No merge/approve.

## Design and choices

Goal: reduce repeated model input and allocate reads to every advertised changed runtime region before deep probes. Keep the model, CLI, outcome schema, independent verifier and quote/reachability validation.

Chosen approach: opt-in `focused-v1` profile on OpenCode 1.19.5. Metadata-only changed-file overview; deterministic hunk/context read queue; actual MCP-served source receipts; smaller explicit source ranges; bounded probes; automatic compaction in the pinned CLI. Existing `legacy` profile remains the default. Increasing paid budget and replacing the CLI with a custom model loop were rejected: the former does not address repeated context, the latter changes too many trust/protocol assumptions.

Fixed profile settings: model context/input window 32768, output budget remains 4000 in the experiment, compaction auto/prune on, reserved 8192 and recent tokens 6000; read-next response source text <=12000 characters, ranges <=80 lines; explicit reads <=120 lines/12000 chars; explicit patch request <=6000 chars total; 2 probes/stage. These limits are engineering choices, not evidence of model quality or provider billing.

Mandatory breadth: discovery must cover the deterministic first-40-line preamble and advertised hunk regions of readable changed runtime files before probing/submission. Docs, test-only files and generated lockfiles are listed as optional. Deleted files use base; renames preserve old paths; missing patches fall back to full readable source; omitted runtime source blocks completion. This is hunk/source delivery coverage, not semantic proof or full-file review.

Compaction summaries are untrusted. Source citations still match exact immutable HEAD lines, and verifier receipts still come from a fresh session; no guard is weakened. Focused mode is shadow-only and cannot publish even if a later caller asks for comment. Existing production configuration is unchanged.

Experiment: one attempt of legacy vs focused on two regression snapshots (#49 original and #54 paired), same kr/claude-sonnet-4.5 alias, controller, engine, 16 turns/stage, 4000 output/response, 250000 observed input/cache and 20000 output+reasoning/stage. At most two jobs parallel. Cases are already used for tuning; do not claim held-out general accuracy. No paid reruns, no budget escalation after observing results; actual billing unknown. Any compaction calls are paid/usage-accounted if CLI emits them; separately disclose omitted counters.

## Tasks

- [x] TDD: deterministic hunk queue, deleted/renamed/missing patches, long lines, optional files and bounded read delivery; tests fail first.
- [x] Add focused MCP read-next and compact overview; log actual source delivery, overlap and unmet regions. Discovery/probe gate enforces breadth; explicit rereads stay possible after compaction.
- [x] TDD shadow-only publication guard, opt-in agent configuration and source receipt validation; legacy behavior remains covered by existing tests.
- [x] Verify exact pinned CLI compaction with a scripted fake API, including tools/typed submission and truncation; no live services.
- [x] Review implementation independently, fix proven blockers with RED→GREEN tests. Run unit/smoke/actionlint.
- [x] Add bounded context comparison workflow, preserve same-model pairing and all incomplete reports/partial submissions. Publish stacked PR; run one authorized sweep.
- [x] Independently label candidates/findings and compute completion, input/output/cache/reasoning, source coverage/overlap, runtime and billing limits. No favorable selective reruns.
- [x] Remove temporary push triggers/run IDs; publish results and recommendation, CI status, keep shadow and production unchanged.

Preflight: 79 unit tests pass; pinned compaction fake-API smoke passes with compactor tokens counted/enforced and title disabled. Legacy Claude/OpenCode and focused truncation smoke pass. Runtime CSS classification was added after a failing test. Independent implementation review is running before paid sweep.

Independent review found no blocker for #49/#54, noted emptied-but-retained runtime files lost base deletion context. Added RED→GREEN test and base fallback. CSS runtime classification also fixed with a failing test. Independent focused/read-plan tests passed; reviewer full-suite subprocess checks were limited by sandbox EPERM, while root full suite passed with required permissions.

Live verification blocked: all four capability gates returned HTTP503 on attempts1/2; after user resumed ~4h later, same four-job attempt3 returned HTTP404. No review CLI session started. Keep all attempts separately; metrics/recall null and no claimed efficiency improvement. A read-only catalogue refresh was queued to distinguish alias availability from endpoint failure. New offline context evaluator independently reviewed, five tests pass; conservative hard-cancel/missing-metrics limitation documented.

Implementation/handoff complete: 85 unit tests, pinned CLI compaction/output-cap and truncated smoke, legacy CLI smoke, actionlint pass. All temporary push triggers removed. Empirical effect on the real endpoint remains BLOCKED, not verified: attempts1/2 HTTP503 and attempt3 HTTP404 before all review sessions. Dataset summaries retain null CLI usage/recall rather than scores; source profile remains opt-in/shadow and production stays legacy.
