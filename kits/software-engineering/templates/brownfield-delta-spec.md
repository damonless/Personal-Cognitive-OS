---
id: kit-se-tpl-brownfield-delta-spec
type: template
title: Brownfield Delta Spec Template
status: active
updated: 2026-12-03
summary: Incremental specification template for existing repositories with blast radius and 3-tier defect triage.
tags:
  - software-engineering
  - delta-spec
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Delta Spec: {{change_title}}

## 1. Mandatory Pre-Read Context

- Read `PROJECT_STATE.md`, recent Git history, and affected module entrypoints before editing.

## 2. Current Baseline & Causal Root Cause

- **Current Behavior**: Observed state with verified file/symbol references.
- **Root Cause**: Upstream decision or missing invariant causing the gap.

## 3. Incremental Delta Contract

- Specify only new or modified behavior, inputs, outputs, and error codes.

## 4. Blast Radius & Non-Edit Boundary

- **In-Scope Files**: Exact files permitted for modification.
- **Non-Edit Boundary**: Unrelated modules explicitly frozen against opportunistic refactoring.

## 5. Three-Tier Legacy Defect Triage

| Finding | Tier | Action |
| :--- | :--- | :--- |
| ... | Causal Root Cause / Blocking / Non-Blocking | Fix / Escalate / Footnote Only |

## 6. Regression & Verification Gate

- Exact test commands and expected assertions required for sign-off.
