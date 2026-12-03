---
id: kit-se-rule-scope-bounded-review
type: rule
title: Scope-Bounded Engineering & Review
status: active
updated: 2026-12-03
summary: Enforce the 4-step scope-bounded engineering flow and 3-tier legacy defect triage.
tags:
  - software-engineering
  - code-review
  - scope-control
visibility: public
editable: human-owned
policy_level: default-preference
---

# Scope-Bounded Engineering & Review

## 1. Four-Step Engineering Flow

1. **Define Scope**: State the exact requirement, target files, and non-edit boundaries before touching code.
2. **Analyze Existing Logic**: Inspect only the affected call chain and upstream contracts.
3. **Minimal Plan**: Propose the smallest change set that satisfies requirements with zero unrequested refactoring.
4. **Audit Delta Only**: Review only the current diff for regressions, edge cases, and boundary violations.

## 2. Three-Tier Legacy Defect Triage

| Tier | Condition | Mandatory Action |
| :--- | :--- | :--- |
| **Causal Root Cause (In-Scope)** | Upstream decision source directly causing the requested issue | Fix within scope with conditions narrowed strictly to the target scenario. |
| **Blocking Legacy Defect** | Outside requested scope, but blocks the change or causes crashes | Pause and report the blocking mechanism; wait for explicit approval before editing. |
| **Non-Blocking Legacy Defect** | Unrelated historical issue or redundant downstream fallback | Never modify; append at most a two-line footnote in the final report. |

## 3. Definition of Optimal

Optimal means complete requirement coverage, minimal blast radius, zero new defects, and zero out-of-scope edits.
