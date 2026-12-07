---
id: pcos-doc-08-release-v1-acceptance
type: report
title: Personal Cognitive OS（PCOS）v1.0.0 发布验收报告（S18）
status: active
updated: 2026-12-04
summary: 记录 PCOS v1.0.0 万级文档 North Star SLA 压测结果、AC-01~AC-24 全量验收证据、真实项目闭环演练、Q10-A 外置 UI 评估与旧版清理请示清单。
tags:
  - release
  - v1.0.0
  - acceptance
  - benchmark
  - sla
  - s18
visibility: personal
editable: human-owned
---

# 08 — PCOS `v1.0.0` 发布验收报告（Phase 3 S18）

> **发布基线**：`v1.0.0`（`main` 分支）· Node `>= 22.5` ESM + strict TS + `node:sqlite` + `node:test` · 11 包严格无环 DAG（`packages/*` 零三方运行时依赖）
> **全量测试结果**：实盘 `PCOS_LIVE_JOWI_ROOT=D:\KnowledgeBase` + `PCOS_LIVE_ASSETS_ROOT=C:\Users\Administrator\Desktop` 运行 `npm.cmd test` **158/158 通过**（`118 + 40`，0 fail，0 skipped）；`D:\KnowledgeBase` `git status --porcelain` 为空（0 字节改写）。

---

## 1. 万级文档（10,000 Docs）North Star SLA 压测结果

复现命令：`npm.cmd run build && npm.cmd run bench`（合成语料 `seed = 20261202`：`8,000` Ring 0 + `1,000` Ring 2 employer + `1,000` Ring 2 personal = `10,000` 篇，含 `42,250` 条图谱边与 ~10% 无 Frontmatter Auto-Hydration 笔记；另建 `305` 提交 / `12` Annotated Tags 合成 Git 仓；每项延迟热身 3 轮后取 50 次采样）。

| 基准项 | 硬阈值 | 实测指标 | 结果 |
| :--- | :--- | :--- | :---: |
| **SLA-1：冷启动全量重建 `.pcos/palace.db`** | `< 15,000 ms` | **9,825.576 ms**（`10,000` 篇，`42,250` 边） | **PASS** |
| **SLA-2：零守护惰性无变更检测（P95）** | `< 5 ms` | **P95 = 3.876 ms**（watch `0.201` / cold `3.876` / hook `3.46`） | **PASS** |
| **SLA-3：单文件增量 UPSERT（P95）** | `<= 50 ms` | **P50 = 5.239 ms / P95 = 11.232 ms**（Max `49.211 ms`） | **PASS** |
| **SLA-4：双 FTS5 + `<3` CJK + 双语检索（P95）** | `<= 100 ms` | **P50 = 44.108 ms / P95 = 74.533 ms**（Max `83.345 ms`） | **PASS** |
| **SLA-5：AI 冷启动零上下文税（`L0` + `L1`）** | `<= 2,500 tokens` | **`762 tokens`**（`L0 = 483t` + `L1 = 279t`，Hook `0t`） | **PASS** |
| **SLA-6：`git-context.mjs --brief`（305 提交 / 12 Tag）** | `<= 1,000 ms` 且 `<= 8,000 字符` | **P95 = 750.848 ms / 7,960 chars** | **PASS** |
| **SLA-7：偏好 1 秒撤销 + 宿主同步（`pcos undo-pref`）** | `<= 1,000 ms` | **P50 = 39.925 ms / P95 = 70.273 ms**（CLI `62.127 ms`） | **PASS** |

---

## 2. 全量验收标准核查矩阵（AC-01 ~ AC-24）

