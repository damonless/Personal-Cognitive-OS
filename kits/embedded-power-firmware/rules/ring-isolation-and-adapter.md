---
id: kit-epf-rule-ring-isolation
type: rule
title: Ring Isolation & Read-Time Adapter Policy
status: active
updated: 2026-12-04
summary: Isolate hardware parameters in Ring 3, mount employer packs read-only, and block personal cloud leaks.
tags:
  - embedded-firmware
  - ring-isolation
  - confidentiality
visibility: public
editable: human-owned
policy_level: default-preference
---

# Ring Isolation & Read-Time Adapter Policy

## 1. Ring 1 vs. Ring 3 Boundary

- Keep Ring 1 kit rules strictly domain-general; never hardcode specific product ratings, MCU part numbers, or customer names.
- Store target-specific compiler toolchains, pinouts, memory maps, and protection thresholds strictly in Ring 3 `.agents/PROFILE.md`.

## 2. Ring 2 Employer Pack Mounting

- Mount external employer engineering knowledge bases as read-only Ring 2 packs (`mode: ro`) via a declarative read-time schema adapter.
- Never batch-rewrite source documents inside mounted employer packs; project metadata cleanly in memory during indexing.
- Store verified code-anchored memories in Ring 0 `70-Projects/<slug>/memories/` unless a repository explicitly opts into shared in-repo memory.

## 3. Confidentiality & Cold Assets

- Employer-scoped assets must use only approved local or enterprise URI schemes; personal cloud schemes remain hard-blocked under employer visibility.
