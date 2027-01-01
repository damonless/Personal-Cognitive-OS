# Contributing to PalaceKernel

PalaceKernel enforces strict architectural, privacy, and code-hygiene gates across every commit (`pcos`, `.pcos/`, and `@pcos/*` remain as zero-breakage protocol and package prefixes). Run all local checks before opening a pull request.

## 1. Agent-Native Commit Protocol

Every commit must follow the English Git SSOT format defined in [`.gitmessage`](.gitmessage) and [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md):

- **Header**: `<type>(<scope>)[!]: <subject>` (<= 72 chars, imperative mood, lowercase start, no trailing period).
- **15 Canonical Scopes**: `contracts`, `palace`, `index`, `ast`, `gatekeeper`, `telemetry`, `exec`, `curator`, `host-sync`, `mcp`, `cli`, `kits`, `docs`, `tooling`, `multi` (requires `Scopes:` trailer).
- **Tier 1 (`fix`, `docs`, `test`, `chore`, `build`, `ci`, `revert`)**: Requires Header + `Why:` body + `Verify:` trailer.
- **Tier 2 (`feat`, `refactor`, `perf`, any `!`, or `multi`)**: Requires Tier 1 plus at least one `[kebab-key]` trailer (`Decision:`, `Rejected:`, `Invariant:`, or `Supersedes:`). Add `Breaking:` when `!` is present.
- **Zero Noise**: Never add `Model:`, `Assisted-by:`, or line-by-line diff narration.
- **Windows & Hooks**: Pass commit messages via `git commit -F <msg-file>`. Never bypass hooks with `git commit --no-verify`. Keep `.githooks/*` at pure LF (`\n`).

## 2. Anti-Monolith & 11-Package DAG Gate

`scripts/check-file-limits.mjs` enforces structural hygiene on `packages/*/src/**`, `scripts/**`, `kits/**`, `integrations/**`, and `assets-template/**`:

| Rule | Limit / Constraint | Scope |
| :--- | :--- | :--- |
| **File Line Ceiling** | <= 400 lines soft target; **600 physical lines hard ceiling** | Core source, scripts, kits, integrations |
| **Function Complexity** | <= 50 lines per function, cyclomatic complexity <= 10 | Production source |
| **Forbidden Filenames** | No `utils.*`, `helpers.*`, `common.*`, `misc.*`, `shared.*` | All checked code directories |
| **11-Package DAG** | Strict 5-layer, 29-edge acyclic dependency graph | `packages/*` |
| **Runtime Dependencies** | **0 third-party runtime npm packages** (`node:sqlite`, `node:test` only) | `packages/*` |
| **Integration Isolation** | `integrations/**` must never import `packages/*/src/**` directly | `integrations/**` |

## 3. Public-Repo Zero-Privacy Redline

This repository hosts only the open-source OS engine, kits, and templates—never personal or employer palace data. `scripts/pre-push-guard.mjs` (`mode=public-repo`) blocks:

- Secrets, tokens, private keys, or API credentials.
- Hardcoded local user/machine paths (use `${PALACE_ROOT}`, `${ASSETS_ROOT}`, or `<PLACEHOLDER>`).
- Personal, employer, customer, or private-palace codenames.
- Runtime artifacts (`.pcos/`, `.venv/`, `venv/`, `__pycache__/`, `node_modules/`, `.env`, `.obsidian/{workspace,workspace-mobile,graph}.json`, SQLite DBs, binaries).
- Non-skeleton assets inside `assets-template/` (only `.gitkeep`, `.gitignore`, and plain-text `.md`/`.yaml`/`.yml`/`.json`/`.txt` contracts are allowed).

## 4. Local Verification Gate Checklist

Run these checks locally from the repository root (`npm.cmd` on Windows PowerShell avoids `ExecutionPolicy` blocks):

```powershell
# 1. Build and strict TypeScript check (11 packages + tests)
npm run build
npm run typecheck

# 2. Full unit, tooling, integration, and E2E test suites
npm test

# 3. Structural, privacy, and commit-history gates
npm run check:limits
npm run check:guard
npm run check:commits

# 4. North Star SLA self-test (300-doc deterministic corpus)
node benchmarks/run-sla-benchmarks.mjs --self-test
```

Install local Git hooks with `npm run prepare` (runs `node scripts/setup-git-hooks.mjs`) and review [`AGENTS.md`](AGENTS.md) before modifying package boundaries.
