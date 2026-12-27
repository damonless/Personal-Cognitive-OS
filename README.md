# PalaceKernel — Personal Cognitive OS

**Local-first, plain-text lifelong memory palace, AST-anchored code memory, and zero-dependency 5-tool Meta-MCP microkernel — built for 10–30 year portability across AI coding agents.**

[![PCOS CI](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml/badge.svg)](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-v1.5.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen)
![Dependencies](https://img.shields.io/badge/runtime%20deps-0-success)
![Meta-MCP](https://img.shields.io/badge/Meta--MCP-5%20tools%20%E2%89%A42500t-blueviolet)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**English** | [**简体中文**](README.zh-CN.md)

> **Production Dogfooding**: Battle-tested daily by [@damonless](https://github.com/damonless) across **10 firmware & AI engineering repositories**, **536 knowledge cards**, **352 immutable cold binary assets**, and **1,078+ real MCP retrievals** — with **0 third-party runtime npm dependencies**, **0 background daemons**, and **0 external embedding or LLM API keys**.

---

## Why PalaceKernel?

Most AI memory tools force an artificial choice: either dump chat transcripts into an opaque vector database that rots whenever code refactors, or inject thousands of lines of static Markdown into every prompt until your context window collapses.

**PalaceKernel** (`@pcos/*`) treats personal and engineering cognition like an operating system kernel:

1. **Sub-3ms 10,000-Doc Dual-FTS5 + CJK Retrieval (`0` Vector DB / `0` API Keys)**
   - Built strictly on Node.js `>= 22.5` native `node:sqlite` (`unicode61` + `trigram` FTS5 + CJK bigrams + compound-identifier splitting + high-confidence cliff pruning).
   - **Verified `v1.5.0` 10,000-doc / 44,950-edge North Star SLA**: **`2.19 ms` P95** (`1.18 ms` P50) L1 search on Linux CI and **`6.41 ms` P95** (`4.27 ms` P50) on Windows; **`0.33 ms` P95** Linux / **`3.82 ms` P95** Windows lazy change probe (`< 5 ms` SLA, zero daemon).
2. **Anti-Overfitting Bilingual Recall Proof (`EXT-003` Zero-Lexicon-Overlap Gate)**
   - CI enforces `assertZeroLexiconOverlap` so out-of-vocabulary holdout queries share **zero** lexical, stem, CJK substring, or pattern-expansion overlap with the built-in thesaurus:
     - `oov_holdout` (12 zero-overlap queries): **`Hit@1 = 1.00` · `Hit@5 = 1.00` · `MRR@5 = 1.00` · `NDCG@5 = 1.00` · `Hit@Budget = 1.00`**
     - `in_lexicon`: **`Hit@1 = 0.90` · `Hit@5 = 1.00` · `MRR@5 = 0.95` · `NDCG@5 = 0.97` · `Hit@Budget = 1.00`**
     - `unanswerable` queries: **`FPR = 0.00`** · `dual_path_superseded`: **`5/5 PASS`**
3. **AST-Anchored Code Memory (`stale` Drift Immunity)**
   - Code memories bind `code_anchors` (`repo_id`, `path`, `symbol`, `signature_hash`, optional `branch`) across C/C++, TypeScript/JavaScript, Python, and config files.
   - When `pcos_inspect` loads a card, `@pcos/anchor-ast` verifies live AST signatures on demand — refactored or deleted functions automatically flag as **`stale`** instead of misleading your agent with obsolete root causes.
4. **Strict 5-Tool Meta-MCP (`<= 2,500t` Cold-Start Cap) & `--self-test` Micro-Tool Sandbox**
   - Exposes exactly **5 orthogonal MCP tools** (`pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`) using `L0 Atlas -> L1 Summary/Peers -> L2 Section/Line Slice` progressive disclosure (`649 tokens` measured cold start at 10,000 docs).
   - `pcos_run` executes Ring 1 kit tools and palace `90-Capabilities/tools` inside a realpath-contained subprocess sandbox requiring `--self-test` verification and stripping ambient secret env vars.
5. **Zero-API-Key Cognitive Flywheel (`reflect_brief`) & Mechanical Fidelity Gate**
   - `pcos_curate(action: "reflect_brief")` compiles unwoven `ring-3` bug clusters, `ring-2` grounding gaps, drift/overlap `supersede` candidates, and `.pcos/telemetry.db` zero-hit blindspots in `< 1,500 tokens` with **zero background LLM calls** — letting your active coding agent synthesize knowledge safely.
   - Every mutation passes an **8-stage Gatekeeper**: Gate 1.5 abstraction check (blocks point-bug logs or concrete part numbers from polluting reusable rules), **Mechanical Fidelity Gate** (verifies numeric thresholds, comparators `<`/`<=` vs `>`/`>=`, and `>= 2` non-hub peer links), **18 strong-prefix secret + 4 public-only PII rules**, and `< 1s` `pcos undo-pref` rollback.
6. **Orthogonal Ring 0–3 Confidentiality Isolation & 7-Step Zero-Ghost `unmount --purge`**
   - Cleanly separates **Ring 0** Personal Core (`10-Self` lifelong preferences), **Ring 1** Domain Kits, **Ring 2** Domain / Employer Packs (enforcing confidentiality ceilings that block employer-to-personal/public writes and external federated CLI calls), and **Ring 3** Workspace physical mirrors (zero cross-root symlinks on Windows).
   - Rolling off a client or employer repository? `pcos unmount --purge` executes a **7-step FK-ordered zero-ghost purge** across `.pcos/palace.db`, `.pcos/telemetry.db`, `.pcos/trash`, and synced AI host blocks.

---

## How PalaceKernel Compares

| Capability | **PalaceKernel (`v1.5.0`)** | MemPalace | Mem0 | Basic Memory | Raw Vector RAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Source of Truth (30-Yr Portability)** | Plain Markdown + Core 6 YAML + Wikilinks (`palace.db` 100% disposable) | ChromaDB + SQLite rooms/drawers | Cloud / Vector + Graph DB | Plain Markdown + SQLite index | Chunked Vector DB |
| **Runtime npm Deps & API Keys** | **0 third-party npm deps · 0 API keys** (`node:sqlite` built-in) | Python + ChromaDB / embeddings | LLM + Embedding API keys required | Python + FastMCP + SQLite | Embedding model / API required |
| **Cold-Start Context Tax** | **`649t` measured (`<= 2,500t` hard cap)** via 5-tool `L0 -> L1 -> L2` | Medium (room/wing scoped) | Low–Medium (top-k memories) | Medium–High (tool & note growth) | High (raw chunk stuffing) |
| **Code Refactor Drift Detection** | **On-demand AST signature verification (`fresh` / `stale`)** | None | None | None | None (serves stale chunks) |
| **Write Gatekeeping & Numeric Fidelity** | **8-stage Gatekeeper + Gate 1.5 + comparator/threshold Fidelity Gate** | None | LLM extraction prompt | Schema validation only | None |
| **Employer / Personal Isolation & Purge** | **Orthogonal Ring 0–3 ceilings + 7-step zero-ghost `unmount --purge`** | Wing/room namespaces | User/agent metadata filters | Folder/project separation | Collection filter only |
| **10,000-Doc Search Latency (P95)** | **`2.19 ms` (Linux CI) / `6.41 ms` (Windows)** | Tens of ms (vector ANN) | Network + LLM RTT | Tens of ms (FTS) | Tens to hundreds of ms |

---

## Quickstart (60 Seconds)

### Option A: Zero-Clone Quickstart via `npx` (`palacekernel`)

Requires **Node.js `>= 22.5`** (uses built-in `node:sqlite` — zero native C++ compilation or Python setup needed for the core microkernel):

```bash
# 1. Initialize a 13-zone plain-text Memory Palace + 8-zone Cold Assets Vault
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets

# 2. Verify schema, mounts, and palace health score
npx -y palacekernel doctor --palace ./my-palace

# 3. Search L0 Atlas / L1 index from the terminal
npx -y palacekernel search --palace ./my-palace --level L0
```

Connect your AI coding host (**Claude Code**, **Claude Desktop**, **Cursor**, **Windsurf**, **Antigravity**, or **Codex**) to the 5-tool stdio Meta-MCP server:

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "npx",
      "args": [
        "-y",
        "palacekernel",
        "mcp",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

> **Offline / Local Tarball Note**: If installing from source or before public registry sync, run `npm run build && npm run pack:bundle` in a cloned checkout to produce the self-contained zero-dependency `.pcos/dist-npm/palacekernel-1.5.0.tgz` bundle (`npm install -g ./.pcos/dist-npm/palacekernel-1.5.0.tgz`).

---

### Option B: From-Source Build & Full Four-Layer Ecosystem (Obsidian + Cataloging Workbench)

Keep your personal memory palace (`../my-palace`) and immutable cold assets vault (`../my-assets`) as **sibling directories outside** this OS engine repository:

```bash
# 1. Clone, build, and verify the 11-package zero-dependency microkernel
git clone https://github.com/damonless/Personal-Cognitive-OS.git
cd Personal-Cognitive-OS
npm ci
npm run build
npm test

# 2. Initialize sibling Memory Palace & Cold Assets Vault
node packages/cli/dist/bin.js init --dir ../my-palace --assets-root ../my-assets
node scripts/init-assets-vault.mjs --target ../my-assets --verify
node packages/cli/dist/bin.js doctor --palace ../my-palace

# 3. (Optional) Apply Obsidian Workbench presets, Bases, Canvas & CSS snippets
# Preview first with --dry-run, then omit --dry-run to apply
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace ../my-palace --dry-run
node integrations/obsidian/scripts/install-obsidian-skills.mjs --dry-run

# 4. (Optional) Set up Python L1/L2/L3 Cataloging Workbench for PDFs / Sheets / CAD
cd integrations/cataloging-workbench
uv sync
uv run pcos-catalog scan --assets ../../../my-assets
uv run pcos-catalog catalog <file> --assets ../../../my-assets --palace ../../../my-palace --dry-run
```

For direct from-source MCP registration without `npx`:

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "node",
      "args": [
        "/absolute/path/to/Personal-Cognitive-OS/packages/mcp-server/dist/cli-entry.js",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

---

## Four-Layer Ecosystem Architecture

PalaceKernel decouples human Markdown notes, deterministic AI governance, heterogeneous file cataloging, and binary cold originals into four contract-bound layers:

```mermaid
flowchart TD
    subgraph L1["Layer 1: Human & AI Surfaces"]
        OBS["Obsidian Workbench (Bases / Canvas / Properties / CSS + 4 locked plugins)"]
        AI["AI Coding Host (5-Tool Meta-MCP pcos_* + CLI palacekernel / pcos)"]
    end

    subgraph L2["Layer 2: Zero-Dependency Cognitive Microkernel"]
        KERNEL["PalaceKernel @pcos/* (11-package 5-layer 29-edge DAG)"]
        DBS["Physical DB Split (.pcos/palace.db rebuildable vs .pcos/telemetry.db audit & <1s undo)"]
        KERNEL --- DBS
    end

    subgraph L3["Layer 3: Memory Palace & Cataloging Workbench"]
        PALACE["Memory Palace (${PALACE_ROOT} plain-text Git, Orthogonal Ring 0-3, 13 zones, Core 6)"]
        WB["Cataloging Workbench (integrations/cataloging-workbench/ L1 CPU / L2 multimodal / L3 heavy-ocr)"]
    end

    subgraph L4["Layer 4: Immutable Cold Assets Vault"]
        ASSETS["${ASSETS_ROOT} (outside Git, 8 semantic zones, manifest.yaml SHA-256 lock-on-ingest)"]
    end

    OBS <-->|"Markdown / Core 6 YAML / Wikilinks"| PALACE
    AI <-->|"5-Tool Meta-MCP / CLI"| KERNEL
    KERNEL <-->|"Multi-mount / Dual-FTS5 / 8-Stage Gatekeeper / AST"| PALACE
    KERNEL -.->|"AssetProvider existence verify"| ASSETS
    WB -->|"SHA-256 lock-on-ingest"| ASSETS
    WB -->|"pcos ingest 4-line slip + fact_ledger"| KERNEL
    AI -.->|"L2 on-demand multimodal read"| ASSETS
    PALACE -.->|"local://${ASSETS_ROOT}/... refs"| ASSETS
```

### The 5 Orthogonal Meta-MCP Tools

| MCP Tool | Role | Key Guarantees |
| :--- | :--- | :--- |
| **`pcos_search`** | `L0` Atlas & `L1` hybrid retrieval | Dual-FTS5 (`unicode61` + `trigram`), CJK bigrams, Ring 0–3 filtering, `peers.cases` folding, tool recommendations, `<= 2,500t` cold-start cap |
| **`pcos_inspect`** | `L2` section / line slice reader | Heading or `line_range` slicing, SHA-256 optimistic lock token, on-demand `@pcos/anchor-ast` `fresh`/`stale` code anchor verification, `resolved_assets` |
| **`pcos_run`** | Verified micro-tool sandbox | Runs Ring 1 kit tools & palace `90-Capabilities/tools` with mandatory `--self-test`, realpath containment, env secret stripping, and `tool_id` typo hints |
| **`pcos_propose`** | Channel-routed governed writes | Routes `verified_code_memory`, `explicit_preference` (`<1s` host sync & undo), `ai_distilled` (`05-Inbox/` quarantine), and atomic `operations[]` batches through the 8-stage Gatekeeper & Fidelity Gate |
| **`pcos_curate`** | Lifecycle, audits & `reflect_brief` | Read-only `<1,500t` `reflect_brief` flywheel, recall-only decay audits, health scoring, conflict resolution, and `expected_sha256`-locked promotions/supersessions |

---

## Verified `v1.5.0` Benchmarks (10,000 Docs / 44,950 Edges)

Reproduce locally anytime with `npm run build && npm run bench` (all synthetic corpora generate in `os.tmpdir()` with zero repo pollution):

| SLA Metric | Target Threshold | Linux CI (`ubuntu-latest`) | Windows Local | Status |
| :--- | :--- | :---: | :---: | :---: |
| **`SLA-1`** Cold full rebuild of 10,000 docs (`.pcos/palace.db`) | `< 15,000 ms` | `5,217.47 ms` | `11,837.50 ms` | **PASS** |
| **`SLA-2`** Zero-daemon lazy change & incoming probe (P95) | `< 5.00 ms` | **`0.33 ms`** | **`3.82 ms`** | **PASS** |
| **`SLA-3`** Single-file incremental upsert + edge resolution (P95) | `<= 50.00 ms` | **`1.40 ms`** | **`12.35 ms`** | **PASS** |
| **`SLA-4`** Dual-FTS5 + CJK + bilingual L1 search at 10k docs (P95) | `<= 100.00 ms` | **`2.19 ms`** | **`6.41 ms`** | **PASS** |
| **`SLA-5`** Cold-start `L0 Atlas + first L1 search` context budget | `<= 2,500 tokens` | **`649 tokens`** | **`647 tokens`** | **PASS** |
| **`SLA-6`** `git-context.mjs --brief` on 305-commit history (P95) | `<= 1,000 ms` & `<= 8,000 chars` | `48.33 ms` (`7,960c`) | `325.85 ms` (`7,960c`) | **PASS** |
| **`SLA-7`** `pcos undo-pref` preference rollback + host sync (P95) | `<= 1,000 ms` | **`7.31 ms`** | **`47.77 ms`** | **PASS** |

---

## External Dependencies by Layer

| Layer | Component | Runtime & Packaging | Policy |
| :--- | :--- | :--- | :--- |
| **Layer A** | Core Microkernel (`packages/*` / `palacekernel`) | Node `>= 22.5` ESM (`node:sqlite`, `node:test`) | **0 third-party runtime npm dependencies** (`typescript` & `@types/node` are dev-only). |
| **Layer B** | Obsidian Workbench (`integrations/obsidian/`) | Obsidian `v1.15.1` + 4 locked community plugins | Optional human GUI surface (`Bases`, `Canvas`, `Properties`, `CSS Snippets`, `dataview`, `obsidian-git`, `omnisearch`, `templater-obsidian`). |
| **Layer C** | Cataloging Workbench (`integrations/cataloging-workbench/`) | Python `>=3.11,<3.14`, `uv` + `uv.lock` | Optional heterogeneous intake: L1 pure-CPU (`markitdown`, `pymupdf`, `pdfplumber`, `openpyxl`, `xlrd`, CAD parser); L2 host multimodal `read_file`; L3 optional `heavy-ocr` (`docling`, `mineru`). |

---

## Repository Layout & Documentation Navigation

```text
Personal-Cognitive-OS/
├── README.md                    # English project storefront (PalaceKernel)
├── README.zh-CN.md              # Simplified Chinese project storefront
├── LICENSE                      # MIT License
├── CONTRIBUTING.md              # Contributor workflow, DAG, privacy & verification gates
├── AGENTS.md                    # Agent-Native cold-start & commit protocol
├── docs/                        # Top-down PRD, architecture, UX, standards, plans & ADRs
├── schemas/                     # Cross-language JSON Schemas (Core 6, mounts, MCP, commits)
├── packages/                    # 11-package 5-layer 29-edge zero-runtime-dep microkernel
├── kits/                        # Ring 1 domain kits (software, firmware, research, QA)
├── palace-template/             # Standard 13-zone Ring 0 memory palace skeleton
├── assets-template/             # Standard 8-zone immutable cold assets vault skeleton
├── integrations/                # Optional surfaces (obsidian/, cataloging-workbench/)
├── tests/                       # Unit, integration, E2E & standalone bundle smoke tests
├── benchmarks/                  # 10k-doc SLA & EXT-003 zero-overlap recall benchmarks
└── scripts/                     # Zero-dep governance, vault init & npm bundle packager
```

| Area | Document | Purpose |
| :--- | :--- | :--- |
| **Roadmap** | [`docs/README.md`](docs/README.md) | Top-down doc index, 7 document classes & frozen glossary |
| **Ecosystem** | [`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) | Four-layer ecosystem blueprint & replaceability matrix |
| **Product & Arch** | [`docs/01-PRD.md`](docs/01-PRD.md) · [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) | Frozen PRD (`v1.4`), 11-package DAG, DB split & orthogonal rings |
| **UX & Standards** | [`docs/03-UX-INTERACTION.md`](docs/03-UX-INTERACTION.md) · [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md) | Dual-surface UX, 15 scopes, 600L ceiling & CI gates |
| **QA & Releases** | [`docs/06-TEST-AND-ACCEPTANCE.md`](docs/06-TEST-AND-ACCEPTANCE.md) · [`docs/08-RELEASE-V1-ACCEPTANCE.md`](docs/08-RELEASE-V1-ACCEPTANCE.md) · [`docs/releases/RELEASE-v1.5.0.md`](docs/releases/RELEASE-v1.5.0.md) | `AC-01`–`AC-24` matrix, 10k-doc SLA & `v1.5.0` verification report |
| **Plans & ADRs** | [`docs/plans/README.md`](docs/plans/README.md) · [`docs/adr/README.md`](docs/adr/README.md) · [`schemas/README.md`](schemas/README.md) | Traceable `PLAN-0001`–`PLAN-0010` ledger, ADRs & JSON Schemas |
| **Kernel & Kits** | [`packages/README.md`](packages/README.md) · [`kits/README.md`](kits/README.md) | 11 `@pcos/*` packages & 4 Ring 1 domain kits |
| **Templates** | [`palace-template/README.md`](palace-template/README.md) · [`assets-template/README.md`](assets-template/README.md) | Ring 0 palace skeleton (13 zones) & cold assets vault (8 zones) |
| **Integrations** | [`integrations/README.md`](integrations/README.md) · [`integrations/obsidian/README.md`](integrations/obsidian/README.md) · [`integrations/cataloging-workbench/README.md`](integrations/cataloging-workbench/README.md) | Obsidian presets/skills & L1/L2/L3 cataloging workbench |
| **Benchmarks & Rules** | [`benchmarks/README.md`](benchmarks/README.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`AGENTS.md`](AGENTS.md) · [`LICENSE`](LICENSE) | North Star benchmarks, contributor guide, agent rules & MIT license |

---

## Credits & License

Designed and maintained by **[@damonless](https://github.com/damonless)**. Released under the [MIT License](LICENSE).
