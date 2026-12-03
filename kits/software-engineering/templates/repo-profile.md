---
id: kit-se-tpl-repo-profile
type: template
title: Ring 3 Repository Profile Template
status: active
updated: 2026-12-03
summary: Workspace .agents/PROFILE.md template isolating repository toolchain and scope boundaries.
tags:
  - software-engineering
  - ring-3
  - bootstrap
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Project Profile: {{slug}}

- **Updated**: {{updated}}
- **Bound Kits**: {{kits}}
- **Mirror Mode**: physical-copy (`--check` verified, zero symlinks)

## 1. Toolchain & Runtime Constraints

- **Primary Language / Runtime**: Define exact compiler, runtime version, and package policy.
- **Test & Lint Commands**: Specify deterministic verification commands.

## 2. Repository Boundaries

- **Memory Storage**: Store verified code-anchored memories in `70-Projects/{{slug}}/memories/` by default.
- **Non-Edit Guardrails**: List generated, vendor, or protected paths excluded from agent edits.
