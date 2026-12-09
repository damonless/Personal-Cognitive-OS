# Tests（跨包集成测试、端到端测试与测试夹具）

- **Canonical Scope**: `tooling`
- **测试框架**: Node `>= 22.5` 内置 `node:test` + `node:assert/strict`（零三方测试框架依赖）。

## 测试分层

| 目录 | 定位 | 覆盖重点 |
| :--- | :--- | :--- |
| `packages/*/tests/` | Test Layer 1 单元测试 | 就近放在各包内部，100% 确定性、零网络依赖 |
| `tests/integration/` | Test Layer 2 跨包集成测试 | Multi-Mount 优先级、单文件增量索引、`legacy-kb` Schema Adapter、Gatekeeper 流水线、Meta-MCP 切片 |
| `tests/e2e/` | Test Layer 3 端到端与平台测试 | Windows PowerShell 实测、`.githooks/commit-msg` 拦截、`pcos init`、实体镜像 `--check` 漂移验证 |
| `benchmarks/` | Test Layer 4 万级性能基准 | 见 [`../benchmarks/README.md`](../benchmarks/README.md) |
| `tests/fixtures/` | 合成数据与迁移夹具 | 10,000 篇合成记忆宫殿生成器、旧 `.evo/` 迁移样例、`legacy-kb` 7 字段 Frontmatter 脱敏样本 |
