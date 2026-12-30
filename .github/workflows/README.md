# CI Workflows（持续集成门禁）

- **Canonical Scope**: `tooling`
- **现役门禁流水线（已随 `ci.yml` 启用，三平台 `ubuntu-latest` × `windows-latest` × `macos-latest` + `benchmark-gate`）**：
  1. **Governance & Secret Gate**：运行 `node scripts/check-file-limits.mjs`（校验 `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**` 单文件 ≤ 600 物理行与 11 包 29 边 DAG）、`node scripts/pre-push-guard.mjs` 与 `node scripts/git-context.mjs --lint-history`。
  2. **Typecheck**：`npm run typecheck` 严格模式零报错。
  3. **Test Matrix（Ubuntu + Windows + macOS）**：在三大操作系统运行 `node --test` 全量单元测试、跨包集成测试、E2E 测试与单包冒烟测试。
  4. **Benchmark & Recall Gate**：运行 10,000 篇文档 `SLA-1`~`SLA-7` 性能压测与 `EXT-003` 防过拟合双语召回准确率基准。
- **独立静态门户部署工作流（已随 `pages.yml` 启用 · [`PLAN-0011`](../../docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)）**：新增路径隔离的 `pages.yml`（仅监听 `docs/site/**` 与 `workflow_dispatch`），通过 `actions/upload-pages-artifact` + `actions/deploy-pages` 独立部署零构建静态宣传门户。
