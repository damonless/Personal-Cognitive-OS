---
id: pcos-release-v1-7-0
type: reference
title: PalaceKernel Release v1.7.0 — Launch Readiness, 60-Second Aha Demo, Anti-Drift Ratchets & Obsidian Onboarding
status: active
updated: 2027-01-02
summary: Release acceptance record for PalaceKernel v1.7.0 covering PLAN-0012 Waves 1-5, 3-OS CI, and live Pages.
tags:
  - release
  - v1.7.0
  - launch
  - onboarding
  - demo
  - obsidian
  - showcase
  - palacekernel
visibility: public
editable: human-owned
---

# PalaceKernel Release `v1.7.0` — Launch Readiness, 60-Second Aha Demo, Anti-Drift Ratchets & Obsidian Onboarding

- **Release Tag**: `v1.7.0` (from `v1.6.0` @ `0cfbe7a`)
- **Wave 1 Commits (`AC-29`, `DEC-1`)**: `84e28dd` (ledger `6e086c0`) — Repository rename to `damonless/palacekernel`, English-only npm README with version-pinned absolute links, `scripts/render-release-notes.mjs`, portal OG/Twitter/`canonical` metadata + `1200x630` `og-card.png`, and VS Code/Codex `docs/INSTALL.md` alignment
- **Wave 2 Commits (`AC-30`, `AC-31`)**: `26ff67b` (ledger `de9c0e7`) — `benchmarks/claims-ssot.json` single source of truth, versionless calibrated `hero-*.svg` parity, `init -> doctor -> search -> doctor` `total_docs` idempotency (`palace_docs`/`kit_docs`), subcommand `--help`, Node `>= 22.5` preflight, flexible `mcp`/`init-assets` flag order, `mcp-config` human hints/deeplinks, and `attachStdio` EOF close drain
- **Wave 3 Commits (`DEC-2`, `DEC-4`)**: `293f269` (ledger `cefab6b`) — Unified Architecture C narrative across README, portal, `COMPARISONS.md`, `benchmarks/README.md`, and `CONTRIBUTING.md`; transparent raw dual-platform benchmarks + `EXT-003` sample sizes (`n=12/10/8/5`) + `< 2.5 s` repro command; 100% portal `data-i18n` localization, `>= 11px` typography, and `390px` stacked mobile tables
- **Wave 4 Commits (`AC-32`)**: `ba66800` (ledger `0389af9`) — 17th CLI subcommand `pcos demo [--keep]` running 4 real microkernel acts in `< 5 s` with zero temp residue, bilingual `init --starter`, sanitized `examples/sample-palace/` (`0 bytes` npm delta), strict-CSP 4-act interactive portal sandbox (`PLATE I`), and versionless 25s 5-beat demo GIF/MP4
- **Wave 5 Commits (`AC-33`)**: `8754072` (ledger `36ba03f`) — `packages/cli/src/commands/doctor-optional-layers.ts` distinguishing absent `.obsidian/` before first Obsidian open as non-warning `pending_first_open` (zero first-run `WARN` while keeping blocking non-directory collisions warned and `.obsidian/graph.json` gitignored), plus standalone `/#obsidian-claude-desktop` portal landing section with upfront prerequisites, SHA-256 cold-asset specimen, Claude Desktop workbench jump link, and explicit non-code capability boundaries
- **Version Lockstep Commit**: `1df88ff` (18 monorepo/kit/MCP server version anchors + `benchmarks/claims-ssot.json` `release_version` locked to `1.7.0`)
- **Primary Governance Anchor**: [`PLAN-0012`](../plans/PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md)

---

## 1. Key Capabilities & Fixes Shipped (`v1.6.0` → `v1.7.0`)

