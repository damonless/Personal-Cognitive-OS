# 文档路线图与自顶向下阅读索引

> **开发铁律**：严格自顶向下推进——`v1.0.0`（S1–S18）、`v1.0.1` 缺陷修复与迁移、`v1.2.0`（`PLAN-0001` 四层生态与开源就绪）、`v1.3.0`（`ADR-0001` & `PLAN-0004` 单仓多环与业务胶囊架构）、`v1.4.0`（`ADR-0002`、`PLAN-0005`–`PLAN-0007` 正交四环、精炼融合与万级 `SLA-3` 修复）、`v1.4.1`（`PLAN-0008` 索引同步、门禁精度与出口密钥加固）、`v1.5.0`（`PLAN-0009` 认知飞轮、召回准确率基准、分层密钥/PII 与 L1 热路径演进）、`PLAN-0010`（`palacekernel` 单包 `npx` 分发、私词外置脱钩与三系统 CI）、`v1.6.0`（`ADR-0003` & `PLAN-0011` 零构建宣传门户、零摩擦多宿主接入、报错主动召回与治理棘轮）及 `v1.7.0`（`PLAN-0012` 仓库更名 `palacekernel`、统一跨宿主叙事、防漂移棘轮、`pcos demo` 60 秒 Aha 闭环、4 幕沙盒与 Obsidian 零 WARN 承接）均已闭环发布。

## 1. 自顶向下文档矩阵

```mermaid
flowchart LR
    D0["00-用户画像与偏好（已完成）"] --> D1["01-PRD（已冻结 v1.4）"]
    D1 --> D2["02-技术架构（已冻结 v1.2）"]
    D1 --> D3["03-用户交互（已冻结 v1.2）"]
    D1 --> D7["07-开发总计划（S1–S18 闭环）"]
    D2 --> D4["04-工程与代码规范（已冻结 v1.0）"]
    D2 --> D5["05-EvoKernel 迁移计划（已冻结 v1.0）"]
    D3 --> D6["06-测试与验收矩阵（已冻结 v1.0）"]
    D4 --> D6
    D6 --> D7
    D7 --> D10["10-四层生态全景蓝图（v1.2.0 闭环）"]
```

