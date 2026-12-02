# `@pcos/gatekeeper`

- **Pkg Layer**: Pkg Layer 2（依赖 `@pcos/contracts`、`@pcos/palace-fs`、`@pcos/telemetry`）
- **Canonical Scope**: `gatekeeper`
- **职责**: 可插拔防毒化与安全门禁流水线：Gate 1.5 防伪抽象校验、危险命令与凭证密钥拦截、ReDoS 静态检测、`visibility` 保密边界隔离（雇主资产硬禁 `gdrive://` 与禁入 `10-Self/`，H3-A）、三级 `editable` 与 Ring 0 `hard-invariant` 跨环保护（保留 Ring 0 所有者编辑/退役权，H4-A）、Ring 2 `mode: gated-rw` 白名单与校验器把关、对比证据核验、Core 6（Agent 写入）合规校验与工作区写前快照回滚。
- **EvoKernel 处置**: 拆解复用 `abstraction-gates.ts`、`security-patterns.ts`、`redos-guard.ts`、`workspace-snapshot.ts`；彻底废弃 2,930L `evaluator.ts` 巨石并重写为中间件管线。
