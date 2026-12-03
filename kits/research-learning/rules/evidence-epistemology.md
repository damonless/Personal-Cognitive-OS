---
id: kit-rl-rule-evidence-epistemology
type: rule
title: Evidence & Epistemology Standards
status: active
updated: 2026-12-03
summary: Enforce primary vs secondary source separation, confidence grading, and failure-boundary disclosure.
tags:
  - research
  - epistemology
  - confidence
visibility: public
editable: human-owned
policy_level: default-preference
---

# Evidence & Epistemology Standards

## 1. Evidence Hierarchy

- Separate first-hand measured observations from secondary summaries or vendor claims.
- State "I do not know" immediately when critical evidence is missing or beyond verifiable bounds.

## 2. Mandatory Confidence Grading

| Grade | Meaning | Usage Constraint |
| :--- | :--- | :--- |
| **HIGH (>= 80%)** | Directly verified by primary measurement or reproducible run | Safe for engineering decisions |
| **MID (50-80%)** | Supported by partial evidence or analogical reasoning | Requires explicit verification plan |
| **LOW (20-50%)** | Tentative hypothesis with unverified assumptions | Must not be presented as settled fact |
| **UNKNOWN** | Insufficient data or conflicting observations | Block downstream commitments until resolved |

## 3. Domain Isolation

- Never extrapolate domain-specific or non-universal frameworks into unrelated medical, legal, financial, or architectural diagnoses.
