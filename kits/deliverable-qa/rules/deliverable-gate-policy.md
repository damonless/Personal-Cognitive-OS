---
id: kit-dqa-rule-gate-policy
type: rule
title: Deliverable Quality Gate Policy
status: active
updated: 2026-12-04
summary: Require zero uncached formulas, zero formula errors, zero placeholder leaks, and OOXML compliance before delivery.
tags:
  - deliverable-qa
  - quality-gate
  - governance
visibility: public
editable: human-owned
policy_level: default-preference
---

# Deliverable Quality Gate Policy

## 1. Mandatory Zero-Defect Rules

- **Spreadsheets**: Zero uncached formulas, zero formula error cells, zero empty sheets, and exact required header compliance.
- **Documents & Decks**: Zero empty documents, zero placeholder leaks, and verified expected headings.
- **Structured Text**: Zero unclosed quotes in delimited tables, zero ragged columns, valid JSON/JSONL syntax, and zero unclosed code fences in Markdown.

## 2. Format & Boundary Discipline

- Convert legacy binary OLE2 files (`.xls`, `.doc`, `.ppt`) to modern OOXML (`.xlsx`, `.docx`, `.pptx`) or CSV/Markdown before automated inspection.
- Keep deliverable inspection permanently isolated inside this Ring 1 kit; never import deliverable QA logic into OS microkernel packages.
