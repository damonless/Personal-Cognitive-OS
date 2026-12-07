# AGENTS.md — Personal Cognitive OS Agent-Native Protocol

## 1. Repository Identity & Boundaries

- **Repo**: `Personal Cognitive OS` (`PCOS`) — OS engine source, contracts (`schemas/`), Ring 1 kits (`kits/`), and standard palace template (`palace-template/`).
- **Strict Separation**: Never store personal or employer palace data inside this repository. Real user data lives in independent palace repositories mounted at runtime.
- **Target Runtime**: Node `>= 22.5` ESM, strict TypeScript, built-in `node:sqlite` and `node:test`, zero third-party runtime dependencies in core packages.
- **Windows PowerShell Note**: Prefer `node ...` or `npm.cmd ...` directly to avoid `ExecutionPolicy` blocks on `npm.ps1`. Pass commit messages via `git commit -F <msg-file>`.

## 2. Cold-Start Context Protocol (O(1) Scaling to 1,000+ Commits)

Once Phase 2 engineering scripts land in `scripts/`:
1. Run `node scripts/git-context.mjs --brief` to load Annotated Milestone Tags, recent commits, and active (non-superseded) invariants within a fixed character budget.
2. Run `node scripts/git-context.mjs --scope <scope>` or `--path <relPath>` before editing any package boundary.
3. **Raw Git Fallback** (available from Day 0):
   - `git tag -n99`
   - `git log --oneline -n 20`
   - `git log --format="%h %s%n%(trailers:key=Invariant,key=Decision,key=Supersedes)" -- <path>`

## 3. Non-Negotiable Engineering Guardrails

Full rules live in [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md). Core invariants active from Day 0:
1. **Agent-Native Commit Standard**: English, concise, `<type>(<scope>)[!]: <subject>` (≤72 chars) using the 15 Canonical Scopes listed in [`.gitmessage`](.gitmessage). Never use `git commit --no-verify`.
2. **Anti-Monolith Ceiling**: Source files under `packages/*/src/**` and `scripts/**` target ≤400 physical lines with a **600-line CI hard ceiling** (`wc -l` / `ReadAllLines`); single functions ≤50 lines (`tests/**` exempt, split by scenario).
3. **Zero Symlink Mirroring on Windows**: Ring 3 workspace sync uses deterministic physical mirroring + `--check` drift detection (never cross-root symlinks/Junctions).
4. **Physical DB Isolation**: `.pcos/palace.db` (rebuildable index) and `.pcos/telemetry.db` (audit/undo telemetry) must never share a database file.
5. **Top-Down Phase Discipline**: [`docs/01-PRD.md`](docs/01-PRD.md) is frozen (v1.2). Do not write production package source code before [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) and `schemas/*.schema.json` are signed off per [`docs/07-DEVELOPMENT-PLAN.md`](docs/07-DEVELOPMENT-PLAN.md).
6. **Traceable Change-Plan Discipline**: Every kernel fix, architecture change, or migration must be documented in a traceable plan under [`docs/plans/`](docs/plans/README.md) (using [`0000-change-plan-template.md`](docs/plans/0000-change-plan-template.md) or a numbered plan doc) recording root cause, scope boundaries, solution design, start/end timestamps, commit SHAs, verification evidence, and rollback plan, and synced to remote.
