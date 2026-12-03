---
id: kit-rl-wf-fuzzy-exploration
type: skill
title: Fuzzy Exploration Workflow (20-Exploration)
status: active
updated: 2026-12-03
summary: Scenario A structured exploration workflow with hypothesis trees and mandatory three-way exit gate.
tags:
  - exploration
  - workflow
  - socratic
visibility: public
editable: human-owned
policy_level: default-preference
---

# Fuzzy Exploration Workflow (20-Exploration)

## 1. Entry Condition

Trigger when the user shares an open-ended idea, ambiguous goal, or missing constraints without a settled specification.

## 2. Execution Loop

1. Capture the raw problem statement in `20-Exploration/<slug>.md` using the hypothesis tree template.
2. Run Socratic rounds (2-4 targeted questions per turn) to uncover constraints, non-goals, and failure modes.
3. Maintain parallel competing hypotheses and explicitly mark falsified branches with reasons.

## 3. Mandatory Three-Way Exit Gate

Exit exploration only on explicit user sign-off into one of three paths:

1. **Converged**: Generate a Problem Brief and transition to Product Design (`30-Product/` or `70-Projects/`).
2. **Knowledge Gap**: Spawn a time-boxed Deep Research task (`50-Research/`) to resolve unknown facts.
3. **Falsified**: Record the disproof rationale and archive to `99-Archive/`.
