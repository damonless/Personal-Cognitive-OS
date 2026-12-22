---
id: pcos-plan-0007-incremental-edge-resolution-sla
type: plan
title: "PCOS 推进计划书 · PLAN-0007：万级语料增量边解析 SLA-3 修复与索引边界加固"
status: completed
updated: 2026-12-22
summary: 修复远端 CI 10,000 篇基准 SLA-3 单文件增量更新超标问题，通过 doc_aliases 与 edges.target_key 落地增量边解析，并一并闭环 DEF-031 与 DEF-032。
tags:
  - plan
  - index-engine
  - performance
  - sla-3
  - edge-resolution
  - traceability
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0007：万级语料增量边解析 SLA-3 修复与索引边界加固（Target: `v1.4.0`）

> **计划编号**：`PLAN-0007` · **文件命名**：`docs/plans/PLAN-0007-incremental-edge-resolution-sla.md` · **目标版本**：`v1.4.0` · **状态**：`completed`（`v1.4.0` 已发布 · 见 [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)）
> **基线 Commit**：`a71a0b0`（`v1.4.0` 预发布基线） · **立项时间**：`2026-12-22 14:46 +08:00` · **动工时间**：`2026-12-22 14:46 +08:00` · **完工时间**：`2026-12-22 15:11 +08:00`

---

## 1. 背景与问题清单（Why）

基线提交 `a71a0b0` 推送远端触发 GitHub Actions CI Run `50992009118` 后，`governance-gate`、`typecheck`、`test-matrix (windows-latest)` 与 `test-matrix (ubuntu-latest)` 4 项全绿，但 `benchmark-gate`（10,000 篇文档、44,950 条边）在 **`SLA-3`**（单文件增量更新 `<= 50 ms P95`）确定性失败（`P50=168.532 ms / P95=175.991 ms / Max=189.505 ms`）。本计划保持已完工的 [`PLAN-0006`](PLAN-0006-audit-remediation-and-gate-hardening.md) 冻结不变，独立收口 `DEF-033` 及同模块 2 项遗留问题（`DEF-031`、`DEF-032`）：

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `DEF-033` | 10,000 篇文档 / 44,950 条边下，单文件增量更新 `SLA-3` 实测 `P50=168.532 ms / P95=175.991 ms`（超 `<= 50 ms` 阈值 3.5 倍）；300 篇 `--self-test` 无法暴露 | `packages/index-engine/src/sync-store.ts:268` 在 `upsertedCount > 0 \|\| plan.toDelete.length > 0` 时无条件调用全表 `resolveAllEdges(db)`，每次单文件修改仍全量读取并排序 10,000 篇 `documents`、构建 70,000 项别名 `Map`、扫描并无差别执行 44,950 次 `UPDATE edges` | `P0` | `@pcos/index-engine` |
| `DEF-031` | 同名或同词干多候选（`candidates.length > 1`）双链解析时，若源卡自身排在 `ranked[0]`，有效指向另一张同词干卡的边被错误置为 `null` | `packages/index-engine/src/edge-resolver.ts:113-126` 先对全部候选排序取 `ranked[0]`，后检查 `picked !== edge.src_doc_key`，未在排序前排除 `src_doc_key` | `P2` | `@pcos/index-engine` |
| `DEF-032` | 脏目录增量扫描中，包含下划线 `_` 或 `%` 的目录名会宽匹配同长前缀兄弟目录文档 | `packages/index-engine/src/sync-dirty-helpers.ts:90-95` 拼接 `rel_path LIKE ?`（`${clean}/%`）时未转义通配符 `_`/`%` 且缺少 `ESCAPE '\\'` | `P2` | `@pcos/index-engine` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边零三方依赖 DAG；单文件 `<= 400` 物理行软目标（CI `600` 行硬上限）；单函数 `<= 50` 行；`palace.db` / `telemetry.db` 物理分离；Meta-MCP 严格 5 工具；公开仓 100% 隐私脱敏；保持增量边解析与 `resolveAllEdges` 结果逐位等价（`[incremental-edge-sla3-parity]`）。
- **Explicit Non-Goals（明确不做）**：
  - 不变更 MCP 工具协议、CLI 命令参数或 `palace.yaml` Schema；
  - 不修改 `benchmarks/` 阈值或放宽 `SLA-3 <= 50 ms` 硬门禁；
  - 不触碰 `@pcos/index-engine` 之外的任何业务代码或存量重构。

