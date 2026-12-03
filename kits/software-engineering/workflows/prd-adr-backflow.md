---
id: kit-se-wf-prd-adr-backflow
type: skill
title: PRD, Delta Spec & ADR Backflow Workflow
status: active
updated: 2026-12-03
summary: Dual-entry product design workflow with mandatory bidirectional caused-by backflow closure.
tags:
  - software-engineering
  - prd
  - delta-spec
  - adr
  - workflow
visibility: public
editable: human-owned
policy_level: default-preference
---

# PRD, Delta Spec & ADR Backflow Workflow

## 1. Dual Entry Routing

- **Greenfield PRD**: Use for new systems or major generational rewrites. Require explicit non-goals, conceptual architecture, quantifiable SLAs, and numbered decision anchors.
- **Brownfield Delta Spec**: Use for new features or systemic fixes in an existing repository. Read `PROJECT_STATE.md`, recent Git context, and affected modules before writing any spec.

## 2. Architecture-to-Product Backflow Protocol

When architecture evaluation, prototyping, or platform constraints falsify an upstream PRD or Delta Spec assumption:

1. Draft an ADR recording the physical constraint, rejected alternatives, and cost trade-offs.
2. Populate `caused_by` in the ADR frontmatter with `<prd-doc-id>#<anchor>`.
3. Update the affected PRD or Delta Spec section to cite the ADR ID and lock the revised baseline.
4. Record a Tier 2 Git commit with `Decision:` / `Supersedes:` trailers using stable `[kebab-key]` identifiers.
5. Run `pcos_run` on `software-engineering/adr-backflow-check` to verify bidirectional closure before coding.

## 3. Single Source of Truth (SSOT)

Keep each active project's authoritative PRD, Delta Spec, ADRs, and `PROJECT_STATE.md` in one physical location (`70-Projects/<slug>/` or repository `docs/` with a one-way pointer).
