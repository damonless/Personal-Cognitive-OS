<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.svg" />
    <img src="docs/assets/wordmark-light.svg" alt="PalaceKernel" height="44" />
  </picture>
</p>

<p align="center">
  <strong>One plain-Markdown memory layer across your AI tools that catches stale notes before your agent trusts them.</strong><br />
  End <code>CLAUDE.md</code> / <code>.cursorrules</code> bloat across 7 AI hosts · 0 runtime deps · 0 API keys · 5-tool Meta-MCP
</p>

<p align="center">
  <a href="https://github.com/damonless/palacekernel/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/damonless/palacekernel/ci.yml?style=flat-square&label=CI&color=6a997c&labelColor=1c1b18" alt="CI" /></a>
  <img src="https://img.shields.io/badge/release-v1.7.0-2b2925?style=flat-square&labelColor=1c1b18" alt="v1.7.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-2b2925?style=flat-square&labelColor=1c1b18" alt="Node >=22.5" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b2925?style=flat-square&labelColor=1c1b18" alt="MIT" /></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> · <a href="https://damonless.github.io/palacekernel/">Showcase</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="docs/COMPARISONS.md">Comparisons</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/assets/palacekernel-demo-25s.gif" alt="PalaceKernel 25s cross-host recall, AST drift detection, failure auto-recall, and secret gate demo" width="760" />
  <br />
  <sub><em>Dogfooded daily by <a href="https://github.com/damonless">@damonless</a> across 10 repos · 536 cards · 352 cold assets · 1,078+ real MCP retrievals.</em></sub>
</p>

---

## Why PalaceKernel?

`CLAUDE.md`/`.cursorrules` bloat across tools; vector DBs serve stale facts after refactors. PalaceKernel keeps plain Markdown truthful via `node:sqlite`, live AST checks, and write gates.

| Capability | What it gives your 7 AI tools |
| :--- | :--- |
| **Dual-FTS5 + CJK** | `unicode61` + `trigram` + bigram search at 10k docs (`1.61 ms` Linux CI / `6.41 ms` Win), zero vector DB. |
| **AST Drift Immunity** | Live `@pcos/anchor-ast` checks flag refactored code memories as `stale` before your agent trusts them. |
| **`PostToolUseFailure` ~12 ms Recall** | Zero-daemon local SQLite pitfall lookup (`12.44 ms` Win CI / `11.95 ms` local P95 at 10k docs, `<= 50 ms` cap, `ring-3` isolated). Opt-in hook ships for Antigravity; 5-tool MCP works on all 7 hosts. |
| **Ring 0–3 Isolation & 7-Step Purge** | Separates personal vs. employer memory (18+4 secret/PII rules, 7-step zero-ghost `unmount --purge`). |
| **8-Stage Gates & 5-Tool MCP** | `L0 → L1 → L2` (`648t` cold start, `<= 2,500t` cap), zero-API `reflect_brief`, Gate 1.5, Fidelity Gate & `<1s` undo. |

---

## Quickstart

Requires **Node.js `>= 22.5`** and one-time CLI setup (0 native builds, 0 runtime npm deps):

```bash
npx -y palacekernel demo
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets --starter
npx -y palacekernel doctor --palace ./my-palace
npx -y palacekernel search --palace ./my-palace --level L0
```

Connect **Cursor**, **VS Code**, **Claude Code**, **Claude Desktop**, **Codex**, **Windsurf**, or **Antigravity**:

```bash
npx -y palacekernel mcp-config --host cursor --palace ./my-palace
npx -y palacekernel doctor --palace ./my-palace --issue-report
```

> Browse a sample palace → [`examples/sample-palace/`](examples/sample-palace/README.md) · Source build, `.tgz`, optional Obsidian/cataloging → [`docs/INSTALL.md`](docs/INSTALL.md).

---

## The 5 Orthogonal Meta-MCP Tools

`pcos_search` (`L0`/`L1` retrieval) · `pcos_inspect` (`L2` slice + live AST check) · `pcos_run` (`--self-test` sandbox) · `pcos_propose` (8-stage writes + `<1s` undo) · `pcos_curate` (`<1,500t` `reflect_brief`, recall decay & `sha256` lifecycle).

**Why only 5 tools?** Freezing the tool surface keeps MCP schema token tax bounded and avoids tool-selection thrash via deterministic `L0 → L1 → L2` disclosure.

---

## Benchmarks

Verified at **10,000 docs / 44,950 edges** (`npm run build && npm run bench`):

- **Linux CI (`v1.6.0`, P95)**: **`1.61 ms`** L1 search · **`0.20 ms`** lazy probe · **`1.91 ms`** upsert · **`10.38 ms`** `undo-pref` · **`648 tokens`** cold start (`<= 2,500t`)
- **Windows P95**: **`6.41 ms`** L1 search (`v1.5.0 baseline`) · **`12.44 ms` CI / `11.95 ms` local** `PostToolUseFailure` recall (`v1.6.0`, `<= 50 ms` cap)
- **`EXT-003` (`99` synthetic docs)**: `oov_holdout` (`n=12`) `Hit@1 = 1.00` · `in_lexicon` (`n=10`) `Hit@1 = 0.90` · `unanswerable` (`n=8`) `FPR = 0.00` · `dual_path_superseded` (`n=5`) `5/5 PASS`. Reproduce in `< 2.5 s`: `node benchmarks/run-sla-benchmarks.mjs --accuracy-only`

Full SLA matrix → [`benchmarks/README.md`](benchmarks/README.md) · Competitor trade-offs → [`docs/COMPARISONS.md`](docs/COMPARISONS.md)

---

## When NOT to Use & Not MemPalace

- **When NOT to use**: No vector/fuzzy semantic search, no AST checks on non-code PDFs/scripts, no built-in GUI. Requires **Node.js `>= 22.5`** + one-time CLI setup; PDF cataloging is optional Python Layer C.
- **Not MemPalace**: Plain Git-tracked Markdown + built-in `node:sqlite` FTS5 + live AST drift + 8-stage write gates—zero ChromaDB, vector DB, or core Python. (`pcos_*`, `.pcos/`, and `@pcos/*` stay as zero-breakage protocol prefixes.)

---

## Architecture

<details>
<summary>View 4-layer ecosystem architecture diagram & dependency boundaries</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
    <img src="docs/assets/hero-light.svg" alt="PalaceKernel v1.7.0 four-layer ecosystem architecture" width="100%" />
  </picture>
</p>

- **Layer A (Core Microkernel)**: 11-package 5-layer 29-edge ESM DAG on Node `>= 22.5` — **0 runtime npm deps**, split `.pcos/palace.db` (rebuildable) & `.pcos/telemetry.db` (audit/undo).
- **Layer B & C (Optional)**: Obsidian Workbench (`integrations/obsidian/`) and Python cold-asset cataloging workbench (`integrations/cataloging-workbench/`).

</details>

---

## Docs & License

[Docs Index](docs/README.md) · [Architecture](docs/02-ARCHITECTURE.md) · [Blueprint](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [Release v1.7.0](docs/releases/RELEASE-v1.7.0.md) · [Contributing](CONTRIBUTING.md) · [Agents](AGENTS.md)

Maintained by [@damonless](https://github.com/damonless) · [MIT License](LICENSE).
