---
id: pcos-release-v1-3-0
type: reference
title: PCOS Release v1.3.0 — Single-Repo Multi-Ring Palace & Business Capsule Architecture
status: active
updated: 2026-12-15
summary: Release acceptance record for PCOS v1.3.0 covering PLAN-0002, PLAN-0003, ADR-0001, and PLAN-0004 Phase 0-4 verification.
tags:
  - release
  - v1.3.0
  - multi-mount
  - single-repo
  - architecture
visibility: public
editable: human-owned
---

# PCOS Release `v1.3.0` — Single-Repo Multi-Ring Palace & Business Capsule Architecture

- **Release Tag**: `v1.3.0` (from `v1.2.0` @ `c9d5774`)
- **Version Lockstep Commit**: `efca724` (all 11 `@pcos/*` packages, `package-lock.json`, 4 Ring 1 `kits/*/kit.yaml`, and `@pcos/mcp-server` default `serverVersion: '1.3.0'`)
- **Primary Governance Anchors**: [`ADR-0001`](../adr/ADR-0001-single-repo-multi-ring.md) · [`PLAN-0004`](../plans/PLAN-0004-single-repo-multi-ring.md) · [`PLAN-0003`](../plans/PLAN-0003-defects-hardening.md) · [`PLAN-0002`](../plans/PLAN-0002-palace-capability-tool-autoload.md)

---

## 1. Key Capabilities Shipped (`v1.2.0` → `v1.3.0`)

1. **Dual-Mode Single-Repo Multi-Ring Architecture (`ADR-0001` & `PLAN-0004`)**:
   - Decoupled logical inheritance/visibility rings (`Ring 0–3`) from physical ownership capsules.
   - Added native support for **Single-Repo Disjoint Sibling Roots** (`00-Personal/` + `20-Packs/<pack-id>/`, optional `10-Kits/<kit-id>/`) alongside **External Ring 2 Mounts** under a single `palace.yaml` SSOT (`oneOf[rel_path, local_binding_key]`, zero runtime `pack.yaml`).
   - Added symmetric `${ASSETS_ROOT}` sub-vault binding via `asset_root_id` and `Ring 3` workspace auto-routing via `repo_ids`.
2. **Two-Stage Gate 1.5 & Confidentiality Ceiling**:
   - Stage A enforces Ring 0/1 token-abstraction & anti-spoofing (`90-Capabilities/(rules|skills)/`) and Ring 0 `tool` model checks while exempting `domain` and Ring 2/3 packs; Stage B runs `compareRuleClauses` across Ring 0–3.
   - Enforced employer confidentiality ceiling preventing employer-visibility writes/moves into personal or public mounts and isolating `activeMountIds` across search, `RING_WEIGHT`, and host preference injection.
3. **MCP 2-Stat Hot Reload & 7-Step Zero-Ghost Unmount**:
   - Added mount-aware tool discovery (`tool-discovery.ts`) and synchronous 2-stat `build-before-swap` MCP hot reload (`context.ts`), preserving `tool_count === 5`.
   - Implemented 7-step atomic `pcos unmount <id> --purge [--delete-files]` clearing `palace.yaml`, `.pcos/local.yaml`, `palace.db` (documents/FTS5/edges), `telemetry.db` (FK-safe `pref_history` + `write_snapshots` + `gate_events` + `recall_hits`), `.pcos/trash/`, host marker blocks, and optional pack directory.
4. **Micro-Tool Autoload & Core Hardening (`PLAN-0002` & `PLAN-0003`)**:
   - Added `90-Capabilities/tools/*/manifest.json` autoloading with `realpath` containment and `--self-test` enforcement.
   - Hardened cold-sync drift detection, zero-dependency Chinese PDF CMap/font/pagination extraction, `project_slug` metadata, and line-shift anchor scoring.

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero new cross-layer or third-party runtime dependencies in `@pcos/*`.
- **Anti-Monolith Ceiling**: All `packages/*/src/**`, `scripts/**`, and `kits/**` source files remain `<= 600` physical lines (`0` warnings).
- **Physical DB Isolation**: `.pcos/palace.db` (rebuildable FTS5 index) and `.pcos/telemetry.db` (audit/undo telemetry) remain strictly separated.
- **Strict 5-Tool Meta-MCP**: `pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`.

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Remote CI (`PLAN-0004`)** | `governance-gate`, `typecheck`, `windows-latest` × `ubuntu-latest`, `benchmark-gate` | **5/5 PASS** | Runs `49494801565`, `49499893704` |
| **Build, Typecheck & Full Test Suite** | 11 packages, integration & E2E (`single-repo-multi-ring.test.ts` 5/5) | **PASS** (`0` failures) | `npm.cmd run build && typecheck && test` |
| **10,000-Doc North Star SLA** | `SLA-1`..`SLA-7` (`SLA-2 P95=4.337 ms`, `SLA-4 P95=68.031 ms`) | **7/7 PASS** | `npm.cmd run bench` |
| **300-Doc SLA Self-Test** | `SLA-1`..`SLA-7` (`SLA-2 P95=3.82 ms`, `SLA-4 P95=8.065 ms`) | **7/7 PASS** | `run-sla-benchmarks.mjs --self-test` |
| **Governance & Privacy Guards** | `check:limits`, `pre-push-guard --include-untracked`, `check:commits` | **PASS** (`0` warnings, `0` leaks) | `420` files checked |
| **Live Migration & Zero-Ghost Proof** | Symmetric `00-Personal/` + `20-Packs/<pack-id>/`, `${ASSETS_ROOT}` SHA-256 (`7/7` + `286/286`), temp-clone `unmount --purge --delete-files` | **PASS** (`0` DB/FS/host residuals) | [`PLAN-0004`](../plans/PLAN-0004-single-repo-multi-ring.md) §5 |
