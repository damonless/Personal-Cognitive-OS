---
id: pcos-public-roadmap
type: reference
title: PalaceKernel Public Roadmap
status: active
updated: 2027-01-02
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

## 2. Band 1 — Delivered Ship-Log (`v1.0.0` → `v1.7.0`)

| Milestone | Status | Core Capabilities Shipped | Verified Proof & Ledger |
| :--- | :---: | :--- | :--- |
| **`v1.7.0` GA**<br>(`2027-01-02`) | `Available` / `Optional` | Repository rename to `damonless/palacekernel`, English-only npm README with version-pinned absolute links & `render-release-notes.mjs`, `benchmarks/claims-ssot.json` anti-drift ratchet & versionless SVGs, idempotent `total_docs` (`palace_docs`/`kit_docs`) + CLI hardening (`--help`, Node `>= 22.5` preflight, flexible `mcp` arg order, `attachStdio` EOF drain), unified Architecture C narrative & 100% portal i18n, 17th CLI subcommand `pcos demo` (`< 5 s` 4-act Aha loop) + `init --starter` + `examples/sample-palace/` (`0 bytes` bundle delta) + 4-act portal sandbox, and zero-WARN `--profile obsidian` (`pending_first_open`) + `/#obsidian-claude-desktop` standalone landing section | [`PLAN-0012`](docs/plans/PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md) · [`RELEASE-v1.7.0`](docs/releases/RELEASE-v1.7.0.md) · CI `53184636387` (6/6 PASS) |
| **`v1.6.0` GA**<br>(`2026-12-30`) | `Available` / `Optional` | Executable doc-as-test (`docs-claims.test.mjs`) & `DEF-043` ADR backflow fix, dirty-tree `pre-push` & opt-in `PreToolUse` command guard, 7-host `pcos mcp-config` (OS-safe JSON/TOML/CLI + Cursor & VS Code deeplinks), `.pcos/local.yaml` `install_profile` & redacted `doctor --issue-report`, zero-daemon `PostToolUseFailure` local pitfall recall (`<= 50 ms` P95, `0` new DAG edges), and zero-build GitHub Pages showcase portal (`docs/site/`, `0 bytes` bundle delta) | [`ADR-0003`](docs/adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) · [`PLAN-0011`](docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) · [`RELEASE-v1.6.0`](docs/releases/RELEASE-v1.6.0.md) · CI `52764158213` (6/6 PASS) |
| **`v1.5.0` Post-GA**<br>(`2026-12-28`) | `Available` | Zero-dependency single-package `npx -y palacekernel` bundler (`414.4 KB`), externalized private-word guard, 3-OS CI matrix (`ubuntu` × `windows` × `macos`), bilingual storefronts & [`COMPARISONS.md`](docs/COMPARISONS.md) | [`PLAN-0010`](docs/plans/PLAN-0010-palacekernel-npm-bundle-and-public-launch.md) · CI `52212130881` (6/6 PASS) |
| **`v1.5.0` GA**<br>(`2026-12-27`) | `Available` | Zero-API-key `reflect_brief` cognitive flywheel, anti-overfitting bilingual recall benchmark (`oov_holdout Hit@1 = 1.00`, `FPR = 0.00`), 18-secret + 4-PII 1:1 gate parity, L1 search hot-path (`2.19 ms` Linux / `6.41 ms` Windows P95 at 10k docs) | [`PLAN-0009`](docs/plans/PLAN-0009-cognitive-flywheel-and-recall-bench.md) · [`RELEASE-v1.5.0`](docs/releases/RELEASE-v1.5.0.md) |
| **`v1.4.0` – `v1.4.1`**<br>(`2026-12-21..24`) | `Available` | Orthogonal Ring 0–3 (`Mount × effective_ring`), raw-assets zero-FTS isolation, mechanical `Fact-Ledger` comparator fidelity gate, incremental edge resolution (`SLA-3` `1.40 ms` P95) | [`ADR-0002`](docs/adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) · [`PLAN-0005`..`0008`](docs/plans/README.md) · [`RELEASE-v1.4.0`](docs/releases/RELEASE-v1.4.0.md) / [`v1.4.1`](docs/releases/RELEASE-v1.4.1.md) |
| **`v1.3.0`**<br>(`2026-12-15`) | `Available` | Single-repo multi-ring palace & self-contained domain pack capsules, FK-ordered 7-step zero-ghost `pcos unmount --purge`, Ring 1 capability tool autoload | [`ADR-0001`](docs/adr/ADR-0001-single-repo-multi-ring.md) · [`PLAN-0002`..`0004`](docs/plans/README.md) · [`RELEASE-v1.3.0`](docs/releases/RELEASE-v1.3.0.md) |
| **`v1.2.0`**<br>(`2026-12-10`) | `Available` / `Optional` | Four-layer decoupled ecosystem (`Layer A` Microkernel, `Optional Layer B` Obsidian Workbench, `Optional Layer C` Python Cataloging Workbench, `Layer D` Cold Assets Vault) | [`10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [`PLAN-0001`](docs/plans/0001-ecosystem-workbench-master-plan.md) |
| **`v1.0.0` – `v1.0.1`**<br>(`2026-12-04..07`) | `Available` | 11-package 5-layer 29-edge zero-dep ESM microkernel (`node:sqlite`), physical `palace.db` / `telemetry.db` isolation, on-demand `@pcos/anchor-ast` drift verification, 5-tool Meta-MCP (`649t` cold-start), `<1s` `undo-pref` | [`07-DEVELOPMENT-PLAN.md`](docs/07-DEVELOPMENT-PLAN.md) · [`08-RELEASE-V1-ACCEPTANCE.md`](docs/08-RELEASE-V1-ACCEPTANCE.md) |

---

## 3. Band 2 — Open Agenda (ROI-Ranked)

Items below target upcoming releases (`v1.8.0+`) or remain deferred. None are claimed as shipped in `v1.7.0` GA.

| Priority / ROI | Workstream | Maturity | Target Scope & Invariant Boundary | Governing Plan / Updated |
| :---: | :--- | :---: | :--- | :--- |
| **`P2` · `1040`** | **Post-Agent Human-Edit Diff Candidate Mining** | `Planned` (Deferred) | Extract high-signal human post-edit diff patterns into `05-Inbox/` preference/rule candidates (100% subject to 8-stage Gatekeeper & explicit human approval; zero silent auto-writes) | Deferred post-`PLAN-0011` · `2026-12-30` |
| **`P3` · `1020`** | **Conditional On-Demand 1-Hop `caused_by` Expansion** | `Planned` (Deferred) | Low-hit (`1 <= hits <= 2`) `<80t` 1-hop `caused_by` slot once cross-ring connectivity exceeds 30% without risking `SLA-4` hub explosion | Deferred (`EXT-001`) · `2026-12-24` |

---

## 4. Explicit Layer Boundaries & Permanent Non-Goals

- **Optional Layer B (`integrations/obsidian/`)**: Visual Bases, Canvas, and CSS presets for human Obsidian users only. Does **not** execute indexing, AST drift checks, or MCP tool calls; Core (`Layer A`) runs 100% headless without Obsidian installed.
- **Optional Layer C (`integrations/cataloging-workbench/`)**: Offline Python/`uv` intake pipeline staging PDFs, spreadsheets, and CAD manifests into `05-Inbox/` via `pcos ingest`. Never required for `npx -y palacekernel` runtime operation and never mutates `.pcos/*.db` directly.
- **Permanent Non-Goals**: PalaceKernel will **never** hijack system `git` `PATH` binaries, auto-kill/restart user IDEs, run mandatory background daemons, require cloud Postgres/Redis/vector servers, or depend on paid external LLM/Embedding API keys.
