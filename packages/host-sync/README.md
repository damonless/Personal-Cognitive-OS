# `@pcos/host-sync`

- **Pkg Layer**: Pkg Layer 2（依赖 `@pcos/contracts`、`@pcos/palace-fs`、`@pcos/telemetry`）
- **Canonical Scope**: `host-sync`
- **职责**: 定义抽象 `HostAdapter` 契约（Q8-B / H10-A）：**Phase 2** 深度支持 Antigravity Profile 标记块同步、模块化 `pcos-antigravity-hook`（≤600 物理行/文件，含 `<5ms` 惰性 `05-Inbox/incoming/` 与索引检测，H7-A / H11-A），以及 Ring 3 代码仓插件/规约的**确定性实体镜像 + `--check` 漂移校验**（严禁跨根软链/Junction）；**Phase 3** 基于 `HostAdapter` 扩展 Claude Code / Codex / Cursor / Windsurf（含 Windsurf 6,000 字符上限保护与 Token 预算仪）。
- **EvoKernel 处置**: 拆解迁移复用 `profile-sync.ts`（596L）、`profile-import.ts`（602L），以模块化实现替代现网 2,105 行 `evo_antigravity_hook.mjs`，并融合 `embedded-power-firmware-kit` `sync-plugins.mjs`（403L）实体镜像范式。