1. **60-Second Zero-Install Aha Demo, Starter Card & 4-Act Portal Sandbox (`AC-32` · Wave 4)**:
   - Added 17th CLI subcommand `pcos demo [--keep [dir]]` (`packages/cli/src/commands/demo.ts`, `0` new DAG edges) executing 4 real microkernel acts in `< 5 s` (progressive `L0/L1/L2` recall, live TypeScript AST drift `fresh -> stale`, `PostToolUseFailure` local SQLite recall, and Gatekeeper `PCOS_ERR_CONFIDENTIALITY_BLOCK` secret rejection) with zero temporary residue by default and fail-closed `lstatSync` checks on `--keep`.
   - Added `pcos init --starter` writing a bilingual Core 6 starter card (`80-Domains/starter-welcome-memory.md`) aware of `owner_root_rel_path` plus a 3-line first-memory prompt, and shipped 7 sanitized Core 6 sample files under `examples/sample-palace/` (`0 bytes` npm bundle delta).
   - Upgraded showcase portal `PLATE I` into a strict-CSP zero-dependency 4-act interactive sandbox (`docs/site/sandbox.js`, `i18n-sandbox.js`) and replaced the README hero animation with a versionless 25-second 5-beat story GIF (`docs/assets/palacekernel-demo-25s.gif`, `772.9 KB`; matching 1080p60 MP4 attached to this Release).
2. **Obsidian First-Run Zero-WARN & Standalone `/#obsidian-claude-desktop` Landing Section (`AC-33` · Wave 5)**:
   - Extracted `packages/cli/src/commands/doctor-optional-layers.ts` so `npx -y palacekernel init --palace ./my-palace --profile obsidian` (or `--profile full`) followed immediately by `doctor` (human, `--json`, or `--issue-report`) reports `optional_layers.obsidian.status = "pending_first_open"` with **`0 WARN`**, creates zero `.obsidian/` files, preserves `[obsidian-runtime-graph-gitignored]`, and still warns when `.obsidian` is obstructed by a non-directory file or broken symlink.
   - Added standalone `/#obsidian-claude-desktop` section on `docs/site/` (`docs/site/i18n-obsidian.js`) with upfront `Node.js >= 22.5` + ~2-minute CLI setup + no-GUI notice, 3-step `npx -y palacekernel` flow, focus-managed `#jump-claude-desktop-btn` selecting `04 / Claude Desktop`, Core 6 off-Git SHA-256 cold-asset specimen (`50-Research/` + `60-Media/`), and 4 explicit non-code capability boundaries.
3. **Anti-Drift Claims SSOT, CLI Hardening & Idempotent `total_docs` (`AC-30`, `AC-31` · Wave 2)**:
   - Added `benchmarks/claims-ssot.json` bound by `tests/tooling/docs-claims.test.mjs`, removed hardcoded versions and volatile millisecond decimals from all `docs/**/assets/*.svg`, and calibrated WCAG AA tokens across `hero-{dark,light}.svg`.
   - Eliminated `init -> doctor -> search -> doctor` `total_docs` drift (`13 -> 33`) by projecting enabled Ring 1 kits deterministically and reporting `palace_docs` vs `kit_docs` explicitly.
   - Hardened CLI ergonomics: arbitrary-order `mcp` / `init-assets` routing in standalone npm bin shims, syntax-safe Node `>= 22.5.0` preflight, per-subcommand `--help` / `help <subcommand>`, human-mode `mcp-config` path hints & deeplinks, and graceful `attachStdio` EOF drain closing `.pcos/*.db`.
4. **Unified Cross-Host Narrative, Transparent Benchmarks & Portal Localization (`DEC-1`, `DEC-2`, `DEC-4` · Wave 3)**:
   - Converged GitHub repository (`damonless/palacekernel`), `README.md` / `README.zh-CN.md` (`13,709 B <= 14,000 B`), portal, `docs/COMPARISONS.md`, `benchmarks/README.md`, and `CONTRIBUTING.md` onto Architecture C (plain-Markdown anti-rot memory layer across 7 AI hosts + generic stdio) while retaining `pcos_*`, `.pcos/`, and `@pcos/*` as stable zero-breakage protocol prefixes.
   - Removed self-referential speedup multipliers, separated Linux CI vs Windows P95 benchmarks, added `EXT-003` bucket sample sizes (`99` docs: `n=12/10/8/5`) + `< 2.5 s` reproduction command, labeled competitor latency rows as estimated, and enforced 100% portal `data-i18n` coverage, `>= 11px` typography, and `390px` zero-overflow mobile tables.
