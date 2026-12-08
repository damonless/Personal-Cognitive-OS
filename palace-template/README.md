---
id: palace-readme-root
type: atlas
title: Standard Memory Palace Template
status: active
updated: 2026-12-08
summary: Overview of the 13 visible palace zones, dual-track config, and Obsidian/Git boundaries.
tags:
  - palace-skeleton
  - zone-guide
visibility: personal
editable: human-owned
---

# Standard Memory Palace Template（标准记忆宫殿模板）

本目录是 `Personal Cognitive OS` 的 **标准记忆宫殿可见骨架（Visible Layout）**。
运行 `pcos init` 时，系统会将本模板实例化为一个独立的**用户私有数据仓库**（彻底独立于本 OS 源码仓），可直接用 **Obsidian** 原生打开并以 **Git** 跨 10–30 年版本化管理。

## 1. 13 个可见顶层宫区布局

严禁将人类知识写入点目录；所有运行态索引、遥测与本机绑定统一收口在受 `.gitignore` 屏蔽的 `.pcos/` 目录。

| 目录 | 认知职责 | 边界与晋升规则 |
| :--- | :--- | :--- |
| [`00-Atlas/`](00-Atlas/README.md) | **L0 导航大厅**：总首页、MOC 地图与 Multi-Mount 逻辑视图 | 仅存导航索引，不堆放原始长文 |
| [`05-Inbox/`](05-Inbox/README.md) | **低摩擦捕获与隔离缓冲池**：快速随手记、外部资料投递箱 `05-Inbox/incoming/`（`<5ms` Hook 提示，H1-A）与 AI 提案候选队列 | AI 自主提炼的规则/常青知识须经 Curator 批量审阅晋升（Q5-A）；人类主动投喂走 4 行编目单 1 行确认或 `--auto`（H2-A） |
| [`10-Self/`](10-Self/README.md) | **自我与协作内核**：用户画像、对话偏好、原则红线（0 号种子来自 `docs/00-USER-PROFILE-AND-PREFERENCES.md`） | 永久属于 `Ring 0 Personal Core`，严禁写入雇主密级信息 |
| [`20-Exploration/`](20-Exploration/README.md) | **模糊方向探索区**：苏格拉底追问、发散假设与证伪想法 | 未收敛前禁止过早落入 PRD 或代码方案 |
| [`30-Product/`](30-Product/README.md) | **产品设计区**：孵化期/跨项目产品构思、跨项目 PRD/Delta Spec 一级 MOC 视图 | 遵循 **SSOT 方案 A**：立项入仓后单项目 PRD/Delta Spec 聚于 `70-Projects/<slug>/`，本区保留跨项目视角 |
| [`40-Architecture/`](40-Architecture/README.md) | **技术选型与架构区**：跨项目技术雷达、选型对比矩阵与跨项目 ADR 一级 MOC 视图 | 反向倒逼产品变更的 ADR 必带 `caused_by` 回流链；单项目 ADR 同归 `70-Projects/<slug>/` |
| [`50-Research/`](50-Research/README.md) | **深度调研区**：有界实证调研报告、竞品/论文/协议证据库 | 沉淀个人通用认知后晋升至 `60-Learning/` 或 `80-Domains/` |
| [`60-Learning/`](60-Learning/README.md) | **系统学习区**：知识体系、费曼笔记与跨领域心智模型 | 侧重个人内化与迁移思维，区别于客观参考卡 |
| [`70-Projects/`](70-Projects/README.md) | **项目与代码仓活态区**：单项目 PRD/Delta Spec/ADR、活态 `PROJECT_STATE.md` 与新仓接入指针 | 完整聚合单个项目的全生命周期文档，避免跨目录裂脑 |
| [`80-Domains/`](80-Domains/README.md) | **领域知识区**：常青领域参考卡与外挂 Ring 2 Pack 的语义桥接 | 个人通用领域沉淀；雇主专有库通过 `palace.yaml` 外挂插拔 |
| [`90-Capabilities/`](90-Capabilities/README.md) | **个人能力区**：个人演进沉淀的 Rules、Skills 与受控 Micro-Tools 实例（Ring 0） | 替代隐形 `.evo/`；通用跨项目套件源码位于 OS 仓 `kits/`（Ring 1） |
| [`95-Templates/`](95-Templates/README.md) | **笔记与 Frontmatter 模板库**：Obsidian Templater / CLI 创建模板 | 与运行态能力解耦，避免污染 `90-Capabilities/` |
| [`99-Archive/`](99-Archive/README.md) | **Git 历史归档区**：已完结或退役文档（`status: archived`） | 仅存长期可溯源归档；CLI 30 天软删回收站位于 gitignored `.pcos/trash/` |

## 2. 双轨配置与运行态分离

- `palace.yaml`（**Git 跟踪**）：声明 Schema 版本、Ring 1 Kits、Ring 2 Packs 逻辑挂载槽位（`mode: ro | gated-rw`）、Read-Time Schema Adapter 映射及多后端 `AssetProvider` URI 策略（`local://${ASSETS_ROOT}`/`feishu://`/个人非密级 `gdrive://`，H3-A）。换电脑 clone 后结构 100% 保留。
- `.pcos/`（**Git 忽略**）：本机运行态目录，包含 `local.yaml`（本机绝对路径映射）、`palace.db`（100% 可从 Markdown 无损重建的检索索引库）、`telemetry.db`（独立审计与偏好 1 秒撤销库）、`trash/`（30 天 CLI 软删回收站）与 `cache/`。

## 3. 生态外接预留位与工作台协同（Phase 1 ~ Phase 3 演进接口）

本模板专注承载纯文本记忆宫殿真源；面向人类阅读、冷资产归档与异构资料加工的外围能力通过母仓预留目录解耦协同：

| 协同方向 | 母仓预留目录 | 本宫殿对接约定 | 计划落地阶段 |
| :--- | :--- | :--- | :---: |
| **Obsidian 工作台预设** | [`../integrations/obsidian/`](../integrations/obsidian/README.md) | 锁定 4 款核心插件 + 原生 `Bases`/CSS Snippets；运行态 `.obsidian/graph.json` 纳入 `.gitignore` 防噪音，图谱分组预设经初始化脚本下发；`95-Templates/` 补齐 Core 6 与 Templater 兼容 | Phase 1 (`E1-B`) |
| **不可变档案原件库** | [`../assets-template/`](../assets-template/README.md) | 在宫殿兄弟目录实例化 `${ASSETS_ROOT}`（8 语义分区 + `manifest.yaml` SHA-256 锁定），经 `.pcos/local.yaml` 绑定并由笔记通过 `local://${ASSETS_ROOT}/...` 单向引用 | Phase 3A (`E3-B`) |
| **图书编目加工台** | [`../integrations/cataloging-workbench/`](../integrations/cataloging-workbench/README.md) | 原始资料经 `00-Intake/` 或 `05-Inbox/incoming/` 进入 L1 轻量提取 / L2 多模态兜底，锁定原件后调用 `pcos ingest` 输出 4 行编目单上架至目标宫区 | Phase 3B (`E3-C`) |
