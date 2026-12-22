---
id: pcos-release-v1-4-0
type: reference
title: PCOS Release v1.4.0 — Orthogonal Four-Ring Model, Essence Distillation & Incremental SLA Hardening
status: active
updated: 2026-12-22
summary: Release acceptance record for PCOS v1.4.0 covering ADR-0002, PLAN-0005, PLAN-0006, and PLAN-0007 verification and 10k-doc SLA metrics.
tags:
  - release
  - v1.4.0
  - orthogonal-rings
  - search
  - distillation
  - performance
  - hardening
visibility: public
editable: human-owned
---

# PCOS Release `v1.4.0` — Orthogonal Four-Ring Model, Essence Distillation & Incremental SLA Hardening

- **Release Tag**: `v1.4.0` (from `v1.3.0` @ `027ba46`)
- **Version Lockstep Commit**: `da9de7d` (root `package.json`, all 11 `@pcos/*` packages, `package-lock.json`, 4 Ring 1 `kits/*/kit.yaml`, and `@pcos/mcp-server` default `serverVersion: '1.4.0'`)
- **Incremental Edge SLA-3 Fix Commit**: `9433dd3` (`PLAN-0007`, closing `DEF-031`..`DEF-033`)
- **Primary Governance Anchors**: [`ADR-0002`](../adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) · [`PLAN-0005`](../plans/PLAN-0005-essence-palace-and-orthogonal-rings.md) · [`PLAN-0006`](../plans/PLAN-0006-audit-remediation-and-gate-hardening.md) · [`PLAN-0007`](../plans/PLAN-0007-incremental-edge-resolution-sla.md)

---

## 1. Key Capabilities Shipped (`v1.3.0` → `v1.4.0`)

1. **Orthogonal Four-Ring Derivation & Virtual Kit Projection (`ADR-0002` & `PLAN-0005`)**:
   - Derived per-document `effective_ring` (`ring-deriver.ts`) orthogonal to physical mount ownership, applying non-owner `clampPackRing` across all non-owner `20-Packs/*` mounts while preserving owner `90-Capabilities/tools` Stage A and `inbox` draft exemptions (`abstraction-gate.ts`).
   - Added virtual Ring 1 `kits/*` projection and immediate disabled-kit cleanup (`kit-projector.ts`) across MCP and CLI (`pcos inspect`, `pcos index`, `pcos search --rebuild`), plus strict global `effective_ring === 'ring-0'` preference scoping (`preferences.ts`).
2. **High-SNR Retrieval, CJK Bigrams & Peer Graph (`PLAN-0005` & `PLAN-0006`)**:
   - Upgraded tokenization (`cjk-tokenizer.ts`) with CJK bigrams, CJK/Latin boundary segmentation, and preservation of hyphenated numeric tokens such as `ring-0`.
   - Hardened retrieval scoring (`search-scoring.ts`, `search.ts`, `handle-search.ts`) with L0 per-ring entry floors, L1 `>=50%` query coverage gate (blocking single-thesaurus-hit bypasses), pre-`LIMIT`/pre-BM25-normalization filtering, and global `ADR-0002 D3` `peers.cases` folding under `ring-1`/`ring-2` principle cards.
   - Added deterministic peer graph resolution (`edge-resolver.ts`) with `active`-first ranking, frontmatter `[[target|alias]]` extraction (`markdown-extract.ts`), self-exclusion before candidate ranking, `purgeMount` edge re-resolution, and `recommended_tools` surfacing (`tool-recommender.ts`).
3. **Lossless Cataloging Staging, Mechanical Fidelity Gate & Atomic Batch Propose (`PLAN-0005` & `PLAN-0006`)**:
   - Hardened `integrations/cataloging-workbench` with bounded `ws.iter_rows` merged-cell expansion and newline escaping (`ir_extractor.py`), signed/decimal threshold capture (`fact_ledger.py`), mount-scoped YAML parsing and `--mount` passthrough (`vault_locker.py`, `cli.py`), and CLI-isolated staging probes (`stage_probe.py` calling `pcos search --json` with zero direct `.pcos/palace.db` access).
   - Shipped mechanical fidelity verification (`fidelity-gate.ts`) enforcing `>=2` non-hub peer links decoupled from `fact_ledger` (deduplicated against active DB and batch docs, excluding self-links) and full comparator/word-boundary inversion checks (`<`/`<=` vs `>`/`>=`/`!=`).
   - Added single-transaction `operations[]` batch proposals (`propose-batch.ts`) enforcing cross-mount confidentiality ceilings, `action: 'supersede'` Gatekeeper (`hard-invariant` `owner_override`), pre-write `snapshot-guard`, duplicate key/path rejection, and full DB + directory rollback.
