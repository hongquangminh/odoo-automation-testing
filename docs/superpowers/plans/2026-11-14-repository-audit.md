# Repository audit implementation plan

> Agentic workers: use executing-plans for inline work; independent reviewers own disjoint files.

**Goal:** Audit all tracked project folders, repair demonstrated defects, and track unresolved decisions in GitHub issues.

**Architecture:** Preserve the existing Node HTTP server, file store, Playwright BDD runner and frontend. Use offline fixtures and fake AI/Odoo gateways to reproduce defects without touching production data or spending model tokens.

**Tech Stack:** Node.js, TypeScript, Playwright, Gherkin, ExcelJS, GitHub Actions.

**Spec:** User request in this session (2026-11-14): inspect code, docs, skills and AGENTS; fix confirmed problems; create issues for remaining findings.

## Constraints

- Work on an audit branch; do not merge or deploy.
- No tracked AGENTS.md or SKILL.md exists at baseline 65b0d5d.
- Do not delete historical design/evidence documents merely because they are old.
- Reuse existing issues; no real Odoo/AI credentials or external notifications in tests.

## Review focus

- Blank Excel arguments and exact assertions must preserve test intent.
- HTTP failures and pending AI jobs must leave the UI usable.
- Scenario identity, environment history and restart recovery must remain consistent.
- Shared Gherkin headers and long attachments must not lose user content.
- Authentication artifacts must not expose Odoo credentials.

## Tasks

- [x] Inventory all tracked folders, inspect open issues, run baseline typecheck, generation and web tests.
- [x] Reproduce and fix confirmed conversion/assertion bugs; run focused regressions.
- [x] Reproduce and fix confirmed backend and frontend failures; run focused regressions.
- [x] Reproduce and fix confirmed AI merge/content and authentication artifact defects; run focused regressions.
- [x] Review changes independently; run complete offline CI checks.
- [x] Record scope, evidence, remaining proposals and limits in an audit report; create nonduplicate GitHub issues and a reviewable PR.
