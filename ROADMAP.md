---
id: pcos-public-roadmap
type: reference
title: PalaceKernel Public Roadmap
status: active
updated: 2026-12-30
summary: Public two-band roadmap of shipped PalaceKernel milestones and ROI-ranked open agenda with capability maturity bounds.
tags:
  - roadmap
  - milestones
  - governance
  - palacekernel
visibility: public
---

# PalaceKernel Public Roadmap

> **Source-of-Truth Notice**: This document is the public, high-level product navigation view derived from our frozen [`RELEASE`](docs/releases/) proofs and numbered [`PLAN-NNNN`](docs/plans/README.md) engineering ledgers. Authoritative root-cause analyses, commit SHAs, and verification logs live in [`docs/plans/README.md`](docs/plans/README.md) and [`docs/adr/README.md`](docs/adr/README.md).

---

## 1. Capability Maturity Labels & Anti-Vanity Discipline

Every capability surfaced across PalaceKernel documentation carries one of four deterministic maturity states:

| Label | Definition | Verification Requirement |
| :--- | :--- | :--- |
| **`Available`** | Shipped in GA release and enabled by default in Core (`Layer A`) | Covered by 3-OS CI (`ubuntu` / `windows` / `macos`) and 10k-doc SLA gates |
| **`Optional`** | Opt-in ecosystem layer (`Layer B` Obsidian / `Layer C` Cataloging / static Pages) | Zero impact on Core `0-dep` microkernel; upfront non-coverage boundary stated |
| **`Experimental`** | Behind an explicit opt-in CLI flag or host hook option | Active progress timestamp `YYYY-MM-DD` updated within `<= 14` days |
| **`Planned`** | Approved top-down design in `PLAN-NNNN` / `ADR-NNNN`, awaiting implementation | Explicitly marked `Target: vX.Y.Z` so docs never misrepresent shipped state |

- **14-Day Stagnation Demotion Rule**: Any `Experimental` or in-progress agenda item without verified repository progress within **14 days** of its `Updated` date automatically reverts to `Planned` (mechanically enforced by `tests/tooling/docs-claims.test.mjs`, shipped in [`PLAN-0011`](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) Wave 1).

---

## 2. Band 1 — Delivered Ship-Log (`v1.0.0` → `v1.5.0`)

