---
id: pcos-plan-0005-essence-palace-and-orthogonal-rings
type: plan
title: PCOS 推进计划书 · PLAN-0005：正交四环、高信噪比检索与双层精炼融合管道
status: completed
updated: 2026-12-22
summary: 基于 ADR-0002 分三波修复 12 项内核/集成缺陷，落地正交四环派生、CJK 二元分词检索、同级双链巡航、微工具直通与无损 IR 多对多融合管道。
tags:
  - plan
  - architecture
  - orthogonal-rings
  - search
  - distillation
  - fidelity-gate
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0005：正交四环、高信噪比检索与双层精炼融合管道（Target: `v1.4.0`）

> **计划编号**：`PLAN-0005` · **文件命名**：`docs/plans/PLAN-0005-essence-palace-and-orthogonal-rings.md` · **目标版本**：`v1.4.0` · **状态**：`completed`（`v1.4.0` 已发布 · 见 [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)）
> **基线 Commit**：`027ba46`（`v1.3.0`） · **立项时间**：`2026-12-21 10:55 +08:00` · **动工时间**：`2026-12-21 10:55 +08:00` · **完工时间**：`2026-12-21 11:48 +08:00`

---

## 1. 背景与问题清单（Why）

依据 [`../adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](../adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) 与多会话调用实盘抽检，汇总 12 项通用内核与生态集成根因（已 100% 脱敏）：

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | 业务包启用读时 Schema Adapter 后，原生 `code_anchors`、数组型 `asset_refs`、`links`、`caused_by`、`updated` 与嵌套 `ext` 被静默抹除 | `packages/palace-fs/src/hydrator.ts` `applySchemaAdapter` 仅投影适配器白名单单值字段，覆盖原生 Core 6 扩展字段与更新时间 | `P0` | `@pcos/palace-fs` |
| `I-02` | `ai_distilled` 提案传入 `frontmatter.status: "active"` 可绕过 `05-Inbox` 隔离门禁；`update/supersede` 忽视 `auto_confirm` | `packages/curator/src/context.ts` `buildCoreFrontmatter` 优先采用调用方 `status`；`propose-dispatch.ts` 硬编码 `humanConfirmed: true` | `P0` | `@pcos/curator` |
| `I-03` | 宿主偏好同步无 Token 预算上限，长画像档案全量注入宿主规则块挤占上下文（`DEF-009`） | `packages/host-sync/src/antigravity.ts` 未设置默认 `maxTokens` 上限；`preferences.ts` 跨环策略解析未接线运行期 | `P0` | `@pcos/host-sync`, `@pcos/curator` |
| `I-04` | 单仓业务胶囊 `templates/` 脚本被扫入索引污染搜索 | `packages/index-engine/src/cold-sync.ts` 仅默认排除 `95-Templates` 与旧版适配器模板目录，漏排 `templates/` | `P1` | `@pcos/index-engine` |
| `I-05` | 批量原地修改 `>200` 文件且 `dirtyDirs.size === 0` 时抛空 SQL `AND ()` 并丢失脏文件集合（`DEF-010`） | `packages/index-engine/src/sync-store.ts` `loadExistingDocsForDirs` 未拦截空 `clauses`；`lazy-sync.ts` 在提交前过早清空脏集 | `P1` | `@pcos/index-engine` |
| `I-06` | `PreInvocation` Hook 同轮多步冷启重复注入、使用弃用字段并向只读子代理误注写入提示（`DEF-011`） | `packages/host-sync/src/hook/entry.ts` 缺少首步与只读态门控，未切换 `systemMessage`；`sandbox.ts` 缺少成功运行遥测 | `P1` | `@pcos/host-sync`, `@pcos/runtime-exec`, `@pcos/telemetry` |
| `I-07` | 默认安装 4 个缺失 CLI 的空壳外部技能及重复画布技能（`DEF-013`） | `integrations/obsidian/skills-manifest.json` 未将可选 CLI 包装技能与重复视觉技能分流至 `optional_skills` | `P2` | `tooling` |
| `I-08` | 挂载级 `ring` 将 `10-Self` 与项目/规则/领域混标为 `ring-0`；启用态内置 `kits/*` 文档未投影入索（`DEF-012`） | `palace.db` 缺乏按目录/类型派生的 `effective_ring` 列；`packages/mcp-server/src/context.ts` 仅向沙盒注册套件工具 | `P1` | `@pcos/palace-fs`, `@pcos/index-engine`, `@pcos/gatekeeper`, `@pcos/mcp-server` |
| `I-09` | 检索缺乏中文二元分词与英汉边界切分、`L0` 缺各环入口保底、`L1` 无门槛 `OR` 凑数且混入运行态账本/跨仓记忆（`DEF-014`） | `packages/index-engine/src/search.ts` 未接入分词增强、默认未锁 `status='active'`、未按 `repo_id` 隔离 `ring-3`、无 `recommended_tools` 槽位 | `P1` | `@pcos/index-engine`, `@pcos/mcp-server`, `@pcos/contracts` |
| `I-10` | 入边查询不解析中文词干双链，`pcos_inspect` 不返回图谱邻居 | `packages/index-engine/src/graph.ts` 仅按裸 ID/键查询 `edges` 且未持久化 `resolved_doc_key`；`handle-inspect.ts` 缺 `peers` 字段 | `P1` | `@pcos/index-engine`, `@pcos/mcp-server` |
| `I-11` | 编目加工台生成的冷资产 URI 丢失单仓对称子库前缀且无 `--mount` 参数，导致 100% 断链 | `integrations/cataloging-workbench/` `vault_locker.py`、`card_builder.py` 与 `cli.py` 未适配单仓多环对称分区 | `P0` | `tooling` |
| `I-12` | 表格/PDF 提取器硬截断、未展开合并格与转义格内换行，且缺乏保真校验与批量原子融合写入 | `extractors.py` 存在 `80×12` 与 `10` 页截断；`@pcos/gatekeeper` 缺 `fidelity-gate`；`@pcos/curator` 缺 `operations[]` 批量事务 | `P0` | `tooling`, `@pcos/gatekeeper`, `@pcos/curator`, `kits` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边零三方依赖 DAG；单文件 `<= 400` 物理行软目标（CI `600` 行硬上限）；单函数 `<= 50` 行；`palace.db` / `telemetry.db` 物理分离；Meta-MCP 严格锁定 5 工具总数；`integrations/` 零导入 `packages/*/src/`；公开仓 100% 隐私脱敏。
- **Explicit Non-Goals（明确不做）**：
  - 不在引擎仓库内置任何私有/雇主宫殿数据或外部 LLM API Key；
  - 不引入运行时 `pack.yaml` 第二真源；
  - 不破坏 `<mount_id>:<doc_id>` 寻址或 7 步 `pcos unmount --purge` 契约；
  - 不在 `integrations/cataloging-workbench` 中绕过 `pcos` CLI 直写 `.pcos/*.db`。

---

## 3. 分波最小变更方案（What & How）

| 波次 | 编号 | 目标文件 | 改动摘要 | 兼容性评估 |
| :---: | :---: | :--- | :--- | :--- |
| **Phase 0** | 契约 | `docs/adr/ADR-0002-*.md`, `docs/01-PRD.md`, `docs/10-*.md`, `schemas/*.json`, `packages/contracts/src/types/*.ts` | 回流修订 PRD/蓝图；向后兼容扩展 `ring_routes`、`repo_id`、`ext_filter`、`recommended_tools`、`peers`、`operations[]`、`fact_ledger` | 全新增字段可选，`tool_count` 保持 `5` |
| **Wave 1** | `I-01`..`I-07` | `hydrator.ts`, `cold-sync.ts`, `sync-store.ts`, `lazy-sync.ts`, `context.ts`, `propose-dispatch.ts`, `preferences.ts`, `antigravity.ts`, `hook/entry.ts`, `sandbox.ts`, `skills-manifest.json` | 适配器字段透传、排 `templates/`、修 `DEF-010`、封堵 `ai_distilled`/`humanConfirmed` 越权、接通跨环策略解析、落实 `DEF-009`/`DEF-011`/`DEF-013` 与运行成功遥测 | 保持既有 5 工具协议与测试语义兼容 |
| **Wave 2** | `I-08`..`I-10` | `[NEW] ring-deriver.ts`, `[NEW] cjk-tokenizer.ts`, `[NEW] search-scoring.ts`, `[NEW] tool-recommender.ts`, `db.ts`, `abstraction-gate.ts`, `search.ts`, `graph.ts`, `mcp-server/src/*` | 派生并持久化 `effective_ring`、虚拟投影 `kits/*`（`DEF-012`）、落地二元分词与英汉切分、修 `DEF-014` 与 `repo_id` 隔离折叠、归一化双链 `peers` 与 `recommended_tools` | 旧索引重建即迁移；`mount_id` 不变 |
| **Wave 3** | `I-11`..`I-12` | `integrations/cataloging-workbench/*`, `[NEW] ir_extractor.py`, `[NEW] fact_ledger.py`, `[NEW] stage_probe.py`, `[NEW] fidelity-gate.ts`, `[NEW] propose-batch.ts`, `[NEW] distill-and-weave.md` | 修复对称子库与 `--mount`、无损展开合并格与换行 IR、确定性 Fact Ledger、`pcos-catalog stage`、机械保真门与防孤岛双链门禁、单事务 `operations[]` 及条件式收尾轻提醒 | 保留旧 `catalog` 子命令兼容，新增 `stage` 主路径 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Phase 0 | `2026-12-21 10:55` | `2026-12-21 11:02` | `2ccd1e1` | `multi` (Tier 2) | ADR-0002、PLAN-0005 与 v1.4 契约/类型/测试全绿（`22/22`） |
| Wave 1 | `2026-12-21 11:02` | `2026-12-21 11:12` | `8ed47c3` | `multi` (Tier 2) | 适配器透传、`ai_distilled` 收口、`DEF-009`..`DEF-011` & `DEF-013` 闭环（`196/196 + 54/54`） |
| Wave 2 | `2026-12-21 11:12` | `2026-12-21 11:30` | `959a1bf` | `multi` (Tier 2) | 正交 `effective_ring`、CJK 二元分词、`kits/*` 投影（`DEF-012`）、`DEF-014` 与 `PeerGraph`（`196/196 + 59/59`） |
| Wave 3 | `2026-12-21 11:30` | `2026-12-21 11:44` | `1314ea6` | `multi` (Tier 2) | 无损 IR/Fact Ledger/`stage`、`fidelity-gate`、原子 `operations[]`、条件式附件轻提醒与 5 份 MCP  schema 同步 |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors)`
- `npm.cmd test`: `B1 196/197 -> batch-and-fidelity 1/1 PASS (197/197); B2 57/57 PASS (3 env skips)`
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: `limits 0 warnings / 0 blocks`; `guard OK (431 files checked)`; `commits OK`
- `node benchmarks/run-sla-benchmarks.mjs --self-test`: `PASS (7/7 SLAs: SLA-1 300.8ms, SLA-2 P95=3.98ms, SLA-3 P95=10.68ms, SLA-4 P95=5.23ms, SLA-5 641t, SLA-6 P95=706.5ms, SLA-7 P95=52.0ms)`
- `uv --directory integrations/cataloging-workbench run --extra dev python -m pytest -q`: `PASS (9/9 in 2.18s)`
- Private runtime acceptance (desensitized aggregate metrics): `0` raw snapshots indexed, `0` placeholder `auto-*` IDs remaining, non-hub active Ring 1/2 orphan rate `0.39%`, real 10-query retrieval benchmark `9/10` (`90%`) Top-3 precision with deterministic micro-tool recommendations, and host instruction block `1,334 <= 1,500` tokens.

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：逐波独立提交，支持 `git revert <wave-first-sha>^..<wave-last-sha>` 或回退至基线 Tag `v1.3.0`（`027ba46`）。
- **索引与数据回滚**：`palace.db` 随时可通过 `pcos index --rebuild` 从纯文本无损重建；批量写入与宫殿治理前建立 Git 标签与 `.pcos/telemetry.db` 写前快照。
