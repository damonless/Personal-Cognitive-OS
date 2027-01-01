---
id: aurora-cache-state
type: project-state
title: Aurora Cache Project State
status: active
updated: 2026-12-01
summary: Current tracking hub for the Aurora Cache sample project and its eviction starvation fix.
tags:
  - aurora-cache
  - state
links:
  - ring0:eviction-hot-key-starvation
  - ring0:cache-eviction-invariants
visibility: personal
editable: human-owned
---

# Aurora Cache Project State

## Current Focus

- Guard victim selection against hot-key churn starving lower-priority entries.
- Keep the code anchor in [Hot-Key Eviction Starvation](eviction-hot-key-starvation.md) aligned with the eviction module.

## Active References

- Memory: [eviction-hot-key-starvation.md](eviction-hot-key-starvation.md)
- Principle: [cache-eviction-invariants.md](../../80-Domains/cache-eviction-invariants.md)
