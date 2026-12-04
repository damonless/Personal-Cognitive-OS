---
id: kit-epf-tpl-repo-profile
type: template
title: Ring 3 Firmware Repository Profile Template
status: active
updated: 2026-12-04
summary: Workspace .agents/PROFILE.md template isolating target MCU/DSP word-width, toolchain, and HAL boundaries.
tags:
  - embedded-firmware
  - ring-3
  - bootstrap
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Firmware Project Profile: {{slug}}

- **Updated**: {{updated}}
- **Bound Kits**: {{kits}}
- **Mirror Mode**: physical-copy (`--check` verified, zero symlinks)

## 1. Target Architecture & Compiler Toolchain

- **Target Core & Word-Width**: Specify MCU/DSP family and `CHAR_BIT` (8-bit byte vs 16-bit word).
- **Compiler & Build Command**: Specify exact compiler version, optimization flags, and build invocation.

## 2. Control & Protection Parameter SSOT

- **Parameter Table Path**: Point to the repository header or calibration table owning protection thresholds.
- **Safety Invariants**: Document ISR timing budgets, watchdog servicing, and safe-state shutdown paths.

## 3. Repository Boundaries

- **Memory Storage**: Store verified code-anchored memories in `70-Projects/{{slug}}/memories/` by default.
- **Non-Edit Vendor HAL**: List vendor SDK, startup assembly, or linker files excluded from routine edits.