---

## 3. 最小修复与变更方案（What & How）

| 编号 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `DEF-033` | `packages/index-engine/src/db.ts` | 新增 `doc_aliases(alias_key, doc_key)` `WITHOUT ROWID` 索引表与 `edges.target_key` 列（`schema_version = '3'`）及惰性回填标记 `alias_index_ready`；兼容存量 `.pcos/palace.db` 原地升级 | 向后兼容，首次打开旧库自动惰性回填 |
| `DEF-033` + `DEF-031` | `packages/index-engine/src/edge-resolver.ts` | 导出 `normalizeTargetRef`、`computeDocAliases`、`ensureAliasIndexReady`、`resolveIncrementalEdges`；抽出 `pickTargetDocKey` 在排序前排除 `src_doc_key`（闭环 `DEF-031`）；全量与增量路径均仅在 `resolved_doc_key` 实值变更时执行 `UPDATE` | 小批量（`<= 64` 篇文档且 `<= 400` 别名）走 `O(k log N)` 增量路径，超限或全量重建回退 `resolveAllEdges` |
| `DEF-033` | `packages/index-engine/src/sync-store.ts`<br>`packages/index-engine/src/kit-projector.ts`<br>`packages/index-engine/src/index.ts` | 写入文档与虚拟套件文档时同步维护 `doc_aliases` 与 `edges.target_key`；事务前采集删改文档与 `prevAtPath` 旧/新别名集合，提交后调用 `resolveIncrementalEdges` | 保持 `purgeMount` 与全量冷重建走 `resolveAllEdges` |
| `DEF-032` | `packages/index-engine/src/sync-dirty-helpers.ts` | `loadExistingDocsForDirs` 使用 `rel_path LIKE ? ESCAPE '\\'` 并转义 `\`、`%`、`_` | 零破坏，消除目录名通配符宽匹配 |
| 验证 | `packages/index-engine/tests/incremental-edge-and-dirty-escape.test.ts` | 覆盖 `DEF-031` 自链排除、`DEF-032` 通配符转义、`DEF-033` 增改删/改名/降级/`prevAtPath`/旧库回填与 `resolveAllEdges` 逐行等价性 | 纯新增测试文件 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Step 1 | `2026-12-22 14:46` | `2026-12-22 15:08` | `9433dd3` | `multi` (`index`, `docs`, Tier 2) | 实现 `DEF-031`..`DEF-033`、补充 3 项回归单测、通过本地 10,000 篇全量 SLA 压测（`SLA-3 P95=13.438 ms`），并获远端 CI Run `50997076244` `5/5 PASS` |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors)`
- `npm.cmd test`: `PASS (Batch 1 213/213, Batch 2 63/66 + new suite 3/3 = 279/282, 0 fail, 3 env skips)`
- `npm.cmd run bench`（10,000 篇全量 North Star SLA）: `PASS (7/7 SLAs met: SLA-1 12162.302ms, SLA-2 P95=4.068ms, SLA-3 P50=5.44ms/P95=13.438ms/Max=22.212ms, SLA-4 P95=76.794ms, SLA-5 647t, SLA-6 P95=374.076ms, SLA-7 P95=39.811ms)`
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: `limits 0 warnings / 0 blocks; guard OK (446 files checked, mode=public-repo); check:commits PASS (128 commits checked)`
- 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: `5/5 PASS（Run 50997076244：governance-gate, typecheck, windows-latest, ubuntu-latest, benchmark-gate；SLA-1 6129.23ms, SLA-2 P95=0.428ms, SLA-3 P50=1.457ms/P95=1.963ms/Max=5.441ms, SLA-4 P95=52.033ms, SLA-5 645t, SLA-6 P95=64.535ms, SLA-7 P95=7.43ms CLI=28.111ms）`

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：`git revert <fix-sha>` 回退至基线 `a71a0b0`。
- **索引回滚**：`.pcos/palace.db` 属纯文本可重建索引，随时可通过 `pcos index --rebuild` 无损重建。
