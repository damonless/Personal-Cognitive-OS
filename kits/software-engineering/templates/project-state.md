---
id: kit-se-tpl-project-state
type: template
title: Live PROJECT_STATE Template
status: active
updated: 2026-12-03
summary: Compact live project handoff state template capped at 120 lines for O(1) cold-start continuity.
tags:
  - software-engineering
  - project-state
  - handoff
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# {{slug}} — PROJECT_STATE

> Updated: {{updated}}
> Bound Kits: {{kits}}

## 1. Current Baseline & Verified Evidence

- **Branch / Tag**: `main`
- **Last Verified Checks**: Record exact build, typecheck, and test pass counts here.

## 2. Active Decisions & Hard Invariants

- List signed-off ADR IDs and non-negotiable constraints.

## 3. Next Executable Step

- **First Action**: Exact read-only pre-checks and next implementation step.
- **Exit Gate**: Quantifiable condition to close the current stage.
