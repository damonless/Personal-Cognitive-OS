---
id: pcos-release-v1-5-0
type: reference
title: PCOS Release v1.5.0 — Cognitive Flywheel, Recall Accuracy Benchmark & Hot-Path Evolution
status: active
updated: 2026-12-25
summary: Release acceptance record for PCOS v1.5.0 covering PLAN-0009 Waves 1-3 (EXT-003 through EXT-007, DEF-039, SBX-P3) and 10k-doc SLA + recall accuracy verification.
tags:
  - release
  - v1.5.0
  - benchmark
  - curator
  - telemetry
  - gatekeeper
  - index-engine
  - runtime-exec
visibility: public
editable: human-owned
---

# PCOS Release `v1.5.0` — Cognitive Flywheel, Recall Accuracy Benchmark & Hot-Path Evolution

- **Release Tag**: `v1.5.0` (from `v1.4.1` @ `d8adc94`)
- **Wave 1 Commit (`EXT-003`)**: `dd1b514` (ledger `abce220`) — Anti-overfitting bilingual recall accuracy benchmark & OOV zero-lexicon-overlap gate
- **Wave 2 Commit (`EXT-005`, `EXT-006`)**: `1e6f92d` (ledger `a58a87f`) — Dual-brain async reflection brief, Ring-2 weave hints, telemetry blindspot analytics & recall-only decay audit
- **Wave 3 & Pre-Release Hardening Commits (`EXT-004`, `EXT-007`, `DEF-039`, `SBX-P3`)**: `23cdaf8`, `698046b` — Tiered 18-rule strong-prefix secrets & public-only PII 1:1 parity, L1 search hot-path acceleration & physical-root tool deduplication, compound-identifier false-positive elimination, `pcos curate` CLI contract parity, and sandbox `PCOS_ERR_NOT_FOUND` tool suggestions
- **Version Lockstep Commit**: `f7a6f4f` (root `package.json`, all 11 `@pcos/*` packages, `package-lock.json`, 4 Ring 1 `kits/*/kit.yaml`, and `@pcos/mcp-server` default `serverVersion: '1.5.0'` — 18 files)
- **Docs & Governance Lockstep Commit**: `53ecb6c` (29 living architecture, PRD, UX, standards, test matrix, package, kit, and script documents synchronized to `1.5.0`)
- **Primary Governance Anchor**: [`PLAN-0009`](../plans/PLAN-0009-cognitive-flywheel-and-recall-bench.md)

---

## 1. Key Capabilities & Fixes Shipped (`v1.4.1` → `v1.5.0`)

1. **Anti-Overfitting Bilingual Recall Accuracy Benchmark (`EXT-003` · Wave 1)**:
   - Added synthetic multi-ring corpus generator (`benchmarks/lib/recall-accuracy-corpus.mjs`) and four-bucket deterministic evaluator (`benchmarks/lib/recall-accuracy.mjs`) measuring `Hit@1`, `Hit@5`, `MRR@5`, `NDCG@5`, `Hit@Budget` (2,000-token survival), `unanswerable` false-positive rate, and dual-path `superseded` ranking (`handlePcosSearch` vs `executeSearch`).
   - Enforced `assertZeroLexiconOverlap` in CI (`tests/integration/recall-accuracy-bench.test.ts`) to guarantee zero lexical, stem, CJK substring, or pattern-expansion overlap between `oov_holdout` queries and `DEFAULT_LEXICON`.
2. **Dual-Brain Async Reflection & Ring-2 Weave Flywheel (`EXT-005` · Wave 2)**:
   - Extended `pcos_curate` (`CurateInput`) and `pcos curate` CLI (`packages/cli/src/commands/curate.ts`) with read-only `reflect_brief` (`< 1,500t` hard budget) and `target_mount`, surfacing unwoven `ring-3` clusters, `ring-2` grounding coverage buckets (`cases` / `asset_refs` / `code_anchors` / `ungrounded`), drift/overlap `supersede` candidates, and telemetry blindspots while enforcing cross-visibility isolation (`packages/curator/src/reflect-brief.ts`).
   - Added non-blocking `ring2_weave_hint` warnings during `verified_code_memory` creation (`packages/curator/src/ring2-suggester.ts`) without breaking `ProposeOutput` schemas, plus weekly reflection workflow and agenda templates in `kits/research-learning/`.
3. **Telemetry Blindspot Analytics & Recall-Only Decay Audit (`EXT-006` · Wave 2)**:
   - Added zero-DDL batch recall & blindspot aggregation (`packages/telemetry/src/recall-analytics.ts`) over existing `.pcos/telemetry.db` tables with mount-scoped zero-hit query redaction and `since_ts` drill-down window alignment.
   - Added `decay_mode: 'activity' | 'recall_only'` and `grace_days` (`0..365`, default `14`) to `runDecayAudit` (`packages/curator/src/audits.ts`), eliminating bulk-maintenance timestamp blinding while preserving backward-compatible `activity` defaults.
4. **Tiered Strong-Prefix Secret & Public-Only PII 1:1 Guard Parity (`EXT-004` · Wave 3)**:
   - Extracted 18 zero-false-positive strong-prefix secret rules and 4 public-only PII rules (email with RFC 2606/6761/6762 placeholder allowlist, mainland mobile format, RFC1918 private IPv4 with sentence-boundary handling, and checksum-validated 18-digit resident ID) into `packages/gatekeeper/src/secret-pii-rules.ts` (`108L`) and zero-build mirror `scripts/guard-patterns.mjs` (`85L`), reducing `scripts/pre-push-guard.mjs` from `396L` to `297L`.
   - Enforced strong-prefix secrets across all visibilities and push modes, while restricting PII checks exclusively to `visibility === 'public'` writes (`confidentiality-gate.ts`, scanning `id`/`title`/`summary`/`tags`/`asset_refs`/`code_anchors`/`ext`/`body`) and `pre-push-guard` `public-repo` mode—preserving zero PII/hash false positives on `personal` and `employer` notes.
   - Locked 1:1 rule ID, regex source/flags, `hasUnsafeRegex()` ReDoS safety, and positive/negative test vector parity in `tests/tooling/governance-scripts.test.mjs`.
