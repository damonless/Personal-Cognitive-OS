---
id: kit-rl-wf-deep-research
type: skill
title: Deep Research Workflow (50-Research)
status: active
updated: 2026-12-03
summary: Scenario C1 time-boxed deep research workflow with multi-source cross-checks and confidence grading.
tags:
  - research
  - workflow
  - evidence
visibility: public
editable: human-owned
policy_level: default-preference
---

# Deep Research Workflow (50-Research)

## 1. Scope & Time-Box

Define the research question, evaluation criteria, decision target, and strict scope boundary before gathering sources.

## 2. Execution Protocol

1. Extract text from local PDF/Office inputs via `pcos_run` (`research-learning/document-extractor`) or native multimodal inspection when scanned.
2. Separate primary measurements from secondary claims and cross-check across independent sources.
3. Grade every core conclusion with confidence (`HIGH`, `MID`, `LOW`, `UNKNOWN`) and failure boundaries.
4. Explicitly document rejected alternatives and counter-examples.

## 3. Output & Promotion

- Store the bounded investigation report in `50-Research/`.
- Feed verified conclusions into `30-Product/` or `40-Architecture/`, and distill evergreen concepts into `80-Domains/`.
