# Verified PR Review Implementation Plan

> For agentic workers: execute inline with superpowers:executing-plans. The user approved the proposed implementation on 2026-10-29; do not ask again.

**Goal:** Replace context-v2 with an advisory agent review that reads source on demand, verifies candidates independently, and publishes only validated findings for the current SHA.

**Architecture:** Trusted controller prepares immutable source snapshots. Claude Code Action is selected after an Anthropic tool/stream handshake; OpenCode is the Chat Completions fallback. Both use the same constrained MCP source/probe tools and independent discovery/verification sessions. A separate publisher has GitHub write access; agent/test processes do not.

**Tech Stack:** Node 22 stdlib, GitHub Actions, Claude Code Action, OpenCode, stdio MCP, Docker for credential-free network-isolated probes.

**Spec:** Approved proposal in this conversation; research in docs/PR-AUTO-REVIEW.md.

## Global Constraints

- Existing REVIEW_API_KEY, REVIEW_BASE_URL and REVIEW_MODEL remain supported; never persist/print key values.
- No real AI/Odoo/notification calls in unit or probe tests. Live provider handshake runs only with the repository secret in Actions.
- Same-repository open non-draft PRs by writers only; no approve/merge or production-code mutations.
- Untrusted source is data outside the agent working directory. No built-in shell/file tools; constrained MCP only.
- Probe containers have no network, no credentials, bounded resources, read-only snapshots and base dependencies.
- Default rollout is shadow mode; publishing requires explicit comment mode. Preserve SHA leases and marker deduplication.

## Review Focus

- Provider HTTP errors, malformed/truncated streams and broken tool round trips must not produce a successful review.
- Path traversal/symlinks, prompt injection and arbitrary probe code cannot reach host credentials.
- Missing verifier decisions and unknown candidate IDs block publication. Fabricated quotes/probe IDs must never appear as confirmed findings; quarantine the affected candidate without losing other valid evidence.
- PR head movement, closed/draft/fork state and duplicate comments prevent publishing.
- Passing mocks validate orchestration, not actual model precision; historical evaluation and live-provider limits must be explicit.

### Task 1: Review contracts and provider capability detection
Files: .github/review/contracts.mjs, provider.mjs, review.test.mjs.
Interfaces: selectProvider(config, fetchFn); validateReview(metadata, discovery, verification, source, ledger); formatComment().
- [x] Write behavior tests for protocol/tool/stream detection, validation failures, and evidence filtering; run RED.
- [x] Implement bounded safe requests and structured review contracts; run GREEN.

### Task 2: Source snapshots and constrained verification tools
Files: .github/review/source.mjs, mcp.mjs, review.test.mjs.
Interfaces: SourceTools(root).call(name,args), append-only probe records, source manifest.
- [x] Test traversal/symlink denial, numbered source ranges, search, and sandbox command limits; run RED.
- [x] Implement MCP list/read/search/diff/probe tools; use Docker with no network and no secrets for executable probes; run GREEN.

### Task 3: Agent/controller/publisher integration
Files: .github/review/control.mjs, prompts.mjs, .github/workflows/pr-review.yml.
Interfaces: prepare -> metadata/snapshots; discover -> candidates.json; verify -> verification.json; finalize -> review.json; publish -> issue comment.
- [x] Test dry-run/stale/duplicate publication and independent-session fixtures; run RED.
- [x] Wire trusted snapshot preparation, live capability gate, official Action and OpenCode fallback, shadow rollout, and separate publisher; run GREEN.

### Task 4: Evaluation, CI, documentation and PR
Files: .github/review/eval.mjs, eval-cases.json, docs/PR-AUTO-REVIEW.md, .github/workflows/deploy.yml.
- [x] Add held-answer evaluation fixtures for known true bugs, false alarms and fix verification; ensure answers never enter agent prompts.
- [x] Run review suite, YAML/action validation, typecheck and existing test:web; report all failures and live-provider limitations.
- [x] Review the whole diff, address findings, commit/push a feature branch and open a PR. No merge.

