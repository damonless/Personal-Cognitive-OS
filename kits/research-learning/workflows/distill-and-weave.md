---
id: workflow-distill-and-weave
type: tool
title: Raw Asset Distill-and-Weave Workflow
status: active
updated: 2026-12-21
summary: Convert raw documents into compact peer essence cards backed by cold asset refs and fact-ledger checks.
tags:
  - research
  - distillation
  - cataloging
  - workflow
visibility: public
editable: human-owned
---

# Raw Asset Distill-and-Weave Workflow

Convert heterogeneous raw inputs into concise, linked domain essence cards while keeping raw binaries and snapshots inside the cold assets vault.

## 5-Step Protocol

1. **Stage losslessly (`pcos-catalog stage`)**
   - Copy external raw files (or move files inside `00-Intake/`) into `${ASSETS_ROOT}` under the symmetric sub-vault prefix.
   - Generate `.pcos/staging/<asset_id>.ir.md` (lossless Canonical IR without row/page truncation) and `.pcos/staging/<asset_id>.ledger.json` (deterministic thresholds, comparators, and register hex values).
   - Never copy raw tables or multi-ten-kilobyte dumps into active Palace knowledge directories.

2. **Inspect IR, Fact Ledger, and Top-8 peers**
   - Read the staged IR and Fact Ledger.
   - Inspect Top-8 active peer cards and matching micro-tools returned by the stage probe.
   - Identify whether the source introduces a new concept, refines an existing mechanism card, or belongs in a deterministic lookup tool dataset.

3. **Synthesize concept-level essence (`< 4 KB` per card)**
   - Distill governing laws, compact state/priority tables, boundary conditions, and failure modes.
   - Preserve exact comparators (`<=` vs `<`, `>=` vs `>`) and units from the Fact Ledger.
   - Attach one-way `asset_refs: ["local://${ASSETS_ROOT}/..."]` back to the immutable raw binary.
   - Weave at least 2 non-hub peer `[[wikilinks]]` (concept-to-concept links, excluding hub/index pages).

4. **Preview batch fusion (`pcos_propose`)**
   - Submit all creates and reciprocal peer link updates in one `pcos_propose(operations, fact_ledger)` call with `auto_confirm: false`.
   - `fidelity-gate` blocks missing thresholds, comparator inversions, and orphan domain syntheses.
   - Present one compact multi-card preview to the user.

5. **Commit atomically**
   - After user confirmation, replay `pcos_propose(operations, fact_ledger, auto_confirm: true)`.
   - The curator writes all affected cards atomically (rolling back every file on failure) and refreshes `.pcos/palace.db` once.
   - For high-frequency lookup tables (register maps, parameter matrices), compile rows into a `capabilities/tools/<tool-id>/` micro-tool passing `--self-test`.
