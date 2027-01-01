---
id: cache-eviction-invariants
type: principle
title: Separate Recency From Eligibility in Cache Eviction
status: active
updated: 2026-12-01
summary: Filter expired and protected entries before ranking candidates by recency to prevent starvation.
tags:
  - caching
  - invariants
  - reliability
visibility: personal
editable: human-owned
policy_level: default-preference
---

# Separate Recency From Eligibility in Cache Eviction

## Principle

Decide **whether** an entry is eligible for eviction before ranking **which** eligible entry is oldest.

1. Reclaim expired entries unconditionally ahead of recency scans.
2. Apply priority protection as an explicit eligibility predicate rather than implicit refresh traffic.
3. Verify starvation behavior under sustained hot-key churn alongside steady uniform traffic.
4. Keep reusable design rules free of repo-specific symbols so they transfer across services.
