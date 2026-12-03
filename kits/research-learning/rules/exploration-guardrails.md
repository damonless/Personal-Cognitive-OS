---
id: kit-rl-rule-exploration-guardrails
type: rule
title: Fuzzy Exploration Guardrails
status: active
updated: 2026-12-03
summary: Prevent premature code or architecture output before problem definition and constraints converge.
tags:
  - exploration
  - socratic
  - guardrails
visibility: public
editable: human-owned
policy_level: default-preference
---

# Fuzzy Exploration Guardrails

## 1. No Premature Solutioning

- Never emit production source code or detailed system architecture while problem boundaries, success criteria, and core constraints remain undefined.
- Surface hidden assumptions and failure modes before proposing solutions.

## 2. Socratic Counter-Question Protocol

- Ask two to four high-information-gain questions per turn focused on constraints, trade-offs, and falsification conditions.
- Lead with counter-arguments and boundary edge cases rather than confirming initial intuition.

## 3. Preserve Falsified Paths

- Record rejected ideas and the exact reason they failed in `20-Exploration/` so future sessions do not repeat disproven paths.
