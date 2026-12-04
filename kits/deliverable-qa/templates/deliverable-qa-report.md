---
id: kit-dqa-tpl-qa-report
type: template
title: Deliverable QA Inspection Report Template
status: active
updated: 2026-12-04
summary: Structured QA inspection summary template recording artifact stats, defects, and release sign-off.
tags:
  - deliverable-qa
  - report
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Deliverable QA Report: {{artifact_name}}

- **Format**: `xlsx | docx | pptx | csv | tsv | json | jsonl | md`
- **Overall Verdict**: `PASS | BLOCK`

## 1. Structural Stats

- Record sheet/paragraph/slide/row counts reported by `deliverable-qa/deliverable-inspector`.

## 2. Detected Defects

| Code | Severity | Location | Message |
| :--- | :--- | :--- | :--- |
| ... | error / warning | ... | ... |

## 3. Sign-Off Checklist

- [ ] Zero `error`-severity defects remaining
- [ ] All placeholder leaks resolved or explicitly waived
