---
id: pcos-plan-0000-template
type: template
title: PCOS 推进计划书模板（PLAN-NNNN）
status: active
updated: 2026-12-09
summary: 标准化记录 PCOS 内核缺陷修复与演进的根因分析、架构边界、最小方案、动工/完工时间、Commit 与验证证据。
tags:
  - plan
  - template
  - traceability
  - governance
visibility: personal
editable: human-owned
---

# PCOS 推进计划书 · PLAN-NNNN：<变更标题>（Target: `vX.Y.Z`）

> **计划编号**：`PLAN-NNNN` · **文件命名**：`docs/plans/PLAN-NNNN-<slug>.md` · **目标版本**：`vX.Y.Z` · **状态**：`draft | in-progress | verified | closed`
> **基线 Commit**：`<sha>`（`<tag>`） · **立项时间**：`YYYY-MM-DD HH:MM +08:00` · **动工时间**：`YYYY-MM-DD HH:MM +08:00` · **完工时间**：`YYYY-MM-DD HH:MM +08:00`

---

## 1. 背景与问题清单（Why）

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | `<客观可复现现象>` | `<代码级精确根因>` | `P0 / P1 / P2` | `<受影响包或契约>` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边 DAG、单文件 ≤ 600 物理行、核心包零三方运行时依赖、`palace.db` / `telemetry.db` 物理分离、公开仓零雇主脱敏红线。
- **Explicit Non-Goals（明确不做）**：
  - `<列出能力边界外或暂缓事项>`

---

## 3. 最小修复与变更方案（What & How）

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `I-01` | `<rel/path.ts>` | `<最小无破坏改动说明>` | `<是否影响既有测试/契约>` |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Step 1 | `YYYY-MM-DD HH:MM` | `YYYY-MM-DD HH:MM` | `<sha>` | `fix(<scope>)` | `<测试命令与通过数>` |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: `<结果>`
- `npm.cmd test`: `<通过/失败/跳过数>`
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: `<结果>`
- `node benchmarks/run-sla-benchmarks.mjs --self-test`（如涉及性能/索引）: `<结果>`
- 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: `<Run ID / 结论>`

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：`git revert <first_sha>^..<last_sha>` 或回退至基线 Tag `<tag>`。
- **数据/配置回滚**：`<说明对 palace.yaml / .pcos / 宿主配置的可逆恢复方式>`。