| 序号 | 类别 | 文档 | 状态 | 定位与评审目标 |
| :--- | :---: | :--- | :--- | :--- |
| **00** | `STD` | [`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md) | **已完成** | 沉淀用户全量工程习惯、对话偏好、命名洁癖、Commit 规范偏好与反模式红线；作为未来记忆宫殿 `10-Self/` 的 **0 号种子档案** |
| **01** | `PRD` | [`01-PRD.md`](01-PRD.md) | **已冻结（v1.4）** | 旗舰产品需求文档：双平面 × Ring 0~3（含 `ADR-0001` 双模单仓多环与 `ADR-0002` 正交四环）× L0~L2、13 宫区、双脑 Librarian 与 `reflect_brief` 周回顾飞轮、5 态演化、多后端 `AssetProvider` 及 **Q1~Q10 / H1~H12 冻结结论** |
| **02** | `ARCH` | [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) | **已冻结（v1.2）** | 详细技术架构：11 包 DAG 契约（含 H12-A 向下边）、`effective_ring` 派生、`palace.db` vs `telemetry.db` 物理分库、Multi-Mount、CJK bigram/断崖截断、零 DDL 盲区聚合、双端 18+4 密钥/PII 规则、AST 验鲜与 Windows 实体镜像 |
| **03** | `ARCH / UX` | [`03-UX-INTERACTION.md`](03-UX-INTERACTION.md) | **已冻结（v1.2）** | 双面交互规范：Obsidian 四宫格/MOC 视图、Meta-MCP（`pcos_*`）渐进披露、双脑 Librarian 4 行编目单、`reflect_brief` 周回顾与 `ring2_weave_hint` 非阻塞提示、偏好 1 行回执 + 1 秒撤销、三选一冲突裁决、单仓业务胶囊卸载与 CLI `--json` 契约 |
| **04** | `STD` | [`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md) | **已冻结（v1.0）** | 工程与代码红线：Agent-Native Commit 协议、15 个 Scopes、`tsconfig.base.json` 严格选项、**600 物理行与 11 包 DAG 门禁**、四层测试金字塔与 CI 流水线 |
| **05** | `SOP` | [`05-EVOKERNEL-MIGRATION-PLAN.md`](05-EVOKERNEL-MIGRATION-PLAN.md) | **已冻结（v1.0）** | EvoKernel v0.5（60,474L）与 `legacy-kb-mcp` 模块级逐一拆解映射、S14 短期双跑对照验证与 5 项一次性切换 SOP 及 60 秒回滚预案 |
| **06** | `STD` | [`06-TEST-AND-ACCEPTANCE.md`](06-TEST-AND-ACCEPTANCE.md) | **已冻结（v1.0）** | 全量量化验收标准（`AC-01`~`AC-24`）、`employer-kb` 267 篇 6 组黄金回归基准、10,000 篇性能 SLA 压测规程与 Windows/POSIX 测试矩阵 |
| **07** | `PLAN` | [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md) | **Phase 1–3 全部闭环（S1–S18 · `v1.0.0`）** | S1–S18 全周期开发总控盘与单卡执行计划（防漂移硬上限、启动读白名单与退出门禁） |
| **08** | `RELEASE` | [`08-RELEASE-V1-ACCEPTANCE.md`](08-RELEASE-V1-ACCEPTANCE.md) | **已发布（`v1.0.0` · S18）** | 万级文档 North Star SLA 压测结果、AC-01~AC-24 验收矩阵、真实项目闭环演练、Q10-A 评估与旧版清理清单 |
| **09** | `PLAN` | [`09-REMEDIATION-AND-MIGRATION-PLAN.md`](09-REMEDIATION-AND-MIGRATION-PLAN.md) | **已落地（`v1.0.1` · R1–R6 & M1–M5 完成）** | `v1.0.1` 全量缺陷根因分析与修复（D-01~D-17，D-10 DEFER）、存量知识库与 9 个 `.evo` 源迁移台账、时间戳与验证闭环 |
| **10** | `PRD / ARCH` | [`10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) | **已定稿（EC-01 ~ EC-07 拍板）** | 四层生态全景概念（工作台 × 微内核 × 编目加工台 × 原件库）、角色边界与可替换性矩阵、外部依赖分层与母仓预留结构 |
| **Plans** | `PLAN` | [`plans/README.md`](plans/README.md) | **已启用（长期演进总索引）** | 后续所有 PCOS 内核修复与演进计划书统一索引（含 `PLAN-0001`–`PLAN-0012`）及标准可追溯模板（[`0000-change-plan-template.md`](plans/0000-change-plan-template.md)） |
| **ADR** | `ADR` | [`adr/README.md`](adr/README.md) | **已启用（含 `ADR-0001`–`ADR-0003`）** | 架构决策记录库（含 `0000-template.md`、`ADR-0001` 单仓多环、`ADR-0002` 正交四环与双层精华提炼、`ADR-0003`［`active`］静态门户隔离与四事件无守护钩子及 `caused_by` 反向回流协议） |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.3.0.md`](releases/RELEASE-v1.3.0.md) | **已发布（`v1.3.0`）** | `v1.3.0` 版本验收报告：涵盖 `PLAN-0002`、`PLAN-0003`、`ADR-0001` 与 `PLAN-0004` 单仓多环及零残留实证 |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.4.0.md`](releases/RELEASE-v1.4.0.md) | **已发布（`v1.4.0`）** | `v1.4.0` 版本验收报告：涵盖 `ADR-0002`、`PLAN-0005`–`PLAN-0007` 正交四环、精炼融合管道、红队加固与万级 `SLA-3` 增量边解析实证 |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.4.1.md`](releases/RELEASE-v1.4.1.md) | **已发布（`v1.4.1`）** | `v1.4.1` 补丁发布报告：涵盖 `PLAN-0008`（`DEF-034`–`DEF-038 Part ①` + `WIKI-01`）索引同步、门禁精度与出口密钥加固实证 |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.5.0.md`](releases/RELEASE-v1.5.0.md) | **已发布（`v1.5.0`）** | `v1.5.0` 版本验收报告：涵盖 `PLAN-0009`（`EXT-003`–`EXT-007` + `DEF-039` + `SBX-P3`）认知飞轮、召回精度基准、分层密钥/PII 与 L1 热路径降延实证 |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.6.0.md`](releases/RELEASE-v1.6.0.md) | **已发布（`v1.6.0`）** | `v1.6.0` 版本验收报告：涵盖 `ADR-0003` & `PLAN-0011` Wave 1–4 治理棘轮、7 宿主一键接入、脱敏自检、报错主动召回与零构建 GitHub Pages 门户实证 |
| **Release** | `RELEASE` | [`releases/RELEASE-v1.7.0.md`](releases/RELEASE-v1.7.0.md) | **已发布（`v1.7.0`）** | `v1.7.0` 版本验收报告：涵盖 `PLAN-0012` Wave 1–5 仓库更名、渠道止血、防漂移 SSOT 棘轮、统一架构 C 叙事、`pcos demo` 60 秒 Aha、4 幕沙盒与 Obsidian 零 WARN 承接实证 |
| **Comparisons** | `REF` | [`COMPARISONS.md`](COMPARISONS.md) | **已发布（`v1.7.0`）** | 与 MemPalace、Mem0、Basic Memory 及 Raw Vector RAG 的 7 维能力对比矩阵、架构取舍理由与双平台 `SLA-4` 实证 |
| **Install** | `SOP` | [`INSTALL.md`](INSTALL.md) | **已发布（`v1.7.0`）** | 扩展安装与四层生态手册：离线 tarball 打包、源码构建、7 宿主 `mcp-config`/深链与 `doctor --issue-report`、Obsidian 预设、Python 编目工作台与 A/B/C 依赖边界 |
| **Roadmap** | `REF` | [`../ROADMAP.md`](../ROADMAP.md) | **已启用（公开双带路线图）** | 基于 `RELEASE` 与 `PLAN-NNNN` 派生的公开双带导航视图（已交付实证带 + 按 ROI 排序的开放议程带、4 态成熟度标签与 14 天停滞降级纪律） |

