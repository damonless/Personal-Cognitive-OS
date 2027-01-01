---
id: pref-concise-diff-reviews
type: preference
title: Concise Diff Reviews and Explicit Invariants
status: active
updated: 2026-12-01
summary: Prefer small, single-purpose diffs that state invariants clearly instead of bundled refactors.
tags:
  - review
  - style
visibility: personal
editable: human-owned
policy_level: default-preference
---

# Concise Diff Reviews and Explicit Invariants

- Keep every change scoped to one task with minimal net diff.
- State the invariant a fix enforces and cite the exact failing path.
- Avoid opportunistic rewrites of unrelated code in the same patch.