5. **Zero-Broken-Link npm Package, Automated Release Notes & Portal Share Metadata (`AC-29` · Wave 1)**:
   - Updated `scripts/pack-npm-bundle.mjs` (backed by `scripts/markdown-links.mjs`) to stage English `README.md` only, rewrite all relative asset/doc URLs to version-pinned GitHub HTTPS URLs, and point npm `homepage` at `https://damonless.github.io/palacekernel/`.
   - Added `scripts/render-release-notes.mjs` rewriting `../` release links to tag-pinned HTTPS URLs with user-facing Highlights on top, added portal `og:*` / `twitter:*` / `<link rel="canonical">` + `1200x630` `og-card.png` under strict CSP, and added VS Code/Codex native config sections in `docs/INSTALL.md`.

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero third-party runtime dependencies and zero new cross-layer edges added across all 5 waves.
- **Anti-Monolith Ceiling**: Every `packages/*/src/**`, `scripts/**`, `kits/**`, and `docs/site/**/*.js` file stays `<= 400` physical lines (`0` warnings, `0` blocks under the `600`-line hard ceiling); every function `<= 50` lines.
- **Physical DB Isolation & Zero-Daemon Contract (`H11`)**: `.pcos/palace.db` and `.pcos/telemetry.db` remain physically separate; `PostToolUseFailure` and `pcos demo` run with zero background daemons.
- **Strict 5-Tool Meta-MCP**: Frozen at 5 orthogonal tools (`pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`).
- **Zero Bundle Bloat & Obsidian Git Hygiene**: `docs/site/`, `examples/`, and `.github/` contribute `0 bytes` to `palacekernel-1.7.0.tgz`; `[obsidian-runtime-graph-gitignored]` preserved with zero `.obsidian/` writes on `init`.
- **100% Public-Repo Desensitization**: Verified across tracked and untracked files via `pre-push-guard --include-untracked` (`mode=public-repo`).

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Remote 3-OS CI Matrix (Waves 1–5)** | `governance-gate`, `typecheck`, `test-matrix` (`ubuntu-latest`, `windows-latest`, `macos-latest`), `benchmark-gate` across Waves 1–5 | **6/6 PASS** (5 consecutive runs) | Runs `53127598971`, `53130769049`, `53156068975`, `53179942936`, `53184636387` |
| **Remote 10,000-Doc North Star SLA (Wave 5 CI)** | 10,000 docs / 44,950 edges (`SLA-1 6214.41 ms`, `SLA-2 P95=0.416 ms`, `SLA-3 P50=1.497 ms / P95=1.823 ms`, `SLA-4 P50=1.545 ms / P95=2.883 ms`, `SLA-5 645t`, `SLA-6 P95=65.92 ms / 7960 chars`, `SLA-7 P95=7.407 ms / CLI=27.251 ms`) | **7/7 PASS** | Run `53184636387` |
| **Remote Recall Accuracy (`EXT-003`)** | 99-doc synthetic corpus, 12 OOV zero-overlap checks (`in_lexicon H1=0.9/H5=1/MRR=0.95/NDCG=0.9659/HB=1`, `oov_holdout 1/1/1/1/1`, `unanswerable FPR=0`, `dual_path_superseded 5/5`) | **4/4 PASS** | Run `53184636387` |
| **GitHub Pages Showcase Deploy** | `.github/workflows/pages.yml` live deploy to `https://damonless.github.io/palacekernel/` (`PLATE I` 4-act sandbox + `/#obsidian-claude-desktop` + `1120/1280/1366/1440px` & `390x844` bilingual dual-theme browser QA) | **PASS** | Run `53184636404` |
| **Standalone npm Bundle Smoke Test** | `node scripts/pack-npm-bundle.mjs --smoke-test` (`palacekernel-1.7.0.tgz`, English README only, 0 relative links, `docs/site/` & `examples/` `0 bytes` delta, clean-source tree check) | **PASS** | `pack-npm-bundle.mjs` |
| **Governance, Claims & Showcase Gates** | Full suite (`388/391`, `0` fail), `docs-claims.test.mjs`, `showcase-site.test.mjs` (`112` CLI parity + strict CSP + 100% i18n + `README*.md = 13,709 B <= 14,000 B`), `governance-scripts.test.mjs` (18-file `1.7.0` lockstep), `adr-backflow-check` (`0` violations), `check:limits` (`0/0`), `pre-push-guard --include-untracked` (`0` errors) | **PASS** | `npm test`, `check:*` |
| **Independent Red-Team Audits** | Separate read-only two-pass Mode A adversarial audits across Waves 1–5 (`VERDICT: PASS`) | **PASS** | [`PLAN-0012`](../plans/PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md) §5 |