---

## 2. 7 类工程文档统一命名与分类契约

为保证 10–30 年演进与开源协作清晰可溯，全部工程文档严格划分为 **7 个互不重叠的标准家族**：

| 序号 | 统一中文名 | 统一代号 / 文件名格式 | 唯一职责（只写什么） | 演进方式 | 存放目录 |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **1** | **产品需求文档** | **`PRD`**（`PRD-<topic>.md`） | **Why & What**：产品定位、应用场景、用户工作流、功能边界与 Non-Goals（不写代码实现和排期） | 活态更新 / 版本冻结 | `docs/` |
| **2** | **技术架构设计书** | **`ARCH` / `RFC`**（`ARCH-*.md` / `RFC-NNNN-*.md`） | **How（系统级）**：模块分层、DAG、数据模型、Schema/协议设计、跨层交互（不写施工排期） | 活态更新 / 新特性用 RFC | `docs/`、`docs/rfcs/` |
| **3** | **架构决策记录** | **`ADR`**（`ADR-NNNN-<slug>.md`） | **Why This Over That**：只记 1 个关键不可逆取舍（背景、备选、拍板理由、对 PRD 的反向回流） | 累加不可变（只可被新 ADR 替代） | `docs/adr/` |
| **4** | **推进计划书** | **`PLAN`**（`PLAN-NNNN-<slug>.md`） | **When & Steps**：推进某项优化、缺陷修复、迁移或阶段改造的根因、范围、AGY 单卡、时间戳、Commit 与回滚预案 | 累加，完工即冻结归档 | `docs/plans/` |
| **5** | **版本验收报告** | **`RELEASE`**（`RELEASE-vX.Y.Z.md`） | **Proof（交付实证）**：版本发布时的 AC 全量核验、SLA 压测数据、CI 结果与已知残余风险 | 按版本累加，发完即冻结 | `docs/releases/` |
| **6** | **工程规范与手册** | **`STD` / `SOP`**（`STD-*.md` / `SOP-*.md`） | **Rules & Playbooks**：代码规范、Commit 协议、CI 门禁、安装/迁移/运维操作手册 | 活态原地维护（唯一真源） | `docs/`、`integrations/*/` |
| **7** | **重大事故复盘书** | **`POSTMORTEM`**（`PM-YYYYMMDD-<slug>.md`） | **Lessons Learned**：仅用于造成数据损坏、断链失控、CI 长期阻塞或隐私泄漏的重大故障（5-Why 根因 + 防复发门禁） | 按事件累加，写完即冻结 | `docs/postmortems/`（按需建档） |

