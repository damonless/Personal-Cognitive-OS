---
id: kit-rl-tpl-research-matrix
type: template
title: Deep Research Evidence Matrix Template
status: active
updated: 2026-12-03
summary: Deep research report template with evidence grading, confidence levels, and counter-arguments.
tags:
  - research
  - evidence-matrix
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Research: {{research_topic}}

## 1. Research Question & Decision Target

- **Proposition**: Exact bounded question being investigated.
- **Decision Impact**: Which PRD or ADR depends on this conclusion?

## 2. Evidence Grading Matrix

| Claim | Source Type (Primary / Secondary) | Verification Result | Confidence | Failure Boundary |
| :--- | :--- | :--- | :--- | :--- |
| ... | Primary | ... | HIGH / MID / LOW / UNKNOWN | ... |

## 3. Counter-Arguments & Edge Cases

- Strongest argument against the leading conclusion.
- Conditions under which the conclusion breaks down.

## 4. Rejected Alternatives

| Alternative | Reason Rejected | Evidence |
| :--- | :--- | :--- |
| ... | ... | ... |

## 5. Next Action & Promotion

- Link downstream to `30-Product/` or `40-Architecture/`, and distill evergreen facts to `80-Domains/`.
