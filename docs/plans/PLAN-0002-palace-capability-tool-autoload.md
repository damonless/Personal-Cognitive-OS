---
id: pcos-plan-0002-palace-capability-tool-autoload
type: plan
title: PCOS 推进计划书 · PLAN-0002：宫殿 90-Capabilities 微工具沙盒自动注册
status: archived
updated: 2026-12-10
summary: 修复 createMcpRuntimeContext 未扫描宫殿 90-Capabilities/tools/*/manifest.json 导致 pcos_run 返回 PCOS_ERR_NOT_FOUND 的缺陷。
tags:
  - plan
  - runtime-exec
  - mcp-server
  - capabilities
  - bugfix
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0002：宫殿 90-Capabilities 微工具沙盒自动注册（Target: `v1.2.1`）

> **计划编号**：`PLAN-0002` · **文件命名**：`docs/plans/PLAN-0002-palace-capability-tool-autoload.md` · **目标版本**：`v1.2.1` · **状态**：`closed`
> **基线 Commit**：`c9d5774`（`v1.2.0`） · **立项时间**：`2026-12-10 11:45 +08:00` · **动工时间**：`2026-12-10 11:45 +08:00` · **完工时间**：`2026-12-10 11:54 +08:00`

---

## 1. 背景与问题清单（Why）

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | 通过 `pcos_run` 调用宫殿 `90-Capabilities/tools/<tool-id>/` 下已声明的本地微工具时，沙盒返回 `PCOS_ERR_NOT_FOUND`（`Tool "<id>" is not registered in sandbox whitelist`） | `createMcpRuntimeContext`（`packages/mcp-server/src/context.ts`）仅扫描 Ring 1 `kits/*/kit.yaml`，未扫描 `<palaceRoot>/90-Capabilities/tools/*/manifest.json`；同时 `@pcos/runtime-exec` 缺少针对宫殿微工具清单（含 `entry_script` / `l0_summary` / 缺省 `--self-test`）的解析与目录注册方法 | `P0` | `@pcos/runtime-exec`、`@pcos/mcp-server` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边 DAG、单文件 ≤ 600 物理行（软目标 ≤ 400 行）、单函数 ≤ 50 行、核心包零三方运行时依赖、`palace.db` / `telemetry.db` 物理分离、`--self-test` 与 `rootDir` realpath 越界 containment 校验不变、公开仓零雇主脱敏红线。
- **Explicit Non-Goals（明确不做）**：
  - 不修改 `schemas/mcp-tools.schema.json` 或 `pcos_run` 线缆协议契约。
  - 不放宽 `--self-test` 强制校验、`sanitizeSandboxEnv` 环境变量白名单或 `resolveContainedEntrypoint` 路径逃逸拦截。
  - 不变更内置 Ring 1 `kits` 与显式 `options.registeredTools` 的最高优先级（宫殿本地工具仅在 `tool_id` 未占用时注册）。

---

## 3. 最小修复与变更方案（What & How）

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `I-01` | `packages/runtime-exec/src/tool-registry.ts` | 新增 `parsePalaceToolManifest` 与 `extractPalaceToolSpecs`，兼容 `entrypoint` / `entry_script`、缺省 `self_test_arg: "--self-test"` 与 `l0_summary` 回退描述 | 低风险；畸形 JSON、非法 runtime 或越界参数均安全跳过 |
| `I-01` | `packages/runtime-exec/src/sandbox.ts` | 新增 `ToolSandbox.registerPalaceToolsDir(palaceToolsDir)`，按 `id` 未占原则注册宫殿工具 | 低风险；不覆盖已有 `registeredTools` 或 Ring 1 kit 工具 |
| `I-01` | `packages/runtime-exec/src/index.ts` | 导出 `extractPalaceToolSpecs` 与 `parsePalaceToolManifest` | 低风险；仅增补公开导出 |
| `I-01` | `packages/mcp-server/src/context.ts` | `McpServerOptions` 增加可选 `loadPalaceTools?: boolean`，默认（`!== false`）自动调用 `registerPalaceToolsDir` | 低风险；目录不存在时静默返回空数组 |
| `I-01` | `packages/runtime-exec/tests/sandbox.test.ts`、`packages/mcp-server/tests/mcp-server.test.ts` | 补充单元测试、路径逃逸拦截测试、优先级测试与 `pcos_run` 端到端集成测试 | 零破坏；覆盖正常与异常边界 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Step 1 | `2026-12-10 11:45` | `2026-12-10 11:54` | `cbc8800` | `fix(multi)` (Tier 2) | `build`/`typecheck` 通过；`npm.cmd test` 200 pass / 0 fail / 3 env-gated skip；`check:limits` 0 warnings / 0 blocks；`check:guard` 403 files OK |
| Step 2 | `2026-12-10 11:54` | `2026-12-10 11:54` | `9795a58` | `docs(docs)` (Tier 1) | 收口 `PLAN-0002` 台账与 `docs/plans/README.md`；远端 CI Run `48467934339` 5/5 全绿 |
| Step 3 | `2026-12-10 14:40` | `2026-12-10 14:45` | `pending` | `docs(multi)` (Tier 1) | 独立红队核查 `cbc8800` 零新缺陷，修复 `PLAN-0002` Core 6 Frontmatter、回填 CI/自检实证并同步架构与包契约文档 |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: 通过（退出码 0）
- `npm.cmd test`: Batch 1 `162/162`（21 suites），Batch 2 `38/41`（4 suites，3 项 Live Legacy KB 因未设 `PCOS_LIVE_KB_ROOT` 按设计跳过），`0` 失败
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: `check-file-limits` OK（0 warnings, 0 blocks）；`pre-push-guard` OK（404 files, `public-repo`）；`check:commits` 通过（103 commits checked，0 违规）
- 独立红队复核与实时沙盒冒烟：本地宫殿 `18/18` 已注册微工具（8 套件工具 + 10 宫殿本地工具）`verifySelfTest` 全通过；`rootDir` `realpath` 越界隔离、符号链接目录过滤与 Ring 1 优先级均核验无缺陷；仅于 MCP 启动时扫描（新增工具需重载 MCP）
- 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: Run `48467934339`（`9795a58`）**5/5 全绿**（`governance-gate`、`typecheck`、`test-matrix (windows-latest)`、`test-matrix (ubuntu-latest)`、`benchmark-gate`）

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：`git revert cbc8800` 或回退至基线 Tag `v1.2.0`（`c9d5774`）。
- **数据/配置回滚**：调用方可在 `McpServerOptions` 传入 `loadPalaceTools: false` 立即关闭宫殿微工具自动加载；该改动不修改 `palace.yaml`、`.pcos/` 数据库或宿主配置。
