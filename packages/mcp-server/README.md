# `@pcos/mcp-server`

- **Pkg Layer**: Pkg Layer 4（薄协议路由层，依赖 `@pcos/contracts`、`@pcos/palace-fs`、`@pcos/telemetry`、`@pcos/index-engine`、`@pcos/anchor-ast`、`@pcos/runtime-exec`、`@pcos/host-sync`、`@pcos/curator`；其中 `@pcos/palace-fs` 与 `@pcos/anchor-ast` 用于 `pcos_inspect` 只读切片与按需 AST 验鲜，`@pcos/host-sync` 用于偏好 1 秒同步/撤销路由，`@pcos/telemetry` 用于召回遥测写回，所有知识写入与 5 态演化统一经 `@pcos/curator` 代理过门禁）
- **Canonical Scope**: `mcp`
- **职责**: 暴露精简 Meta-MCP 5 工具协议（`pcos_search`、`pcos_inspect`、`pcos_run`、`pcos_propose`、`pcos_curate`），承接 `L0/L1/L2` 渐进披露、`section/line` 精确切片、5 态动态演化映射（H4-A）、`AssetProvider` 资产定位（吸收 `kb_asset_locate`，H8-A）、Ring 过滤与低 Token 预算控制。严禁在路由层堆砌业务逻辑。
- **EvoKernel 处置**: 复用 Meta-MCP 极简工具协议思想并融合 `legacy-kb-mcp` 切片能力；彻底废弃 4,081L `src/mcp/handlers.ts` 与 `src/mcp/proxy.ts`（H12-A），重写薄路由。
- **宫殿微工具自动装配（PLAN-0002）**：`createMcpRuntimeContext` 默认启用 `loadPalaceTools`（可传 `loadPalaceTools: false` 关闭），于启动时自动调用 `sandbox.registerPalaceToolsDir("<palaceRoot>/90-Capabilities/tools")`，使宫殿本地微工具可直接经 `pcos_run` 调度执行。
- **v1.4.0–v1.5.0 新增能力**：`pcos_curate` 支持 `reflect_brief`（只读 `<1,500t` 简报，可选 `target_mount`）及 `decay_audit` 参数 `decay_mode`（`activity | recall_only`）与 `grace_days`（默认 14）；`pcos_propose` 返回非阻塞 `ring2_weave_hint`；配置热重载采用 `build-before-swap` 原子切换。
