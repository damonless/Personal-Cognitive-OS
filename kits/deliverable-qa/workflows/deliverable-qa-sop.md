---
id: kit-dqa-wf-qa-sop
type: skill
title: Deliverable QA Inspection SOP
status: active
updated: 2026-12-04
summary: Four-step inspection workflow invoking deliverable-inspector via pcos_run before external handoff.
tags:
  - deliverable-qa
  - workflow
  - quality-gate
visibility: public
editable: human-owned
policy_level: default-preference
---

# Deliverable QA Inspection SOP

1. **Declare Expected Shape**: Identify required sheet names, header columns, document headings, or JSON keys for the target deliverable.
2. **Run Sandboxed Inspector**: Invoke `pcos_run` on `deliverable-qa/deliverable-inspector` with the target file path and optional expected shape contract.
3. **Triage Defects**: Fix all `error`-severity defects (formula errors, uncached formulas, missing headers, malformed syntax) and resolve `warning` placeholder leaks.
4. **Sign Off**: Record inspection stats and pass verdict using the deliverable QA report template before release.
