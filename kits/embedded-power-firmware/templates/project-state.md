---
id: kit-epf-tpl-project-state
type: template
title: Firmware Live PROJECT_STATE Template
status: active
updated: 2026-12-04
summary: Compact live firmware project handoff template capped at 120 lines for O(1) cold-start continuity.
tags:
  - embedded-firmware
  - project-state
  - handoff
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# {{slug}} — PROJECT_STATE

> Updated: {{updated}}
> Bound Kits: {{kits}}

## 1. Current Baseline & Build Verification

- **Branch / Tag**: `main`
- **Build & Static Checks**: Record compiler build status, warning count, and hardware/bench verification state.

## 2. Active Decisions & Hardware Invariants

- List signed-off ADR IDs, target word-width constraints, and ISR/DMA invariants.

## 3. Next Executable Step

- **First Action**: Exact read-only pre-checks and next firmware implementation step.
- **Exit Gate**: Quantifiable compile, bench, or protocol check required for sign-off.
