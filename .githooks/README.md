# Local Git Hooks（本地门禁钩子）

- **Canonical Scope**: `tooling`
- **行尾铁律**：本目录下所有 Hook 文件已由 [`.gitattributes`](../.gitattributes) 强制锁定为 **纯 LF**，防止 Windows CRLF 导致 `sh` 解释器报错。
- **严禁绕过**：任何情况下严禁使用 `git commit --no-verify` 或 `git push --no-verify`。

## 规划启用的钩子（Phase 2 落盘）

1. `commit-msg`：调用 `node scripts/validate-commit-msg.mjs "$1"`，强制执行 [`docs/04-ENGINEERING-STANDARDS.md`](../docs/04-ENGINEERING-STANDARDS.md) 第 1 节 Agent-Native Commit 规范。
2. `pre-push`：调用 `node scripts/pre-push-guard.mjs` 与 `node scripts/check-file-limits.mjs`，拦截超大文件、密钥泄露与超 600 物理行巨石文件（`packages/*/src/**` 与 `scripts/**`）。
