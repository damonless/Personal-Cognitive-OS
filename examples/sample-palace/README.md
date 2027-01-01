---
id: sample-palace-readme
type: reference
title: Aurora Cache Sample Palace
status: active
updated: 2026-12-01
summary: Browsable, sanitized Ring 0 sample palace illustrating Core 6 notes, anchors, and Gate 1.5 principles.
tags:
  - sample
  - onboarding
visibility: personal
editable: human-owned
---

# Aurora Cache Sample Palace

This directory is a sanitized, read-only example of a PalaceKernel Ring 0 palace. Browse the plain-Markdown files directly without modifying them in place.

## Run a Live Demo Instead of Dirtying This Directory

Run the isolated 4-act demo in a temporary directory, or keep a fresh copy in a new folder:

```bash
npx -y palacekernel demo
npx -y palacekernel demo --keep ./my-demo
```

## Included Notes

- [palace.yaml](palace.yaml) — portable manifest (zero local paths, zero secrets).
- [00-Atlas/Home.md](00-Atlas/Home.md) — L0 navigation hub connecting every note.
- [10-Self/pref-concise-diff-reviews.md](10-Self/pref-concise-diff-reviews.md) — Ring 0 user review preference.
- [70-Projects/aurora-cache/PROJECT_STATE.md](70-Projects/aurora-cache/PROJECT_STATE.md) — active project snapshot.
- [70-Projects/aurora-cache/eviction-hot-key-starvation.md](70-Projects/aurora-cache/eviction-hot-key-starvation.md) — code-anchored failure memory (`ERR_EVICT_STARVE_409`).
- [80-Domains/cache-eviction-invariants.md](80-Domains/cache-eviction-invariants.md) — abstracted, Gate 1.5-clean domain principle.
