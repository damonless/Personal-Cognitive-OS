---
id: pcos-release-v1-6-0
type: reference
title: PCOS Release v1.6.0 — Showcase Portal, 7-Host Onboarding, Proactive Recall & Governance Ratchet
status: active
updated: 2026-12-30
summary: Release acceptance record for PCOS v1.6.0 covering PLAN-0011 Waves 1-4, ADR-0003, 3-OS CI, and live Pages.
tags:
  - release
  - v1.6.0
  - showcase
  - onboarding
  - host-sync
  - governance
  - cli
  - palacekernel
visibility: public
editable: human-owned
---

# PCOS Release `v1.6.0` — Showcase Portal, 7-Host Onboarding, Proactive Recall & Governance Ratchet

- **Release Tag**: `v1.6.0` (from `v1.5.0` @ `2107025`, post-GA `PLAN-0010` @ `02c6003`)
- **Step 0 Spec Commit**: `d59194c` — `ADR-0003`, `PLAN-0011`, `ROADMAP.md`, `04-ENGINEERING-STANDARDS.md` (§8.3 `1→2→3` defect ratchet), and `06-TEST-AND-ACCEPTANCE.md` (`AC-25`–`AC-28`)
- **Wave 1 Commits (`AC-25`, `DEF-043`)**: `d3599c9` (ledger `43c696c`), Windows CI hardening `08eeefb` — Executable Doc-as-Test (`docs-claims.test.mjs`), `adr-backflow-check.mjs` numeric heading anchor fix, `.githooks/pre-push --include-untracked`, dirty bundle source tree guard, `docs/site/**/*.js` limit/import gate, and optional `PreToolUse` command safety guard
- **Wave 2 Commit (`AC-26`)**: `7530605` (ledger `ac2960f`) — 16th CLI subcommand `pcos mcp-config` (7 hosts + generic JSON/TOML/CLI/native Cursor & VS Code deeplinks), `.pcos/local.yaml` `install_profile` fidelity, and `@pcos/gatekeeper`-backed `pcos doctor --issue-report`
- **Wave 3 Commit (`AC-27`)**: `49fb183` (ledger `a08213b`) — Zero-daemon `PostToolUseFailure` local pitfall recall in `@pcos/host-sync` (`0` new DAG edges, read-only `node:sqlite`, active-mount + `ring-3` `repo_id` isolation, `<untrusted_reference>` fencing, `<= 50 ms` P95)
- **Wave 4 Commits (`AC-28`)**: `3675d02` (ledger `b3dd638`) & Architectural Monograph redesign `d283ab8` (ledger `73169cd`) — Zero-build static showcase portal `docs/site/`, path-isolated `.github/workflows/pages.yml`, `showcase-site.test.mjs` (112-case CLI parity + strict CSP), and byte-budgeted bilingual `README*.md` / `docs/INSTALL.md` onboarding upgrades
- **Version Lockstep Commit**: `3c5eb48` (root `package.json`, all 11 `@pcos/*` packages, `package-lock.json`, 4 Ring 1 `kits/*/kit.yaml`, and `@pcos/mcp-server` default `serverVersion: '1.6.0'` — 18 files)
- **Primary Governance Anchors**: [`PLAN-0011`](../plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · [`ADR-0003`](../adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md)

---

## 1. Key Capabilities & Fixes Shipped (`v1.5.0` → `v1.6.0`)

1. **Executable Doc-as-Test, `DEF-043` Backflow Fix & `PreToolUse` Command Guard (`AC-25` · Wave 1)**:
   - Added zero-dependency `tests/tooling/docs-claims.test.mjs` verifying zero dead links/anchors across all public Markdown files and `<source srcset>`, root `AGENTS.md <= 45` lines, 1:1 parity across all 16 CLI subcommands and 5 Meta-MCP tools, Core 6 Frontmatter compliance, Optional Layer B/C boundaries, and 14-day `ROADMAP.md` stagnation checks.
   - Fixed `kits/software-engineering/tools/adr-backflow-check.mjs` (`DEF-043`) to skip fenced blocks and extract numeric Markdown section headings so full-repo ADR backflow checks pass with `0` violations without mutating frozen `ADR-0002`.
   - Hardened `.githooks/pre-push` (`--include-untracked`), `scripts/pre-push-guard.mjs` (`scratch/` block), `scripts/pack-npm-bundle.mjs` (`assertCleanBundleSourceTree`), and `scripts/check-file-limits.mjs` (`docs/site/**/*.js` ceiling & boundary checks).
   - Extended `@pcos/host-sync` `HookEventName` with opt-in `PreToolUse` (`packages/host-sync/src/hook/command-guard.ts`) blocking `--no-verify` / `commit -n`, dirty unscoped `git add` (including `-f` ignored files, magic pathspecs, and subshell cwd tracking), and unauthorized `git push`; hardened Windows CI subprocess latency in `08eeefb` by batching `git rev-parse --show-toplevel --show-prefix` with a `3000 ms` timeout.
2. **7-Host One-Click MCP Config, `install_profile` Fidelity & Redacted Issue Reports (`AC-26` · Wave 2)**:
   - Added `pcos mcp-config` (`packages/cli/src/commands/mcp-config.ts`) supporting 8 targets (`cursor`, `vscode`, `claude-code`, `claude-desktop`, `codex`, `windsurf`, `antigravity`, `generic`), Windows `cmd /c npx` vs POSIX `npx`, `--mode source`, Codex TOML escaping, and native Cursor (Base64) / VS Code (URL-encoded) deeplinks.
   - Extended `schemas/palace-manifest.schema.json` `$defs.LocalBinding`, `@pcos/contracts`, and `@pcos/palace-fs` (`mergeLocalBindings`) with optional machine-local `install_profile?: "core" | "obsidian" | "full"` preserved across `init`, `mount`, and `unmount`.
   - Added `pcos doctor --issue-report` (`packages/cli/src/commands/doctor-issue-report.ts`) reusing `@pcos/gatekeeper` 18-secret + 4-PII + local path scrubbing rules to emit zero-leak GitHub Issue diagnostics.
3. **Zero-Daemon `PostToolUseFailure` Local Proactive Recall (`AC-27` · Wave 3)**:
   - Added `packages/host-sync/src/hook/failure-recall.ts` (`0` new DAG edges) opening `.pcos/palace.db` via lazy `node:sqlite` `{ readOnly: true, timeout: 35 }` with 2-stat config caching, tail-first heterogeneous error extraction, FTS5-safe token quoting, `CROSS JOIN documents` metadata + `\0` bigram stripping, active-mount + anchored `repo_id` `ring-3` isolation, per-session cooldown deduplication, and `<= 600 tokens` `<untrusted_reference>` fencing.
4. **Zero-Build Architectural Monograph Showcase Portal & Pages Deployment (`AC-28` · Wave 4)**:
   - Shipped `docs/site/` (11 static files, `0` npm deps, `0` `.woff2` binaries, `0` external CDNs, `0 bytes` added to `palacekernel` `.tgz`) styled with the warm-paper/ink Architectural Monograph brand system (`#141311`/`#f7f5f0`/`#d97757`, WCAG AA calibrated SVGs), interactive `PLATE I` AST-drift & `L0→L2`/vault specimen, 4-domain showcases, dual-platform SLA ledger, and 3-OS × 8-host live MCP workbench verified 1:1 against `pcos mcp-config` (`112` matrix cases in `tests/tooling/showcase-site.test.mjs`).
   - Added path-isolated `.github/workflows/pages.yml` deploying `docs/site/` to `https://damonless.github.io/Personal-Cognitive-OS/` via GitHub Actions OIDC and synchronized `README.md`, `README.zh-CN.md` (`11,986 B <= 12,090 B`), `docs/INSTALL.md`, and `ROADMAP.md`.

---

## 2. Preserved Architecture Invariants

- **11-Package 5-Layer 29-Edge DAG**: Zero third-party runtime dependencies and zero new cross-layer edges added.
- **Anti-Monolith Ceiling**: All `packages/*/src/**`, `scripts/**`, `kits/**`, and `docs/site/**/*.js` files remain `<= 400` physical lines (`0` warnings, `0` blocks under the `600`-line CI hard ceiling).
- **Physical DB Isolation & Zero-Daemon Contract (`H11`)**: `.pcos/palace.db` and `.pcos/telemetry.db` remain physically split; `PostToolUseFailure` opens read-only snapshots directly with zero background daemons.
- **Strict 5-Tool Meta-MCP**: Exactly 5 orthogonal MCP tools preserved (`pcos_search`, `pcos_inspect`, `pcos_run`, `pcos_propose`, `pcos_curate`).
- **Zero-Impact Static Showcase (`Q10-A`)**: `docs/site/` and `.github/` are excluded from `palacekernel-1.6.0.tgz` (`0 bytes` bundle delta).
- **100% Public-Repo Desensitization**: Verified across all tracked and untracked files by `pre-push-guard --include-untracked` in `public-repo` mode.

---

## 3. Verification Matrix

| Gate / Benchmark | Scope | Result | Reference |
| :--- | :--- | :--- | :--- |
| **Remote 3-OS CI Matrix** | `governance-gate`, `typecheck`, `test-matrix` (`ubuntu-latest`, `windows-latest`, `macos-latest`), `benchmark-gate` | **6/6 PASS** | Run `52764158213` |
| **Remote 10,000-Doc North Star SLA** | 10,000 docs / 44,950 edges (`SLA-1 4164.75 ms`, `SLA-2 P95=0.204 ms`, `SLA-3 P50=1.55 ms / P95=1.91 ms`, `SLA-4 P50=0.825 ms / P95=1.613 ms`, `SLA-5 648t`, `SLA-6 P95=49.575 ms / 7960 chars`, `SLA-7 P95=10.379 ms / CLI=25.392 ms`) | **7/7 PASS** | Run `52764158213` |
| **Remote Recall Accuracy (`EXT-003`)** | 99-doc synthetic corpus, 12 OOV zero-overlap checks (`in_lexicon H1=0.9/H5=1/MRR=0.95/NDCG=0.9659/HB=1`, `oov_holdout 1/1/1/1/1`, `unanswerable FPR=0`, `dual_path_superseded 5/5`) | **4/4 PASS** | Run `52764158213` |
| **10,000-Doc Proactive Recall (`AC-27`)** | 40 queries over 10,000 docs via `PostToolUseFailure` read-only SQLite (`P50=6.32 ms` / `P95=11.95 ms` local Windows; `P50=2.33 ms` / `P95=12.44 ms` Windows CI, ceiling `<= 50 ms`) | **PASS** | `failure-recall.test.ts` |
| **GitHub Pages Live Production Audit (`AC-28`)** | `.github/workflows/pages.yml` deploy + live browser inspection of `https://damonless.github.io/Personal-Cognitive-OS/` (`10/10` HTTP 200 local assets, `0` console/CSP errors, `1440×900` & `375×812` zero overflow, theme/i18n/`PLATE I`/MCP workbench verified) | **PASS** | Run `52761657125` |
| **Standalone npm Bundle Smoke Test** | `node scripts/pack-npm-bundle.mjs --smoke-test` (`palacekernel-1.6.0.tgz`, `docs/site/` excluded `0 bytes` delta, clean-source tree check) | **PASS** | `pack-npm-bundle.mjs` |
| **Governance, Claims & Showcase Gates** | `docs-claims.test.mjs`, `showcase-site.test.mjs` (`112` CLI parity cases + `README*.md <= 12,090 B`), `governance-scripts.test.mjs` (18-file `1.6.0` lockstep), `adr-backflow-check` (`0` violations), `check:limits` (`0/0`), `pre-push-guard --include-untracked` (`0` errors) | **PASS** | `npm test`, `check:*` |
| **Independent Red-Team Audits** | Separate read-only pre-implementation and post-implementation red-team audits across Step 0 and Waves 1–4 | **PASS** | [`PLAN-0011`](../plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) §4 |
