# Personal Cognitive OS (PCOS)

**Plain-text lifelong memory palace, zero-dependency cognitive microkernel, and pluggable domain kits—decoupled for 10–30 year portability.**

[![PCOS CI](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml/badge.svg)](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-v1.5.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

---

## 1. Four-Layer Ecosystem Architecture

PCOS separates human knowledge, AI orchestration, heterogeneous document cataloging, and binary cold assets into four contract-bound layers:

```mermaid
flowchart TD
    subgraph L1["Layer 1: Human & AI Surfaces"]
        OBS["Obsidian Workbench (4 locked plugins + Bases / Canvas / Properties / CSS Snippets)"]
        AI["AI Host (5-Tool Meta-MCP pcos_* + CLI pcos)"]
    end

    subgraph L2["Layer 2: Zero-Dependency Cognitive Microkernel"]
        KERNEL["@pcos/* (11-package 5-layer 29-edge DAG)"]
        DBS["Physical DB Split (.pcos/palace.db vs .pcos/telemetry.db)"]
        KERNEL --- DBS
    end

    subgraph L3["Layer 3: Memory Palace & Cataloging Workbench"]
        PALACE["Memory Palace (${PALACE_ROOT} Git plain text, Ring 0-3, 13 visible zones, Core 6)"]
        WB["Cataloging Workbench (integrations/cataloging-workbench/ L1 CPU / L2 multimodal / L3 optional heavy-ocr)"]
    end

    subgraph L4["Layer 4: Immutable Cold Assets Vault"]
        ASSETS["${ASSETS_ROOT} (sibling dir outside Git, 8 semantic zones, manifest.yaml SHA-256 lock-on-ingest)"]
    end

    OBS <-->|"Markdown / Core 6 YAML / Wikilinks"| PALACE
    AI <-->|"pcos_* MCP / pcos CLI"| KERNEL
    KERNEL <-->|"Multi-mount / FTS5 / Gatekeeper / AST"| PALACE
    KERNEL -.->|"AssetProvider existence verify"| ASSETS
    WB -->|"SHA-256 lock-on-ingest"| ASSETS
    WB -->|"pcos ingest 4-line slip"| KERNEL
    AI -.->|"L2 native multimodal read_file"| ASSETS
    PALACE -.->|"local://${ASSETS_ROOT}/... refs"| ASSETS
```

---

## 2. Core Design Philosophy

| Pillar | Architecture Invariant | Practical Guarantee |
| :--- | :--- | :--- |
| **10–30 Year Plain-Text Portability** | Markdown + Core 6 YAML (`id`, `type`, `title`, `status`, `updated`, `summary`) + Visible Layout | Zero dot-dir knowledge lock-in; any text editor or future AI model reads your palace directly. |
| **Physical DB Isolation** | `.pcos/palace.db` (100% rebuildable index) vs `.pcos/telemetry.db` (audit log & `<1s` undo) | Delete `palace.db` anytime and rebuild from Markdown without losing preferences or audit state. |
| **Ring 0–3 Privacy & Authority Isolation** | Ring 0 Personal Core / Ring 1 Kits / Pluggable Ring 2 Packs / Ring 3 Workspace physical mirror | Keeps personal memory clean from employer/client packs; zero cross-root symlinks on Windows. |
| **Zero Context Tax** | `L0 Atlas -> L1 MOC/Summary -> L2 section/line slice` | `<= 2,500 tokens` at 10k docs, `<5ms` lazy probe, `<= 100ms` P95 dual FTS5 + CJK search. |

---

## 3. 5-Minute End-to-End Quickstart

### Step 1: Clone & Build

```powershell
git clone https://github.com/damonless/Personal-Cognitive-OS.git
cd Personal-Cognitive-OS

# On Windows PowerShell, use npm.cmd if ExecutionPolicy blocks npm.ps1
npm ci
npm run build
npm test
```

### Step 2: Initialize Memory Palace & Cold Assets Vault

Keep your palace (`${PALACE_ROOT}`) and cold assets vault (`${ASSETS_ROOT}`) as sibling directories outside this OS repository:

```powershell
node packages/cli/dist/bin.js init --dir ../my-palace --assets-root ../my-assets
node scripts/init-assets-vault.mjs --target ../my-assets --vault-id my-assets
node scripts/init-assets-vault.mjs --target ../my-assets --verify
node packages/cli/dist/bin.js doctor --palace ../my-palace
```

### Step 3: Apply Obsidian Workbench Preset & External Skills

```powershell
# Preview first, then remove --dry-run to write .obsidian presets, Bases, Canvas, and CSS snippets
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace ../my-palace --dry-run

# Preview SHA-pinned external Obsidian skills, then remove --dry-run to install
node integrations/obsidian/scripts/install-obsidian-skills.mjs --dry-run
```

### Step 4: Set Up Cataloging Workbench (L1 / L2 / L3)

```powershell
cd integrations/cataloging-workbench

# L1 lightweight CPU environment (fallback: python -m venv .venv && pip install -e .)
# Optional L3 GPU/OCR profile: uv sync --extra heavy-ocr (PyPI mirrors in .env.example)
uv sync

# Scan 00-Intake and preview cataloging before locking assets or writing cards
pcos-catalog scan --assets ../../my-assets
pcos-catalog catalog <file> --assets ../../my-assets --palace ../../my-palace --dry-run
```

### Step 5: Connect AI Host via 5-Tool Meta-MCP

Register the stdio MCP server in your AI client to expose `pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, and `pcos_curate`:

```json
{
  "mcpServers": {
    "pcos": {
      "command": "node",
      "args": [
        "<PCOS_REPO_ROOT>/packages/mcp-server/dist/cli-entry.js",
        "--palace",
        "<PALACE_ROOT>"
      ]
    }
  }
}
```

---

## 4. External Dependencies Layered Table

| Layer | Component | Runtime & Packaging | Included Capabilities / Policy |
| :--- | :--- | :--- | :--- |
| **Layer A** | Core Microkernel (`packages/*`) | Node `>= 22.5` ESM (`node:sqlite`, `node:test`) | **0 third-party runtime npm deps** (`typescript` and `@types/node` are dev-only). |
| **Layer B** | Obsidian Workbench (`integrations/obsidian/`) | Obsidian `v1.15.1` native + 4 locked community plugins | Native `Bases`, `Canvas`, `Properties`, `Bookmarks`, `CSS Snippets`; locked plugins `dataview`, `obsidian-git`, `omnisearch`, `templater-obsidian`; 3 SHA-pinned skills packs (`obsidian-official`, `axton-obsidian-visual`, `obsidian-plugin-skills`); disables 3 conflicting core plugins (`templates`, `sync`, `daily-notes`). |
| **Layer C** | Cataloging Workbench (`integrations/cataloging-workbench/`) | Python `>=3.11,<3.14`, `uv` + `uv.lock` (or `venv` + `pip`, mirrors in `.env.example`) | L1 pure-CPU (`markitdown`, `pymupdf`, `pdfplumber`, `openpyxl`, `xlrd`, CAD text parser); L2 AI host native multimodal `read_file`; L3 optional `heavy-ocr` profile (`docling`, `mineru`, excluded by default). |

---

## 5. Repository Layout & Complete Documentation Navigation

```text
Personal-Cognitive-OS/
├── README.md                    # Public project doorfront
├── LICENSE                      # MIT License
├── CONTRIBUTING.md              # Contributor workflow, DAG, privacy & verification gates
├── AGENTS.md                    # Agent-Native cold-start & commit protocol
├── docs/                        # Top-down PRD, architecture, UX, standards, plans & ADRs
├── schemas/                     # Cross-language JSON Schemas (Core 6, mounts, MCP, commits)
├── packages/                    # 11-package 5-layer 29-edge zero-runtime-dep microkernel
├── kits/                        # Ring 1 domain kits (software, firmware, research, QA)
├── palace-template/             # Standard 13-zone Ring 0 memory palace skeleton
├── assets-template/             # Standard 8-zone immutable cold assets vault skeleton
├── integrations/                # Ecosystem surfaces (obsidian/, cataloging-workbench/)
├── tests/                       # Cross-package integration, E2E & tooling guard suites
├── benchmarks/                  # 10k-doc SLA & token-budget benchmark suite
└── scripts/                     # Zero-dep governance & vault initialization scripts
```

| Area | Document | Purpose |
| :--- | :--- | :--- |
| **Roadmap** | [`docs/README.md`](docs/README.md) | Top-down doc index, 7 document classes & frozen glossary |
| **Ecosystem** | [`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) | Four-layer ecosystem blueprint & replaceability matrix |
| **Product & Arch** | [`docs/01-PRD.md`](docs/01-PRD.md) · [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) | Frozen PRD (`v1.4`), 11-package DAG, DB split & multi-mount |
| **UX & Standards** | [`docs/03-UX-INTERACTION.md`](docs/03-UX-INTERACTION.md) · [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md) | Dual-surface UX, 15 scopes, 600L ceiling & CI gates |
| **QA & Release** | [`docs/06-TEST-AND-ACCEPTANCE.md`](docs/06-TEST-AND-ACCEPTANCE.md) · [`docs/08-RELEASE-V1-ACCEPTANCE.md`](docs/08-RELEASE-V1-ACCEPTANCE.md) · [`docs/releases/RELEASE-v1.5.0.md`](docs/releases/RELEASE-v1.5.0.md) | `AC-01`–`AC-24` matrix, golden regression, `v1.0.0` SLA & `v1.5.0` release reports |
| **Plans & Schemas** | [`docs/plans/README.md`](docs/plans/README.md) · [`schemas/README.md`](schemas/README.md) | Traceable change-plan ledger & JSON Schema registry |
| **Kernel & Kits** | [`packages/README.md`](packages/README.md) · [`kits/README.md`](kits/README.md) | 11 `@pcos/*` package inventory & Ring 1 domain kits |
| **Templates** | [`palace-template/README.md`](palace-template/README.md) · [`assets-template/README.md`](assets-template/README.md) | Ring 0 palace skeleton (13 zones) & cold assets vault (8 zones) |
| **Integrations** | [`integrations/README.md`](integrations/README.md) · [`integrations/obsidian/README.md`](integrations/obsidian/README.md) · [`integrations/cataloging-workbench/README.md`](integrations/cataloging-workbench/README.md) | Obsidian presets/skills & L1/L2/L3 cataloging workbench |
| **Benchmarks & Rules** | [`benchmarks/README.md`](benchmarks/README.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`AGENTS.md`](AGENTS.md) · [`LICENSE`](LICENSE) | North Star benchmarks, contributor guide, agent rules & MIT license |
