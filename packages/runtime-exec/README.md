# `@pcos/runtime-exec`

- **Pkg Layer**: Pkg Layer 2（依赖 `@pcos/contracts`、`@pcos/telemetry`）
- **Canonical Scope**: `exec`
- **职责**: 受控微工具沙盒执行（强制 `--self-test` 协议、5s 超时、环境变量净化、Windows/POSIX 进程树彻底清理）与双语纠偏/复盘信号识别引擎。
- **EvoKernel 处置**: 拆解迁移复用 `src/core/sandbox.ts`（755L）与 `src/core/hook-engine.ts`（309L）。
- **宫殿微工具清单加载（PLAN-0002）**：导出 `parsePalaceToolManifest`、`extractPalaceToolSpecs` 与 `ToolSandbox.registerPalaceToolsDir`，自动扫描 `<palaceRoot>/90-Capabilities/tools/*/manifest.json`（兼容 `entrypoint` / `entry_script` 与缺省 `--self-test`），强制按工具子目录执行 `realpath` 越界隔离并保留 Ring 1 套件与显式注册工具的最高优先级。
- **v1.4.0–v1.5.0 新增能力**：`tool-discovery.ts` 统一支持多挂载微工具发现（`<mount_id>/<tool_id>`）；`tool-suggestions.ts` 在 `PCOS_ERR_NOT_FOUND` 时返回最多 3 个基于 Damerau-Levenshtein 距离的相近 `tool_id` 提示。
