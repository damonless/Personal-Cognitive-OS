<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.svg" />
    <img src="docs/assets/wordmark-light.svg" alt="PalaceKernel" height="44" />
  </picture>
</p>

<p align="center">
  <strong>Local-first, plain-text cognitive microkernel for AI coding hosts.</strong><br />
  0 runtime deps · 0 API keys · AST-anchored code memory · 5-tool Meta-MCP
</p>

<p align="center">
  <a href="https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/damonless/Personal-Cognitive-OS/ci.yml?style=flat-square&label=CI&color=6a997c&labelColor=1c1b18" alt="CI" /></a>
  <img src="https://img.shields.io/badge/release-v1.5.0-2b2925?style=flat-square&labelColor=1c1b18" alt="v1.5.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-2b2925?style=flat-square&labelColor=1c1b18" alt="Node >=22.5" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b2925?style=flat-square&labelColor=1c1b18" alt="MIT" /></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="docs/COMPARISONS.md">Comparisons</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/assets/palacekernel-hero-10s.gif" alt="PalaceKernel v1.5.0 live AST drift detection and sub-3ms retrieval" width="760" />
  <br />
  <sub><em>Dogfooded daily by <a href="https://github.com/damonless">@damonless</a> across 10 repos · 536 cards · 352 cold assets · 1,078+ real MCP retrievals.</em></sub>
</p>

---

## Why PalaceKernel?

AI memory tools either rot inside opaque vector databases when code refactors, or flood prompts with static Markdown. PalaceKernel keeps plain Markdown as your 10–30 year source of truth and runs deterministic indexing, drift checks, and write gates on Node's built-in `node:sqlite`.

| Capability | What it gives your coding agent |
| :--- | :--- |
| **Sub-3 ms Dual-FTS5 + CJK** | `unicode61` + `trigram` + bigram search across 10k docs with zero vector DB. |
| **AST Drift Immunity** | Live `@pcos/anchor-ast` verification flags refactored code memories as `stale`. |
| **5-Tool Meta-MCP (`≤ 2,500t`)** | `L0 → L1 → L2` progressive disclosure (`649t` cold start) + `--self-test` sandbox. |
| **8-Stage Gatekeeper & Flywheel** | Zero-API `reflect_brief`, Gate 1.5, threshold Fidelity Gate, 18 secret + 4 PII rules, `<1s` undo. |
| **Ring 0–3 Isolation & Purge** | Separates personal vs. employer memory with 7-step zero-ghost `unmount --purge`. |

---

## Quickstart

Requires **Node.js `>= 22.5`** (zero native builds, zero third-party runtime npm dependencies):

```bash
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets
npx -y palacekernel doctor --palace ./my-palace
npx -y palacekernel search --palace ./my-palace --level L0
```

Connect **Claude Code**, **Claude Desktop**, **Cursor**, **Windsurf**, **Antigravity**, or **Codex**:

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "npx",
      "args": ["-y", "palacekernel", "mcp", "--palace", "/absolute/path/to/my-palace"]
    }
  }
}
```

> Need a from-source build, offline `.tgz` bundle, optional Obsidian presets, or the Python L1/L2/L3 cataloging workbench? See [`docs/INSTALL.md`](docs/INSTALL.md).

---

## The 5 Orthogonal Meta-MCP Tools

`pcos_search` (`L0`/`L1` hybrid retrieval) · `pcos_inspect` (`L2` slice + live AST verify) · `pcos_run` (`--self-test` micro-tool sandbox) · `pcos_propose` (8-stage gated writes + `<1s` pref undo) · `pcos_curate` (`<1,500t` `reflect_brief`, recall-only decay & `sha256`-locked lifecycle).

---

## Benchmarks

Verified at **10,000 docs / 44,950 edges** (`npm run build && npm run bench`):

- **`2.19 ms` P95** L1 search on Linux CI (`18.0×`) · **`6.41 ms` P95** on Windows (`8.4×`) · **`0.33 ms` P95** zero-daemon lazy probe
- **`649 tokens`** cold-start context (`≤ 2,500t` cap) · **`1.40 ms` P95** incremental upsert · **`7.31 ms` P95** `pcos undo-pref`
- **`Hit@1 = 1.00`** on `EXT-003` zero-lexicon-overlap `oov_holdout` · **`FPR = 0.00`** on unanswerable queries

Full Linux/Windows SLA matrix → [`benchmarks/README.md`](benchmarks/README.md) · Comparison vs MemPalace, Mem0, Basic Memory & Vector RAG → [`docs/COMPARISONS.md`](docs/COMPARISONS.md)

---

## Architecture

<details>
<summary>View 4-layer ecosystem architecture diagram & dependency boundaries</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
    <img src="docs/assets/hero-light.svg" alt="PalaceKernel v1.5.0 four-layer ecosystem architecture" width="100%" />
  </picture>
</p>

- **Layer A (Core Microkernel)**: 11-package 5-layer 29-edge ESM DAG on Node `>= 22.5` — **0 third-party runtime npm dependencies**, physically split `.pcos/palace.db` (rebuildable) & `.pcos/telemetry.db` (audit/undo).
- **Layer B & C (Optional)**: Human Obsidian Workbench (`integrations/obsidian/`) and Python L1/L2/L3 cold-asset cataloging workbench (`integrations/cataloging-workbench/`).

</details>

---

## Docs & License

[Documentation Index](docs/README.md) · [Architecture](docs/02-ARCHITECTURE.md) · [Ecosystem Blueprint](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [Release v1.5.0](docs/releases/RELEASE-v1.5.0.md) · [Contributing](CONTRIBUTING.md) · [Agents](AGENTS.md)

Designed and maintained by [@damonless](https://github.com/damonless) · Released under the [MIT License](LICENSE).