## Execution ledger

- Base: a7e9ec1019b60a73507cf5db3cb127dce3ff9130.
- Ruling: use a workflow-time capability handshake because the provider credential exists only in GitHub Secrets; do not copy the old chat credential into local files.
- Ruling: use dedicated MCP tools rather than granting arbitrary shell tools to the agent. Runtime probes remain in disposable containers without secrets.
- Ruling: implement both engines behind one contract, because protocol support is unknown until the live handshake. Authentication/rate-limit/transient failures are not evidence that a protocol is unsupported.
- Task 1/2/3: complete locally. Review contract suite 23/23; protocol, independent verifier evidence, path guards, source coverage, publication leases and budget/usage tests passed.
- Verification: existing application suite 87/87; typecheck; actionlint for both workflow files. Initial snapshot test hit the local subprocess sandbox (spawnSync git EPERM); passed with permitted subprocess execution, not a code change to hide the failure.
- Ruling: pin OpenCode opencode-ai@1.19.5. Real 2.2.1 CLI ignored the 1.x MCP layout; use the tested compatible version rather than assuming cross-major config compatibility. Cost if wrong: future upgrade requires config migration and new smoke runs.
- Integration: actual Claude CLI and OpenCode CLI used constrained MCP against local fake APIs; no model inference billed. Actual Docker probe verified no network, no keys/token, read-only source and dependencies mount. These do not establish model accuracy.
- Whole-branch review found three P2 integration guards: missing nested mountpoint, truncated OpenCode stop reason and missing base-SHA lease. Fixed each, added unit/smoke checks; base-aware marker also permits retarget review without duplicate old-base suppression.
- Ruling: use inline MCP JSON and user-only settings sources with restricted Claude. Pinned Action parser converts empty --tools to a valueless variadic CLI flag; real CLI verified this still disables built-ins.
- Pending external verification: provider protocol/model quality using GitHub Secrets, calibration and independent PR assessment on Actions. No local secret exists; no workflow dispatch tool is available. Default shadow prevents premature public verdicts.

## PR #71 feedback (2026-10-30)

- Read all discussion/reviews at head `2a64f9be83070d723dfc331f5d44a1e438e7a830`, including the ten-point review in issuecomment-6513269612.
- Reproduced candidate quote/evidence failure, EOF/CRLF mismatch, title-based duplicate and Markdown injection with failing tests. Invalid confirmed evidence is now uncertain; rejected candidates cannot poison the report. Global SHA/schema/coverage failures still block publication. Keep diagnostic artifacts on failure without uploading runtime/raw process output.
- Reproduced eligibility ordering and stale merge-base using a real diverged local Git repository. Skip fork/draft/closed before collaborator lookup; missing/read-only permission skips, GitHub auth/transient failures remain errors. Export merge-base source separately from the live base-tip/ref publication lease. The compare call now supplies the required merge-base.
- Skip title/body-only edited events in a separate concurrency group; preserve retarget reviews without cancelling paid/shadow source reviews. Add skipped/duplicate/stale publication notices and snapshot byte count.
- Bounds are configurable: 48 turns (8–64), OpenCode output 16k (4k–32k), with compact final JSON guidance. Larger budgets are mitigation, not proof of enough capacity for every PR. Keep timeout/output/truncation guards and provider spending limits.
- Escape model/source Markdown, entities and mentions; only renderer-owned GitHub links survive. Deduplicate by location/trigger/impact rather than title, retaining distinct bugs at the same line.
- Do not implement old context-v2 false positives: a normal force-push cannot mutate the contents of a fixed Git commit SHA; Node spawn streams have no exec-style default maxBuffer. A real child streamed 2 MiB successfully; document the controller's separate 5M-character cap.
- Verification: 31/31 pipeline tests; 88/88 web tests; typecheck and actionlint; actual pinned Claude/OpenCode CLI + MCP against local fake APIs; actual Docker isolation; truncated OpenCode stream rejected. Live gateway/model accuracy remains untested and shadow stays default.
