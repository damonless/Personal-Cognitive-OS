---
id: pcos-comparisons
type: reference
title: How PalaceKernel Compares
status: active
updated: 2027-01-01
summary: Feature-by-feature comparison and architectural trade-offs of PalaceKernel v1.6.0 versus MemPalace, Mem0, Basic Memory, and Raw Vector RAG.
tags:
  - comparisons
  - architecture
  - benchmarks
  - portability
visibility: public
---

# How PalaceKernel Compares

> Offloaded reference from [`README.md`](../README.md). Product name is **PalaceKernel** (`pcos_*`, `.pcos/`, and `@pcos/*` remain as zero-breakage protocol prefixes). Verified metrics reflect [`v1.6.0`](releases/RELEASE-v1.6.0.md) CI Run `52764158213` (`ubuntu-latest`) and Windows [`v1.5.0`](releases/RELEASE-v1.5.0.md) local baseline (`benchmarks/claims-ssot.json`).

## Capability Matrix

| Capability | **PalaceKernel (`v1.6.0`)** | MemPalace | Mem0 | Basic Memory | Raw Vector RAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Source of Truth (30-Yr Portability)** | Plain Markdown + Core 6 YAML + Wikilinks (`palace.db` 100% disposable) | ChromaDB + SQLite rooms/drawers | Cloud / Vector + Graph DB | Plain Markdown + SQLite index | Chunked Vector DB |
| **Runtime npm Deps & API Keys** | **0 third-party npm deps · 0 API keys** (`node:sqlite` built-in) | Python + ChromaDB / embeddings | LLM + Embedding API keys required | Python + FastMCP + SQLite | Embedding model / API required |
| **Cold-Start Context Tax** | **`648t` measured (`<= 2,500t` hard cap)** via 5-tool `L0 -> L1 -> L2` | Medium (room/wing scoped) | Low–Medium (top-k memories) | Medium–High (tool & note growth) | High (raw chunk stuffing) |
| **Code Refactor Drift Detection** | **On-demand AST signature verification (`fresh` / `stale`)** | None | None | None | None (serves stale chunks) |
| **Write Gatekeeping & Numeric Fidelity** | **8-stage Gatekeeper + Gate 1.5 + comparator/threshold Fidelity Gate** | None | LLM extraction prompt | Schema validation only | None |
| **Employer / Personal Isolation & Purge** | **Orthogonal Ring 0–3 ceilings + 7-step zero-ghost `unmount --purge`** | Wing/room namespaces | User/agent metadata filters | Folder/project separation | Collection filter only |
| **Proactive Failure Recall (`PostToolUseFailure`)** | **Zero-daemon ~12 ms P95 at 10k docs** (`12.44 ms` Win CI / `11.95 ms` Win local, `<= 50 ms` cap, `ring-3` isolated; opt-in hook for Antigravity, 5-tool MCP on all 7 hosts) | None | None | None | None |
| **10,000-Doc Search Latency (P95)** | **`1.61 ms` (Linux CI `v1.6.0`) / `6.41 ms` (Windows `v1.5.0` baseline)** | Tens of ms *(estimated, not benchmarked)* | Network + LLM RTT *(estimated, not benchmarked)* | Tens of ms *(estimated, not benchmarked)* | Tens–hundreds of ms *(estimated, not benchmarked)* |

> **Estimate disclaimer**: Competitor latency entries (MemPalace, Mem0, Basic Memory, Raw Vector RAG) are **estimated (not benchmarked)** ranges inferred from architecture, not head-to-head runs. Only PalaceKernel figures come from reproducible benchmarks in [`benchmarks/claims-ssot.json`](../benchmarks/claims-ssot.json).

---

## Architectural Rationale by Differentiator

### 1. 30-Year Plain-Text Portability
Knowledge lives in Git-tracked Markdown files with Core 6 YAML (`id`, `type`, `title`, `status`, `updated`, `summary`) and standard wikilinks. Both `.pcos/palace.db` (disposable search index) and `.pcos/telemetry.db` (audit/undo log) stay isolated outside Markdown content. Delete `.pcos/palace.db` anytime and rebuild 10,000 documents cleanly from disk (`4,164.75 ms` Linux CI `v1.6.0` / `11,837.50 ms` Windows `v1.5.0` baseline).

### 2. Zero Runtime npm Dependencies & Zero API Keys
The 11-package `@pcos/*` microkernel runs exclusively on Node.js `>= 22.5` built-ins (`node:sqlite`, `node:test`, ESM). No native C++ builds, background daemons, vector databases, or external LLM/embedding keys are required for indexing, retrieval, or `reflect_brief` synthesis.