5. **L1 Search Hot-Path Acceleration & Compound-Identifier Precision (`EXT-007` + `DEF-039` · Wave 3)**:
   - Added bounded (256-entry) directory `mtimeMs` + short TTL + file-signature caching, bounded 64 KB prefix reads, and physical `rootDir` deduplication (eliminating duplicate bare/qualified alias slots while keeping distinct mount directories independent) to `packages/index-engine/src/tool-recommender.ts` (`282L`), eliminating repeated synchronous `readdirSync`/`statSync` calls during L1 search while preserving hot tool discovery.
   - Tightened full-table `instr()` fallback gating for 2-char CJK bigram FTS hits and added status/ring-independent `base`-score high-confidence tail cliff pruning with bilingual synonym preservation (`packages/index-engine/src/search-cutoff.ts`), cutting local 10,000-doc `SLA-4 P95` latency from `53.75 ms` (`v1.4.1`) to **`6.405 ms`** with zero regression on `EXT-003` accuracy.
   - Closed `DEF-039` by enforcing word-boundary multi-subword co-occurrence (`>= max(2, ceil(n/2))`) and single-char affix exact matching for single-token `camelCase`/`snake_case` compound identifiers (`search-cutoff.ts`, `search-scoring.ts`, `lexicon.ts`).
6. **Sandbox Unregistered `tool_id` Suggestions (`SBX-P3` · Wave 3)**:
   - Added bare-name Damerau-Levenshtein and monotonic tiered prefix/substring matching (`packages/runtime-exec/src/tool-suggestions.ts`) to append up to 3 closest registered `tool_id` hints to `PCOS_ERR_NOT_FOUND` messages without changing the error code or leaking unrelated mount-prefix peers.

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero third-party runtime dependencies or cross-layer edges added.
- **Anti-Monolith Ceiling**: All `packages/*/src/**`, `scripts/**`, and `kits/**` files remain `<= 400` physical lines (`0` warnings, `0` blocks under the `600`-line CI hard ceiling).
- **Physical DB Isolation & Zero New Tables**: `.pcos/palace.db` and `.pcos/telemetry.db` remain strictly separated with zero new SQLite tables or destructive migrations.
- **Strict 5-Tool Meta-MCP**: Exactly 5 orthogonal MCP tools preserved (`[strict-5-tool-mcp]`); all new `pcos_curate` fields are optional and backward-compatible.
- **100% Public-Repo Desensitization**: Verified across all 473 tracked files by `pre-push-guard` in `public-repo` mode.

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Build & Typecheck** | 11 `@pcos/*` packages + all package & root test tsconfigs (`1.5.0`) | **PASS** (`0` errors) | `npm.cmd run typecheck` |
| **Full Test Suite** | Batch 1 `246/246`, Batch 2 `81/84` (`3` env-gated live KB skips) = **`327/330` pass** | **PASS** (`0` failures) | `npm.cmd test` |
| **Local Windows 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 11837.5 ms`, `SLA-2 P95=3.822 ms`, `SLA-3 P50=5.251 ms / P95=12.353 ms / Max=22.001 ms`, `SLA-4 P50=4.269 ms / P95=6.405 ms / Max=7.994 ms`, `SLA-5 647t`, `SLA-6 P95=325.85 ms / 7960 chars`, `SLA-7 P95=47.765 ms / CLI=583.924 ms`) | **7/7 PASS** | `npm.cmd run bench` |
| **Recall Accuracy (`EXT-003`)** | 99-doc synthetic corpus, 12 OOV zero-overlap checks (`in_lexicon H1=0.9/H5=1/MRR=0.95/NDCG=0.9659/HB=1`, `oov_holdout 1/1/1/1/1`, `unanswerable FPR=0`, `dual_path_superseded 5/5`) | **4/4 PASS** | `npm.cmd run bench` |
| **Governance & Privacy Guards** | `check:limits` (`0 warnings, 0 blocks`), `pre-push-guard` (`473 files OK`, `48` self-test vectors), `check:commits` (`142 commits OK`), Markdown link & anchor audit (`114` files / `362` links `0` broken) | **PASS** | `check:limits`, `check:guard`, `check:commits` |
| **Independent Red-Team Audits** | Three separate read-only `turn-reviewer` Mode A cycles across Wave 1 (3 findings closed), Wave 2 (4 findings closed), and Wave 3 (9 findings closed & re-verified) | **3/3 PASS** | [`PLAN-0009`](../plans/PLAN-0009-cognitive-flywheel-and-recall-bench.md) §5 |
| **Remote CI Matrix** | `governance-gate`, `typecheck`, `test-matrix (ubuntu-latest)`, `test-matrix (windows-latest)`, `benchmark-gate` | **5/5 PASS** | Run `52112690021` |
| **Remote CI 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 5217.47 ms`, `SLA-2 P95=0.331 ms`, `SLA-3 P50=1.101 ms / P95=1.404 ms`, `SLA-4 P50=1.18 ms / P95=2.186 ms`, `SLA-5 649t`, `SLA-6 P95=48.331 ms / 7960 chars`, `SLA-7 P95=7.313 ms / CLI=19.739 ms`, `EXT-003 4/4 PASS`) | **7/7 + 4/4 PASS** | Run `52112690021` |
