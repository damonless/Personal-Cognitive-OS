# Engineering Scripts（零依赖工程治理脚本）

- **Canonical Scope**: `tooling`
- **运行时约束**: 全部采用 Node `>= 22.5` 纯 ESM（`.mjs`），零三方运行时依赖，Windows PowerShell / POSIX 双平台零差异运行，文件统一 LF。

## 规划落盘脚本清单（Phase 2 随工程基建启用）

| 脚本 | 职责 |
| :--- | :--- |
| `validate-commit-msg.mjs` | 校验 Header、15 个 Canonical Scopes、Tier 1/2 Body 与 `[kebab-key]` Trailers，失败时输出自修提示 |
| `git-context.mjs` | 面向 1,000+ 提交的 O(1) Git 上下文引擎（`--brief`/`--scope`/`--path`/`--invariants`/`--decisions`/`--lint-history`/`--budget`，自动按 `Supersedes:` 折叠失效决策） |
| `setup-git-hooks.mjs` | 通过 `package.json` `prepare` 自动配置 `core.hooksPath=.githooks` 与 `commit.template=.gitmessage` |
| `check-file-limits.mjs` | CI 与本地反巨石化门禁：扫描 `packages/*/src/**` 与 `scripts/**` 强制校验单文件 ≤ 600 物理行（`wc -l`/`ReadAllLines`，软目标 ≤ 400 行，`tests/**` 豁免按场景拆分）与 11 包 DAG 无环依赖 |
| `pre-push-guard.mjs` | 推送前安全拦截（参考 `${EMPLOYER_KB_ROOT}` `pre_push_guard.py`）：阻断 >2MB 文件、误提交二进制产物与密钥泄露 |