| AC 编号 | 验收项 | 核查命令 / 测试证据 | 结论 |
| :---: | :--- | :--- | :---: |
| **AC-01** | 600 物理行反巨石门禁 | `npm.cmd run check:limits` → `OK (0 warnings, 0 blocks)` | **PASS** |
| **AC-02** | 11 包严格 DAG 与零三方依赖 | `check-file-limits.mjs` + `ring1-kits-s15.test.ts`（0 循环/越层/深导/三方依赖） | **PASS** |
| **AC-03** | Agent-Native Commit 门禁 | `npm.cmd run check:commits`（51/51 OK）+ `governance-scripts.test.mjs` | **PASS** |
| **AC-04** | 冷启动 Git 上下文性能 | `SLA-6`（305 提交 / 12 Tag：P95 `750.848 ms`，`7,960 chars`） | **PASS** |
| **AC-05** | `PCOS-YAML-1.0` 确定性 | `packages/palace-fs/tests/yaml.test.ts` | **PASS** |
| **AC-06** | 人类零摩擦 Auto-Hydration | `hydration-and-jowi.test.ts` + `SLA-1` 10k 语料库 | **PASS** |
| **AC-07** | Jowi 267 篇零改写兼容 | `search-and-jowi.test.ts` + `multi-mount-and-jowi.test.ts`（`D:\KnowledgeBase` `git status` 为空） | **PASS** |
| **AC-08** | Ring 2 物理卸载与 `gated-rw` | `multi-mount-and-jowi.test.ts` + `real-project-lifecycle.test.ts` | **PASS** |
| **AC-09** | `AssetProvider` 密级与原子写 | `assets-atomic-trash.test.ts` + `real-project-lifecycle.test.ts` | **PASS** |
| **AC-10** | 物理分库隔离与无损重建 | `index-engine.test.ts` + `telemetry.test.ts` | **PASS** |
| **AC-11** | 零守护 `<5ms` 惰性检测 | `SLA-2`（10k 规模 P95 `3.876 ms`）+ `hook.test.ts` | **PASS** |
| **AC-12** | 增量更新与双 FTS5 延迟 | `SLA-3`（P95 `11.232 ms`）+ `SLA-4`（P95 `74.533 ms`） | **PASS** |
| **AC-13** | 零上下文税预算硬上限 | `SLA-5`（`762 tokens`）+ `evolution-gatekeeper-mcp.test.ts` | **PASS** |
| **AC-14** | 多语言 AST 精度与零拖累 | `extract-c-cpp.test.ts` + `extract-multilang.test.ts` + `freshness-verifier.test.ts` | **PASS** |
| **AC-15** | Gatekeeper 8 段阻断覆盖 | `abstraction-and-authority.test.ts` + `security-and-redos.test.ts` + `pipeline-and-snapshot.test.ts` | **PASS** |
| **AC-16** | `hard-invariant` 防僵化 | `preferences.test.ts` + `evolution-gatekeeper-mcp.test.ts` | **PASS** |
| **AC-17** | 微工具沙盒隔离与强杀 | `packages/runtime-exec/tests/sandbox.test.ts` + `windows-hooks-mirror-sandbox.test.ts` | **PASS** |
| **AC-18** | 双脑 Librarian 来源分流 | `librarian.test.ts` + `real-project-lifecycle.test.ts` | **PASS** |
| **AC-19** | 5 态演化事务原子性 | `evolution.test.ts` + `evolution-gatekeeper-mcp.test.ts` | **PASS** |
| **AC-20** | 180 天衰变与冲突三选一 | `audits.test.ts` + `preferences.test.ts` | **PASS** |
| **AC-21** | 偏好 1 秒撤销 | `SLA-7`（P95 `70.273 ms`，CLI `62.127 ms`）+ `antigravity-adapter.test.ts` | **PASS** |
| **AC-22** | 实体镜像与 S14 5 项切换 | `mirror.test.ts` + `windows-hooks-mirror-sandbox.test.ts` + S14 5 项实盘切换已生效 | **PASS** |
| **AC-23** | Ring 1 套件与客户查询 | `ring1-kits-s15.test.ts` + `ring1-kits-s16.test.ts`（含 live `kb_lookup_customer("泽塔")`） | **PASS** |
| **AC-24** | 多宿主与 `gdrive://` 联邦 | `multi-host-adapters.test.ts` + `federated-search.test.ts` + `multi-host-and-gdrive-federation.test.ts` | **PASS** |

---

## 3. 真实项目全周期闭环演练摘要

[`tests/e2e/real-project-lifecycle.test.ts`](../tests/e2e/real-project-lifecycle.test.ts) 在隔离临时仓执行 6 阶段无 Mock 闭环：

