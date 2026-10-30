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

- [x] Add failing submission/CLI unit tests.
- [x] Add submission module, stage-specific MCP tool and fixed-path receipts.
- [x] Require fresh submissions in the OpenCode controller and prompt.
- [x] Test the real CLI/MCP flow with a local fake API and a prose final answer.
- [x] Run unit tests, smoke and actionlint; push with a branch lease.
- [x] Inspect automatic shadow output, remove temporary triggers and update handoff. Run 41087712612 passed; its sole P2 is a false positive based on an unreachable schema input. Keep shadow and retain this as a calibration case.
