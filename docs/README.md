# 文档路线图与自顶向下阅读索引

> **开发铁律**：严格自顶向下推进——Phase 1 全套蓝图（`00`–`07` + 6 份 JSON Schema）已全部定稿冻结（已于 2026-12-02 签字冻结，正式放行 Phase 2 `S4`）。

## 1. 自顶向下文档矩阵

```mermaid
flowchart LR
    D0["00-用户画像与偏好（已完成）"] --> D1["01-PRD（已冻结 v1.2）"]
    D1 --> D2["02-技术架构（已冻结 v1.0）"]
    D1 --> D3["03-用户交互（已冻结 v1.0）"]
    D1 --> D7["07-开发总计划（Phase 1 闭环）"]
    D2 --> D4["04-工程与代码规范（已冻结 v1.0）"]
    D2 --> D5["05-EvoKernel 迁移计划（已冻结 v1.0）"]
    D3 --> D6["06-测试与验收矩阵（已冻结 v1.0）"]
    D4 --> D6
    D6 --> D7
    D7 --> D10["10-四层生态全景蓝图（已冻结）"]
```

| 序号 | 文档 | 状态 | 定位与评审目标 |
| :--- | :--- | :--- | :--- |
| **00** | [`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md) | **已完成** | 沉淀用户全量工程习惯、对话偏好、命名洁癖、Commit 规范偏好与反模式红线；作为未来记忆宫殿 `10-Self/` 的 **0 号种子档案** |
| **01** | [`01-PRD.md`](01-PRD.md) | **已冻结（v1.2）** | 旗舰产品需求文档：双平面 × Ring 0~3 × L0~L2、13 宫区、有环与双脑 Librarian 工作流、5 态演化、多后端 `AssetProvider` 及 **Q1~Q10 / H1~H12 冻结结论** |
| **02** | [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) | **已冻结（v1.0）** | 详细技术架构：11 包 DAG 契约（含 H12-A 向下边）、`palace.db` vs `telemetry.db` 物理分库、Multi-Mount、增量索引算法、AST 验鲜与 Windows 实体镜像 |
| **03** | [`03-UX-INTERACTION.md`](03-UX-INTERACTION.md) | **已冻结（v1.0）** | 双面交互规范：Obsidian 四宫格/MOC 视图、Meta-MCP（`pcos_*`）渐进披露、双脑 Librarian 4 行编目单、偏好 1 行回执 + 1 秒撤销、三选一冲突裁决与 CLI `--json` 契约 |
| **04** | [`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md) | **已冻结（v1.0）** | 工程与代码红线：Agent-Native Commit 协议、15 个 Scopes、`tsconfig.base.json` 严格选项、**600 物理行与 11 包 DAG 门禁**、四层测试金字塔与 CI 流水线 |
| **05** | [`05-EVOKERNEL-MIGRATION-PLAN.md`](05-EVOKERNEL-MIGRATION-PLAN.md) | **已冻结（v1.0）** | EvoKernel v0.5（60,474L）与 `employer-kb-example` 模块级逐一拆解映射、S14 短期双跑对照验证与 5 项一次性切换 SOP 及 60 秒回滚预案 |
| **06** | [`06-TEST-AND-ACCEPTANCE.md`](06-TEST-AND-ACCEPTANCE.md) | **已冻结（v1.0）** | 全量量化验收标准（`AC-01`~`AC-24`）、EmployerKB 267 篇 6 组黄金回归基准、10,000 篇性能 SLA 压测规程与 Windows/POSIX 测试矩阵 |
| **07** | [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md) | **Phase 1–3 全部闭环（S1–S18 · `v1.0.0`）** | S1–S18 全周期开发总控盘与单卡执行计划（防漂移硬上限、启动读白名单与退出门禁） |
| **08** | [`08-RELEASE-V1-ACCEPTANCE.md`](08-RELEASE-V1-ACCEPTANCE.md) | **已发布（`v1.0.0` · S18）** | 万级文档 North Star SLA 压测结果、AC-01~AC-24 验收矩阵、真实项目闭环演练、Q10-A 评估与旧版清理清单 |
| **09** | [`09-REMEDIATION-AND-MIGRATION-PLAN.md`](09-REMEDIATION-AND-MIGRATION-PLAN.md) | **已落地（`v1.0.1` · R1–R6 & M1–M5 完成）** | `v1.0.1` 全量缺陷根因分析与修复（D-01~D-17，D-10 DEFER）、存量知识库与 9 个 `.evo` 源迁移台账、时间戳与验证闭环 |
| **10** | [`10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) | **已定稿（EC-01 ~ EC-07 拍板）** | 四层生态全景概念（工作台 × 微内核 × 编目加工台 × 原件库）、角色边界与可替换性矩阵、外部依赖分层与母仓预留结构 |
| **Plans** | [`plans/README.md`](plans/README.md) | **已启用（长期演进总索引）** | 后续所有 PCOS 内核修复与演进计划书统一索引及标准可追溯模板（[`0000-change-plan-template.md`](plans/0000-change-plan-template.md)） |
| **ADR** | [`adr/README.md`](adr/README.md) | **已初始化** | 架构决策记录库（含 `0000-template.md` 与 `caused_by` 反向回流产品设计协议） |

---

## 2. 冻结全局术语速查（全仓零分裂）

| 术语 | 唯一定义 | 严禁混用说明 |
| :--- | :--- | :--- |
| **`PCOS`** | Personal Cognitive OS（个人认知操作系统） | 简称唯一，包前缀 `@pcos/*`，CLI `pcos`，MCP 前缀 `pcos_*` |
| **`Ring 0 ~ Ring 3`** | 继承与挂载层级：`Ring 0 Personal Core` / `Ring 1 Domain Kits` / `Ring 2 Domain or Employer Packs` / `Ring 3 Workspace Live Instance` | **严禁**再写为 `L0~L3`（防止与渐进披露层级撞车） |
| **`L0 / L1 / L2`** | 渐进披露深度：`L0 Atlas 总图` / `L1 MOC+摘要索引` / `L2 正文或 section/line 切片` | 与 EvoKernel / `employer-kb-example` 保持零认知切换 |
| **Core 6 Schema** | `id`、`type`、`title`、`status`、`updated`、`summary` | 人类手写缺省走 Auto-Hydration；Agent 写入强制校验 |
| **`palace.yaml`** | 宫殿根下 **Git 跟踪** 的可迁移声明（逻辑挂载槽位、Schema 版本、Read-Time Schema Adapter） | 严禁写入本机绝对路径或密钥 |
| **`.pcos/`** | 宫殿根下 **Git 忽略** 的运行态目录（`local.yaml`、`palace.db`、`telemetry.db`、`trash/`、`cache/`） | 严禁将人类知识文档写入点目录 |

---

## 3. 文档维护纪律

1. 任何对已定稿 PRD 的架构倒逼修改，必须在 [`adr/`](adr/README.md) 新增 ADR 并标注 `caused_by` 指向对应 PRD 条款。
2. 文档中所有路径、包名、Scope 名称必须与磁盘物理目录 100% 匹配，禁止出现断链或虚构路径。
3. 所有章节遵循 STE-Lite 写作规约：短句主动语态、高密 Markdown 表格、合法 Mermaid 拓扑图，零空洞口号。