4. **Post-Audit Security, Adapter & Host-Sync Hardening (`PLAN-0006`, `DEF-015`–`DEF-030`)**:
   - Enforced read-time schema adapter visibility clamping on `employer` mounts and `projectAssetUri` normalization/blocking for `raw['asset_refs']` (`adapter-passthrough.ts`, `hydrator.ts`).
   - Tightened write confirmation gates (`propose-dispatch.ts`) requiring explicit `auto_confirm === true` and blocking unconfirmed `ai_distilled` downgrade/supersede of active formal cards.
   - Added `1,500`-token line-safe host budget compression (`antigravity.ts`, `marker-host-adapter.ts`, `marker-block.ts`) with explicit inline summary-only markers and truncation warnings protecting `hard-invariant` clauses.
   - Hardened `PreInvocation` hooks (`hook/entry.ts`, `signal-capture.ts`) with `lastClearedStep` cross-turn gating, space-safe attachment path parsing, and read-only subagent quiet mode.
5. **O(k log N) Incremental Edge Resolution & Index Boundary Hardening (`PLAN-0007`, `DEF-031`–`DEF-033`)**:
   - Added `doc_aliases` (`WITHOUT ROWID`) and `edges.target_key` (`schema_version = '3'`) in `db.ts` with automatic `alias_index_ready` lazy backfill for existing `.pcos/palace.db` databases.
   - Replaced unconditional full-table `resolveAllEdges` scans on small updates with `<= 64`-doc / `<= 400`-alias incremental resolution via `resolveIncrementalEdges` (`edge-resolver.ts`, `sync-store.ts`), cutting remote CI `SLA-3` P95 from `175.991 ms` to **`1.963 ms`** (`89.7x` faster) and `SLA-7` P95 from `188.986 ms` to **`7.43 ms`** (`25.4x` faster).
   - Closed `DEF-031` by excluding source `doc_key` prior to multi-candidate alias ranking and `DEF-032` by adding `ESCAPE '\\'` wildcard escaping in `loadExistingDocsForDirs` (`sync-dirty-helpers.ts`).

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero new cross-layer or third-party runtime dependencies in `@pcos/*`.
- **Anti-Monolith Ceiling**: All `packages/*/src/**`, `scripts/**`, and `kits/**` source files remain `<= 600` physical lines (`0` warnings, `0` blocks).
- **Physical DB Isolation**: `.pcos/palace.db` (rebuildable FTS5 + edge index) and `.pcos/telemetry.db` (audit/undo telemetry) remain strictly separated.
- **Strict 5-Tool Meta-MCP**: `pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`.
- **Zero Microkernel Coupling**: `integrations/cataloging-workbench` retains zero imports from `packages/*/src/` and communicates strictly via CLI.
- **100% Public-Repo Privacy Desensitization**: Zero local absolute paths, employer/customer names, product model numbers, or legacy KB names.

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Remote CI (`PLAN-0005`..`PLAN-0007`, `9433dd3`)** | `governance-gate`, `typecheck`, `windows-latest`, `ubuntu-latest`, `benchmark-gate` | **5/5 PASS** | Run `50997076244` (prior Run `50992009118` passed 4/5 and caught `SLA-3` before `PLAN-0007`) |
| **Remote CI 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 6129.23 ms`, `SLA-2 P95=0.428 ms`, `SLA-3 P50=1.457 ms / P95=1.963 ms / Max=5.441 ms`, `SLA-4 P95=52.033 ms`, `SLA-5 645t`, `SLA-6 P95=64.535 ms / 7960 chars`, `SLA-7 P95=7.43 ms (CLI=28.111 ms)`) | **7/7 PASS** | Run `50997076244` |
| **Local Windows 10,000-Doc North Star SLA** | `SLA-1`..`SLA-7` (`SLA-1 12162.302 ms`, `SLA-2 P95=4.068 ms`, `SLA-3 P95=13.438 ms`, `SLA-4 P95=76.794 ms`, `SLA-5 647t`, `SLA-6 P95=374.076 ms`, `SLA-7 P95=39.811 ms`) | **7/7 PASS** | `npm.cmd run bench` |
| **Build, Typecheck & Full Test Suite** | 11 packages, integration & E2E (Batch 1 `213/213`, Batch 2 `63/66` (`3` env skips), new `incremental-edge-and-dirty-escape` suite `3/3` = `279/282` total) | **PASS** (`0` failures) | `npm.cmd run build && typecheck && test` |
| **Cataloging Workbench `pytest`** | IR extraction, fact ledger, vault locker & CLI-isolated staging probes | **13/13 PASS** | [`PLAN-0006`](../plans/PLAN-0006-audit-remediation-and-gate-hardening.md) Wave B2 |
| **Governance & Privacy Guards** | `check:limits` (`0 warnings, 0 blocks`), `pre-push-guard --include-untracked` (`0 leaks`), `check:commits` (`128 commits OK`) | **PASS** | [`PLAN-0007`](../plans/PLAN-0007-incremental-edge-resolution-sla.md) §5 |
| **Independent Red-Team Audits** | [`PLAN-0006`](../plans/PLAN-0006-audit-remediation-and-gate-hardening.md) Wave B1 & Wave B2 `turn-reviewer` Mode A | **PASS** | [`PLAN-0006`](../plans/PLAN-0006-audit-remediation-and-gate-hardening.md) §5 |
