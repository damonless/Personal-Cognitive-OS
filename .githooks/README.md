# Local Git Hooks（本地门禁钩子）

- **Canonical Scope**: `tooling`
- **行尾铁律**：本目录下所有 Hook 文件已由 [`.gitattributes`](../.gitattributes) 强制锁定为 **纯 LF**，防止 Windows CRLF 导致 `sh` 解释器报错。
- **严禁绕过**：任何情况下严禁使用 `git commit --no-verify` 或 `git push --no-verify`。

## 已启用的钩子（现役本地门禁）

1. `commit-msg`：调用 `node scripts/validate-commit-msg.mjs "$1"`，强制执行 [`docs/04-ENGINEERING-STANDARDS.md`](../docs/04-ENGINEERING-STANDARDS.md) 第 1 节 Agent-Native Commit 规范。
2. `pre-push`：调用 `node scripts/pre-push-guard.mjs` 与 `node scripts/check-file-limits.mjs`，拦截超大文件、密钥/公开 PII 泄露、本机路径残留，以及 `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**` 的 600 物理行上限与 11 包 DAG 违规（注：`PLAN-0011` `v1.6.0` 已立项扩展 `--include-untracked` 未跟踪脏文件检查，待实施）。
