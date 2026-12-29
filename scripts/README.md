# Engineering Scripts（零依赖工程治理脚本）

- **Canonical Scope**: `tooling`
- **运行时约束**: 全部采用 Node `>= 22.5` 纯 ESM（`.mjs`），零三方运行时依赖，Windows PowerShell / POSIX 双平台零差异运行，文件统一 LF。

## 现役脚本清单（已启用）

| 脚本 | 职责 |
| :--- | :--- |
| `validate-commit-msg.mjs` | 校验 Header、15 个 Canonical Scopes、Tier 1/2 Body 与 `[kebab-key]` Trailers，失败时输出自修提示 |
| `git-context.mjs` | 面向 1,000+ 提交的 O(1) Git 上下文引擎（`--brief`/`--scope`/`--path`/`--invariants`/`--decisions`/`--lint-history`/`--budget`，自动按 `Supersedes:` 折叠失效决策） |
| `git-context-render.mjs` | `git-context.mjs` 渲染辅助模块（作用域过滤、`--brief` 预算裁切与决策链 Markdown 格式化） |
| `setup-git-hooks.mjs` | 通过 `package.json` `prepare` 自动配置 `core.hooksPath=.githooks` 与 `commit.template=.gitmessage` |
| `check-file-limits.mjs` | CI 与本地反巨石化门禁：扫描 `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**` 强制校验单文件 ≤ 600 物理行（软目标 ≤ 400 行，`tests/**` 豁免）、生态目录禁止反向导入微内核与 11 包 DAG 无环依赖 |
| `guard-patterns.mjs` | 脱敏与密钥/PII 正则唯一真源：定义 18 类强前缀密钥与 4 类 `public` PII 规则（与 `@pcos/gatekeeper` `secret-pii-rules.ts` 保持 1:1 等价校验）及本机路径/回归词模式 |
| `pre-push-guard.mjs` | 推送前安全拦截（消费 `guard-patterns.mjs`）：阻断 >2MB 文件、误提交二进制产物、强前缀密钥、公开 PII 与本机绝对路径 |
| `init-assets-vault.mjs` | 零依赖冷资产库初始化与核验脚本（创建 8 个语义分区目录并校验 `manifest.yaml` 与分区完整性） |
| `pack-npm-bundle.mjs` | 零依赖 `palacekernel` 单包 `npx` 分发构建器（整合 CLI / MCP / Hook 入口与静态资源，支持 `--smoke-test` 在含空格与中文临时目录执行全链路隔离冒烟测试） |
