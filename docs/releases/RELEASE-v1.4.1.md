---
id: pcos-release-v1-4-1
type: reference
title: PCOS Release v1.4.1 — Index Sync, Gate Precision & Pre-Push Secret Hardening
status: active
updated: 2026-12-24
summary: Release acceptance record for PCOS v1.4.1 covering PLAN-0008 (DEF-034 through DEF-038 Part 1 and inline-code wikilink filtering) plus 10k-doc SLA verification.
tags:
  - release
  - v1.4.1
  - index-engine
  - gatekeeper
  - security
  - hardening
visibility: public
editable: human-owned
---

# PCOS Release `v1.4.1` — Index Sync, Gate Precision & Pre-Push Secret Hardening

- **Release Tag**: `v1.4.1` (from `v1.4.0` @ `f16548a`)
- **Fix Commit**: `019f1a2` (`DEF-034`, `DEF-035`, `DEF-036`, `DEF-037`, `DEF-038 Part 1`, `WIKI-01`)
- **Version Lockstep Commit**: `3d509ae` (root `package.json`, all 11 `@pcos/*` packages, `package-lock.json`, 4 Ring 1 `kits/*/kit.yaml`, and `@pcos/mcp-server` default `serverVersion: '1.4.1'` — 18 files)
- **Primary Governance Anchor**: [`PLAN-0008`](../plans/PLAN-0008-sync-and-gate-hardening.md)

---

## 1. Key Fixes Shipped (`v1.4.0` → `v1.4.1`)

1. **Watcher & Sync `ENOTDIR` Lockup Immunity (`DEF-035`)**:
   - Hardened `attachMountWatcher` (`lazy-sync.ts`) to `statSync` non-`.md` `rename` events and filter out existing regular files (such as bytecode caches or atomically replaced `.json` files) before enqueueing `dirtyDirs`.
   - Guarded `walkMount` and `buildDirtyDiffPlan` (`cold-sync.ts`) with `st.isDirectory()` checks and `ENOTDIR`/`ENOENT` handling on `fs.readdirSync`, plus tracked-directory gating (`isTrackedDir`) so deleted temporary non-`.md` files never trigger empty SQLite write transactions.
2. **Pre-Push Secret Guard Parity (`DEF-037`)**:
   - Aligned `scripts/pre-push-guard.mjs` `SECRET_PATTERNS` with `@pcos/gatekeeper` (`security-patterns.ts`) to detect full GitHub token prefixes (`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_` with underscores) and extended API key prefixes (`sk-proj-`/`sk-ant-`/`sk-svcacct-` with `_`/`-`), adding dynamic-vector regression tests in `tests/tooling/governance-scripts.test.mjs`.
3. **Alias Backfill Convergence (`DEF-034`)**:
   - Simplified `ensureAliasIndexReady` (`edge-resolver.ts`) to return immediately once `alias_index_ready === '1'`, eliminating non-converging repeated empty write transactions when legacy or malformed edges normalize to empty `target_key`.
4. **`redos-gate` False-Positive Elimination Without Security Regression (`DEF-036`)**:
   - Updated `redos-gate.ts` to skip `SyntaxError` on heuristic `source === 'literal'` candidates while preserving strict syntax + ReDoS blocking on all explicit regex sources (`ctx.regex_patterns`, `ext.*`, `new RegExp`, `re.compile`).
   - Added language-aware fenced code block extraction and linear CommonMark inline code span extraction (`security-patterns.ts`), restricting JS `/.../` literal heuristics (`redos-guard.ts`) to JS/TS/regex/unlabeled fences and line-scoped inline spans while excluding `/* ... */` comments and division operators.
5. **Neighbor-Scoped `computePeerGraph` (`DEF-038` Part 1)**:
   - Refactored `computePeerGraph` (`edge-resolver.ts`) to query indexed `edges` first, short-circuit with zero `documents` reads on isolated nodes, and fetch only neighbor metadata via `queryRowsByChunkedIn`, cutting read cost from $O(N)$ full-table scans to $O(\text{deg}(v))$ while preserving 1-hop `domain` principle visibility.
6. **Inline-Code Wikilink Filtering (`WIKI-01`)**:
   - Added linear $O(n)$ CommonMark `stripInlineCodeSpans` in `markdown-extract.ts` so `collectWikiLinks` ignores example brackets inside inline backtick code spans while preserving real wikilinks on the same line or after unmatched backticks.

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero new dependencies or cross-layer edges.
- **Anti-Monolith Ceiling**: All `packages/*/src/**`, `scripts/**`, and `kits/**` source files remain `<= 400` physical lines (`0` warnings, `0` blocks under `600`-line CI hard ceiling).
- **Physical DB Isolation**: `.pcos/palace.db` and `.pcos/telemetry.db` remain strictly separated.
- **Strict 5-Tool Meta-MCP & Zero Schema Drift**: Zero changes to MCP tool schemas, CLI contracts, or `palace.yaml` schemas.
- **100% Public-Repo Desensitization**: Zero machine-local paths, employer/customer identifiers, or unredacted secret literals.

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Build & Typecheck** | 11 `@pcos/*` packages + all package & root test tsconfigs | **PASS** (`0` errors) | `npm.cmd run build && typecheck` |
| **Full Test Suite** | Batch 1 `216/216`, Batch 2 `71/74` (`3` env-gated live KB skips) = **`287/290` pass** | **PASS** (`0` failures) | `npm.cmd test` |
| **Local Windows 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 11690.126 ms`, `SLA-2 P95=4.254 ms`, `SLA-3 P50=5.277 ms / P95=15.108 ms / Max=16.201 ms`, `SLA-4 P50=5.496 ms / P95=53.75 ms`, `SLA-5 647t`, `SLA-6 P95=357.606 ms / 7960 chars`, `SLA-7 P95=42.982 ms / CLI=714.882 ms`) | **7/7 PASS** | `npm.cmd run bench` |
| **Governance & Privacy Guards** | `check:limits` (`0 warnings, 0 blocks`), `pre-push-guard` (`450 files OK`, `18/18` self-test), `check:commits` (`132 commits OK`) | **PASS** | `check:limits`, `check:guard`, `check:commits` |
| **Independent Red-Team Audit** | Read-only `turn-reviewer` Mode A across all 7 checklist domains (3 review findings closed & re-verified) | **PASS** (`7/7`) | [`PLAN-0008`](../plans/PLAN-0008-sync-and-gate-hardening.md) §5 |
| **Remote CI Matrix** | `governance-gate`, `typecheck`, `test-matrix (ubuntu-latest)`, `test-matrix (windows-latest)`, `benchmark-gate` | **5/5 PASS** | Run `51540000563` |
| **Remote CI 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 5261.423 ms`, `SLA-2 P95=0.311 ms`, `SLA-3 P50=1.204 ms / P95=1.613 ms`, `SLA-4 P95=39.275 ms`, `SLA-5 645t`, `SLA-6 P95=52.316 ms / 7960 chars`, `SLA-7 P95=8.184 ms / CLI=39.292 ms`) | **7/7 PASS** | Run `51540000563` |
