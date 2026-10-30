# Structured Review Submission Implementation Plan

**Goal:** Receive OpenCode results through a schema-bound MCP tool instead of final prose.

**Architecture:** Validate the existing discovery/verification schema, pinned SHAs and credential guard, then write only a fixed stage receipt. Require a fresh receipt and normal CLI completion. Keep independent verification, source coverage and publication guards.

**Spec:** `docs/PR-AUTO-REVIEW.md`; run 41086099293 returned prose despite the JSON-only instruction.

## Constraints

- Inline repair in the existing worktree; no parallel agents.
- No live Odoo or credential changes. No arbitrary file write tool.
- Reject wrong stage/schema/SHA, secret echo, missing receipt and truncation after submission.
- Remove temporary branch validation automation before handoff.

## Task

- [ ] Add failing submission/CLI unit tests.
- [ ] Add submission module, stage-specific MCP tool and fixed-path receipts.
- [ ] Require fresh submissions in the OpenCode controller and prompt.
- [ ] Test the real CLI/MCP flow with a local fake API and a prose final answer.
- [ ] Run unit tests, smoke and actionlint; push with a branch lease.
- [ ] Inspect automatic shadow output, remove temporary triggers and update handoff.