1. **项目接入**：`pcos init` → 挂载只读 Ring 2 参考包 → `pcos bootstrap --kit software-engineering` 生成 `.agents/PROFILE.md`、Ring 3 实体镜像（逐文件 `isSymbolicLink() === false`）与 `70-Projects/<slug>/PROJECT_STATE.md`。
2. **有环 PRD ⇄ ADR**：经 `PcosMcpServer` JSON-RPC 写入 PRD 与带 `caused_by` 的 ADR，调用 `pcos_run` 执行 `software-engineering/adr-backflow-check` 验证通过。
3. **双脑图书管理员与 AI 隔离**：`05-Inbox/incoming/` 触发 `PreInvocation` Hook（`<5ms`）→ `pcos ingest` 上架 `50-Research/` → `ai_distilled` 规则强制落入 `05-Inbox/` 隔离态 → `pcos_curate move` 附 `expected_sha256` 晋升 `80-Domains/`。
4. **代码锚点记忆与 AST 验鲜**：写入 `70-Projects/<slug>/memories/`（零污染目标代码仓）→ `pcos_inspect` 判定 `fresh` → 变更函数签名后判定 `stale` → `pcos_propose supersede` 升级恢复 `fresh`。
5. **偏好捕获、多宿主同步与 1 秒回滚**：`explicit_preference` 同步 Antigravity / Claude Code / Windsurf（`≤ 6,000` 字符）→ `pcos sync --check` 退出码 `0` → `pcos undo-pref` 于 `≤ 1,000 ms` 完成回滚。
6. **健康审计、软删与干净卸载**：`pcos doctor --json` / `pcos stats --json` 通过 → `pcos_curate retire` 移入 `.pcos/trash/` → `pcos unmount` 后 `palace.db` 零残余且 Ring 2 源文件零改写。

---

## 4. Phase 3+ 独立只读外部 UI 评估（Q10-A）

- **评估结论**：**暂缓立项（DEFER）** `[置信度: HIGH (≥80%)]`。
- **依据**：Obsidian（Dataview / Omnisearch / Templater）已覆盖日常编辑与视图需求，`pcos doctor --json` / `pcos stats --json` 与 `pcos_inspect` 已覆盖运行态排查；现阶段立即自建外置看板将引入额外前端维护成本，且历史上 EvoKernel 内嵌 `~9,100L` UI 已被实证为冗余包袱。
- **复审触发条件**：日常使用满 30–90 天后，若在遥测热力图或批量 AST 锚点清理上出现明确可量化瓶颈，再作为独立外部只读壳立项，严守 `packages/*` 零前端代码回流红线。

---

## 5. 旧版资产清理与归档评估清单（双门禁触发，零未经核验删除）

依据 [`05-EVOKERNEL-MIGRATION-PLAN.md`](05-EVOKERNEL-MIGRATION-PLAN.md) §5.3 与 [`09-REMEDIATION-AND-MIGRATION-PLAN.md`](09-REMEDIATION-AND-MIGRATION-PLAN.md)（A3 决策修订），旧版资产清理必须**同时满足两道硬门禁**：
1. **资产迁移与独立运行闭环**：全部可迁移知识库（原临时知识库与 9 个 `.evo` 源）已完成迁移至用户私有 Ring 0 宫殿并推送远端，脱离旧库独立运行下 `pcos doctor`、`pcos_search`、`pcos_inspect`（含跨仓 AST 验鲜）、`pcos_run`、`pcos_propose` 与 `pcos_curate` 全链路实测正常；
2. **观察窗与人工终审签字**：满足 S14 切换（`2026-12-03`）后的观察窗（`≥ 2026-12-17`）**或**用户在 Obsidian 与日常对话中人工抽检确认完毕后显式签字放行。

| 旧版资产路径 | 当前状态 | 建议处置时机与动作 |
| :--- | :--- | :--- |
| `C:\Users\Administrator\.gemini\backups\`（`2026-12-03` 备份） | 保留未动 | 双门禁达标并经用户终审后归档或清理 |
| `C:\Users\Administrator\.gemini\config\evo_antigravity_hook.mjs`（75 KB） | 停用未删（`hooks.json` 已切至 PCOS） | 双门禁达标并经用户终审后归档备份并移除 |
| 外部旧临时知识库与各仓历史 `.evo/` 目录 | 已完成全量迁移至私有 Ring 0 宫殿并解绑外挂，原目录只读保留 | 用户在 Obsidian 与实盘会话核验无误并显式签字后再执行移除 |
| `C:\Users\Administrator\Desktop\Tools\EvoKernel`（v0.5.0） | 50 篇历史记忆与规则已归档迁入个人宫殿，原源码仓保留未删 | 用户终审确认后可只读封存归档或按需删除 |
