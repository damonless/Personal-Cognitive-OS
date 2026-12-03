---
id: kit-se-tpl-adr-with-backflow
type: template
title: ADR Template with Backflow Anchor
status: active
updated: 2026-12-03
summary: Architecture Decision Record template supporting caused_by backflow to upstream PRD or Delta Spec.
tags:
  - software-engineering
  - adr
  - architecture
  - template
caused_by: []
supersedes: []
visibility: public
editable: human-owned
policy_level: default-preference
---

# ADR-NNNN: [Verb + Core Architectural Decision]

- **Status**: `draft | active | superseded | archived`
- **Date**: {{updated}}
- **Commit Key**: `[kebab-key]`
- **Canonical Scopes**: `...`
- **Backflow (`caused_by`)**: List upstream `<prd-doc-id>#<anchor>` if this decision revises product assumptions; otherwise `none`.

## 1. Context & Problem

Summarize the technical constraint, platform limit, or bottleneck triggering this decision.

## 2. Decision

State the single chosen approach and core invariants.

## 3. Rejected Alternatives

| Alternative | Key Advantage | Rejection Reason |
| :--- | :--- | :--- |
| Option A | ... | ... |

## 4. Invariants & Blast Radius

- `[invariant-key]`: Hard constraint future changes must preserve.

## 5. Verification

Automated tests, benchmarks, or checks proving this decision holds.