### 3. `648t` Cold-Start Context Tax (`<= 2,500t` Cap)
Meta-MCP freezes the tool surface at exactly 5 orthogonal tools (`pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`). Progressive disclosure loads `L0 Atlas -> L1 Summary/Peers -> L2 Section/Line Slice`, measuring **`648 tokens` (Linux CI `v1.6.0`)** and **`647 tokens` (Windows `v1.5.0` baseline)** at 10,000 documents.

### 4. On-Demand AST `fresh` / `stale` Drift Immunity
Code memories bind `code_anchors` (`repo_id`, `path`, `symbol`, `signature_hash`, optional `branch`) across C/C++, TypeScript/JavaScript, Python, and config files. When `pcos_inspect` reads a card, `@pcos/anchor-ast` re-checks live AST signatures on demand and flags refactored or deleted symbols as **`stale`** instead of serving obsolete root causes.

### 5. 8-Stage Gatekeeper & Mechanical Fidelity Gate
Every governed write passes an 8-stage pipeline before touching disk:
- **Gate 1.5 abstraction check** blocks point-bug logs and concrete part numbers from polluting reusable rules.
- **Mechanical Fidelity Gate** verifies numeric thresholds, comparators (`<`/`<=` vs `>`/`>=`), and `>= 2` non-hub peer links.
- **18 strong-prefix secret + 4 public-only PII rules** share 1:1 parity between runtime writes and `pre-push-guard`.
- **Sub-second rollback**: `pcos undo-pref` reverses preference edits and host sync (`10.38 ms` Linux CI `v1.6.0` / `47.77 ms` Windows `v1.5.0` baseline P95).

### 6. Orthogonal Ring 0–3 Ceilings & 7-Step `unmount --purge`
PalaceKernel separates **Ring 0** Personal Core (`10-Self`), **Ring 1** Domain Kits, **Ring 2** Domain / Employer Packs, and **Ring 3** Workspace physical mirrors (zero cross-root symlinks on Windows). Confidentiality ceilings block employer-to-personal/public leakage. When leaving a client or employer repository, `pcos unmount --purge` executes a 7-step FK-ordered purge across `.pcos/palace.db`, `.pcos/telemetry.db`, `.pcos/trash`, and synced AI host blocks.

### 7. 10,000-Doc P95 Latency & Anti-Overfitting Recall
Dual-FTS5 (`unicode61` + `trigram`), CJK bigrams, compound-identifier splitting, and high-confidence cliff pruning keep search deterministic and fast — **never conflate platform numbers**:

| Metric (10,000 Docs / 44,950 Edges) | Linux CI (`ubuntu-latest`, `v1.6.0`) | Windows Local (`v1.5.0` baseline) |
| :--- | :---: | :---: |
| **`SLA-4` Search P95** (`<= 100 ms`) | **`1.61 ms`** (`1.613 ms`) | **`6.41 ms`** (`6.405 ms`) |
| **`v1.4.1` `SLA-4` Search P95** (historical baseline) | `39.28 ms` (`39.275 ms`) | `53.75 ms` |
| **`SLA-2` Lazy Change Probe P95** (`< 5 ms`) | **`0.20 ms`** (`0.204 ms`) | **`3.82 ms`** (`3.822 ms`) |
| **`AC-27` `PostToolUseFailure` Recall P95** (`<= 50 ms`, `v1.6.0`) | — | **`12.44 ms`** (Win CI) / **`11.95 ms`** (Win local) |

Full `SLA-1`–`SLA-7` tables and `EXT-003` zero-lexicon-overlap recall proofs (`99` synthetic docs: `oov_holdout n=12 Hit@1 = 1.00`, `in_lexicon n=10 Hit@1 = 0.90`, `unanswerable n=8 FPR = 0.00`, `dual_path_superseded n=5 5/5 PASS`) live in [`../benchmarks/README.md`](../benchmarks/README.md). Reproduce in `< 2.5 s` with `node benchmarks/run-sla-benchmarks.mjs --accuracy-only`.

---

## When Another Tool Fits Better

- **Managed cloud multi-tenant memory**: Pick a hosted API service (such as Mem0) when you want managed SaaS storage without local Git or filesystem access.
- **Fuzzy semantic search over unstructured transcripts**: Pick a vector database or RAG pipeline when your corpus lacks structured terminology and you accept embedding API costs plus rebuild latency.
- **Pure Markdown note-taking without governance**: Pick Basic Memory or plain Obsidian if you do not need AST drift checks, 8-stage write gates, or Ring 0–3 confidentiality isolation.

## Related Docs

- [`../README.md`](../README.md) — Storefront overview & 60-second `npx` quickstart
- [`INSTALL.md`](INSTALL.md) — From-source build, offline tarball & four-layer ecosystem setup
- [`../benchmarks/README.md`](../benchmarks/README.md) — Full `v1.6.0` SLA & `EXT-003` recall benchmarks
- [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) — 11-package DAG, DB split & Ring 0–3 architecture