| Milestone | Status | Core Capabilities Shipped | Verified Proof & Ledger |
| :--- | :---: | :--- | :--- |
| **`v1.5.0` Post-GA**<br>(`2026-12-28`) | `Available` | Zero-dependency single-package `npx -y palacekernel` bundler (`414.4 KB`), externalized private-word guard, 3-OS CI matrix (`ubuntu` × `windows` × `macos`), bilingual storefronts & [`COMPARISONS.md`](docs/COMPARISONS.md) | [`PLAN-0010`](docs/plans/PLAN-0010-palacekernel-npm-bundle-and-public-launch.md) · CI `52212130881` (6/6 PASS) |
| **`v1.5.0` GA**<br>(`2026-12-27`) | `Available` | Zero-API-key `reflect_brief` cognitive flywheel, anti-overfitting bilingual recall benchmark (`oov_holdout Hit@1 = 1.00`, `FPR = 0.00`), 18-secret + 4-PII 1:1 gate parity, L1 search hot-path (`2.19 ms` Linux / `6.41 ms` Windows P95 at 10k docs) | [`PLAN-0009`](docs/plans/PLAN-0009-cognitive-flywheel-and-recall-bench.md) · [`RELEASE-v1.5.0`](docs/releases/RELEASE-v1.5.0.md) |
| **`v1.4.0` – `v1.4.1`**<br>(`2026-12-21..24`) | `Available` | Orthogonal Ring 0–3 (`Mount × effective_ring`), raw-assets zero-FTS isolation, mechanical `Fact-Ledger` comparator fidelity gate, incremental edge resolution (`SLA-3` `1.40 ms` P95) | [`ADR-0002`](docs/adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) · [`PLAN-0005`..`0008`](docs/plans/README.md) · [`RELEASE-v1.4.0`](docs/releases/RELEASE-v1.4.0.md) / [`v1.4.1`](docs/releases/RELEASE-v1.4.1.md) |
| **`v1.3.0`**<br>(`2026-12-15`) | `Available` | Single-repo multi-ring palace & self-contained domain pack capsules, FK-ordered 7-step zero-ghost `pcos unmount --purge`, Ring 1 capability tool autoload | [`ADR-0001`](docs/adr/ADR-0001-single-repo-multi-ring.md) · [`PLAN-0002`..`0004`](docs/plans/README.md) · [`RELEASE-v1.3.0`](docs/releases/RELEASE-v1.3.0.md) |
| **`v1.2.0`**<br>(`2026-12-10`) | `Available` / `Optional` | Four-layer decoupled ecosystem (`Layer A` Microkernel, `Optional Layer B` Obsidian Workbench, `Optional Layer C` Python Cataloging Workbench, `Layer D` Cold Assets Vault) | [`10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [`PLAN-0001`](docs/plans/0001-ecosystem-workbench-master-plan.md) |
| **`v1.0.0` – `v1.0.1`**<br>(`2026-12-04..07`) | `Available` | 11-package 5-layer 29-edge zero-dep ESM microkernel (`node:sqlite`), physical `palace.db` / `telemetry.db` isolation, on-demand `@pcos/anchor-ast` drift verification, 5-tool Meta-MCP (`649t` cold-start), `<1s` `undo-pref` | [`07-DEVELOPMENT-PLAN.md`](docs/07-DEVELOPMENT-PLAN.md) · [`08-RELEASE-V1-ACCEPTANCE.md`](docs/08-RELEASE-V1-ACCEPTANCE.md) |

---

## 3. Band 2 — Open Agenda (ROI-Ranked)

Items below target upcoming releases (`v1.6.0+`) or remain deferred. None are claimed as shipped in `v1.5.0` GA.

| Priority / ROI | Workstream | Maturity | Target Scope & Invariant Boundary | Governing Plan / Updated |
| :---: | :--- | :---: | :--- | :--- |
| **`P0` · `1090`** | **Executable Doc-as-Test, ADR Backflow Fix, Dirty-Tree Guard & Command Safety** | `Experimental` | `tests/tooling/docs-claims.test.mjs` (0 dead links, `AGENTS.md <= 45L`, CLI/MCP parity, 14d roadmap freshness), `adr-backflow-check.mjs` numeric heading anchor support (`DEF-043`), `.githooks/pre-push --include-untracked`, and opt-in `PreToolUse` command filter | [`PLAN-0011` Wave 1](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · `2026-12-30` |
| **`P0` · `1080`** | **7-Host One-Click MCP Config/Deeplinks & Desensitized `doctor --issue-report`** | `Experimental` | `pcos mcp-config` (Windows/POSIX safe JSON/TOML, CLI one-liners, `cursor://` & `vscode:mcp/install?` deeplinks), `.pcos/local.yaml` `install_profile` (`core\|obsidian\|full`), and `@pcos/gatekeeper`-backed `doctor --issue-report` | [`PLAN-0011` Wave 2](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · `2026-12-30` |
| **`P1` · `1070`** | **Zero-Daemon `PostToolUseFailure` Local Proactive Recall** | `Experimental` | Read-only `node:sqlite` (`timeout: 35ms`, `<= 50 ms` P95) pitfall card injection on build/test failure inside `@pcos/host-sync` with `0` new DAG edges, `JOIN documents` clean metadata + `\0` body stripping, active-mount + `ring-3` `repo_id` isolation, and `<untrusted_reference>` fencing | [`ADR-0003`](docs/adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) · [`PLAN-0011` Wave 3](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · `2026-12-30` |
| **`P1` · `1060`** | **Zero-Build Interactive GitHub Pages Showcase Portal (`docs/site/`)** | `Planned` (`Optional`) | Pure static HTML/CSS/JS/SVG product portal (`0` npm build deps, `0` `.woff2` binaries, `0` external CDNs, `0 bytes` added to `palacekernel` `.tgz`) with 3-way zero-FOUC theme toggle, animated SVG kernel diagram, and live-path 7-host MCP switcher via path-isolated `pages.yml` | [`ADR-0003`](docs/adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) · [`PLAN-0011` Wave 4](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · `2026-12-30` |
| **`P2` · `1040`** | **Post-Agent Human-Edit Diff Candidate Mining** | `Planned` (Deferred) | Extract high-signal human post-edit diff patterns into `05-Inbox/` preference/rule candidates (100% subject to 8-stage Gatekeeper & explicit human approval; zero silent auto-writes) | Deferred post-`PLAN-0011` · `2026-12-30` |
| **`P3` · `1020`** | **Conditional On-Demand 1-Hop `caused_by` Expansion** | `Planned` (Deferred) | Low-hit (`1 <= hits <= 2`) `<80t` 1-hop `caused_by` slot once cross-ring connectivity exceeds 30% without risking `SLA-4` hub explosion | Deferred (`EXT-001`) · `2026-12-24` |

---

## 4. Explicit Layer Boundaries & Permanent Non-Goals

- **Optional Layer B (`integrations/obsidian/`)**: Visual Bases, Canvas, and CSS presets for human Obsidian users only. Does **not** execute indexing, AST drift checks, or MCP tool calls; Core (`Layer A`) runs 100% headless without Obsidian installed.
- **Optional Layer C (`integrations/cataloging-workbench/`)**: Offline Python/`uv` intake pipeline staging PDFs, spreadsheets, and CAD manifests into `05-Inbox/` via `pcos ingest`. Never required for `npx -y palacekernel` runtime operation and never mutates `.pcos/*.db` directly.
- **Permanent Non-Goals**: PalaceKernel will **never** hijack system `git` `PATH` binaries, auto-kill/restart user IDEs, run mandatory background daemons, require cloud Postgres/Redis/vector servers, or depend on paid external LLM/Embedding API keys.
