# CI Workflows（持续集成门禁）

- **Canonical Scope**: `tooling`
- **现役门禁流水线（已随 `ci.yml` 启用，双平台 `ubuntu-latest` × `windows-latest`）**：
  1. **Typecheck & Lint**：`tsc --noEmit` 严格模式零报错。
  2. **Anti-Monolith & DAG Gate**：`node scripts/check-file-limits.mjs` 强制核验 `packages/*/src/**` 与 `scripts/**` 单文件 ≤ 600 物理行（软目标 ≤ 400 行，`tests/**` 豁免按场景拆分）且 11 个 `@pcos/*` 包无循环依赖。
  3. **Test Matrix（Windows + Linux）**：运行 `node --test` 全量单元测试、跨包集成测试与 E2E 测试。
  4. **Commit History Lint**：运行 `node scripts/git-context.mjs --lint-history` 核验全部提交符合 Agent-Native Commit 契约。
  5. **Secret & Asset Guard**：运行 `node scripts/pre-push-guard.mjs` 确保零密钥、零误提交 `.pcos/*.db` 与超大二进制文件。