> **边界与兼容性约定**：
> 1. **活态真源 vs 时间轴快照**：`PRD`、`ARCH`、`STD / SOP` 为活态真源；`PLAN`、`ADR`、`RELEASE`、`POSTMORTEM` 为按编号或版本累加的时间轴快照，完工即冻结，严禁将新需求硬塞进旧计划书。
> 2. **运行态指针隔离**：`PROJECT_STATE.md` 属于会话级运行态交接指针（用完即覆写），不归入上述 7 类长期文档。
> 3. **历史路径零破坏**：既有 `docs/00`–`10` 与 `docs/plans/0001-ecosystem-workbench-master-plan.md` 保持原文件路径以保护历史链接与 Commit 引用；自 **`PLAN-0002`** 及所有新增文档起严格执行 `PLAN-NNNN-<slug>.md`、`ADR-NNNN-<slug>.md`、`RELEASE-vX.Y.Z.md`、`PM-YYYYMMDD-<slug>.md` 等统一命名契约。
> 4. **公开门面派生导航视图**：仓库根 `ROADMAP.md` 与零构建静态宣传站 `docs/site/`（`PLAN-0011`）属于对 `RELEASE` + `PLAN` 的公开门面派生导航视图，并非第 8 类独立工程真源，权威审计台账始终以 `docs/plans/README.md` 为准。

---

## 3. 冻结全局术语速查（全仓零分裂）

| 术语 | 唯一定义 | 严禁混用说明 |
| :--- | :--- | :--- |
| **`PCOS`** | Personal Cognitive OS（个人认知操作系统） | 简称唯一，包前缀 `@pcos/*`，CLI `pcos`，MCP 前缀 `pcos_*` |
| **`Ring 0 ~ Ring 3`** | 继承与挂载层级：`Ring 0 Personal Core` / `Ring 1 Domain Kits` / `Ring 2 Domain or Employer Packs` / `Ring 3 Workspace Live Instance` | **严禁**再写为 `L0~L3`（防止与渐进披露层级撞车） |
| **`L0 / L1 / L2`** | 渐进披露深度：`L0 Atlas 总图` / `L1 MOC+摘要索引` / `L2 正文或 section/line 切片` | 与 EvoKernel / `legacy-kb-mcp` 保持零认知切换 |
| **Core 6 Schema** | `id`、`type`、`title`、`status`、`updated`、`summary` | 人类手写缺省走 Auto-Hydration；Agent 写入强制校验 |
| **`palace.yaml`** | 宫殿根下 **Git 跟踪** 的可迁移声明（逻辑挂载槽位、Schema 版本、Read-Time Schema Adapter） | 严禁写入本机绝对路径或密钥 |
| **`.pcos/`** | 宫殿根下 **Git 忽略** 的运行态目录（`local.yaml`、`palace.db`、`telemetry.db`、`trash/`、`cache/`） | 严禁将人类知识文档写入点目录 |

---

## 4. 文档维护纪律

1. 任何对已定稿 PRD 的架构倒逼修改，必须在 [`adr/`](adr/README.md) 新增 ADR 并标注 `caused_by` 指向对应 PRD 条款。
2. 文档中所有路径、包名、Scope 名称必须与磁盘物理目录 100% 匹配，禁止出现断链或虚构路径。
3. 所有章节遵循 STE-Lite 写作规约：短句主动语态、高密 Markdown 表格、合法 Mermaid 拓扑图，零空洞口号。
