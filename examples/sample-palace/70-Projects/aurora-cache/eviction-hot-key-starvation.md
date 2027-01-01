---
id: eviction-hot-key-starvation
type: memory
title: Hot-Key Eviction Starvation (ERR_EVICT_STARVE_409)
status: active
updated: 2026-12-01
summary: selectEvictionVictim can starve low-priority keys when hot entries refresh on every tick (ERR_EVICT_STARVE_409).
tags:
  - aurora-cache
  - eviction
  - starvation
links:
  - ring0:cache-eviction-invariants
visibility: personal
editable: human-owned
code_anchors:
  - repo_id: aurora-cache
    file: src/eviction.ts
    symbol: selectEvictionVictim
    signature_hash: cf3c60bc2662dc74
    line_start: 8
    line_end: 19
---

# Hot-Key Eviction Starvation (`ERR_EVICT_STARVE_409`)

## Root Cause

`selectEvictionVictim` picks purely by recency. When hot entries refresh on every tick, cold low-priority entries remain uncollected until capacity checks emit `ERR_EVICT_STARVE_409`.

## Verified Fix

Introduce a priority floor guard before comparing recency so protected traffic cannot block reclamation of stale candidates. Re-verify the code anchor whenever the signature changes.
