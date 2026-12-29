---
id: pcos-doc-01-prd
type: prd
title: Personal Cognitive OS（PCOS）旗舰级产品需求文档
status: active
updated: 2026-12-30
summary: 冻结 PCOS v1.4 基线（含 ADR-0001 双模单仓多环与 ADR-0002 正交四环派生及双层精华提炼）：双平面、Ring 0~3、13 宫区、无损编目与多对多融合工作流、5 态演化、多后端资产路由及 Q1~Q10/H1~H12 拍板结论。
tags:
  - prd
  - pcos
  - architecture-concept
  - memory-palace
  - evokernel-v2
  - roadmap
  - frozen-v1-4
  - adr-0001
  - adr-0002
  - adr-0003
visibility: personal
editable: human-owned
---

# 01 — Personal Cognitive OS（PCOS）旗舰级产品需求文档（PRD）

> **文档状态**：`Phase 1 已冻结（v1.4 · 含 ADR-0001 与 ADR-0002 反向回流修订 · Q1–Q10 与 H1–H12 全部拍板；ADR-0003 v1.6.0 立项补充已建档待实施）` — 本 PRD 原于 `2026-12-02` 冻结 v1.2，于 `2026-12-15` 经 [`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md) 回流为 v1.3，于 `2026-12-21` 经 [`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) 回流为 v1.4（正交四环派生与双层精华提炼不变量），并于 `2026-12-30` 经 [`adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md)（`draft` · [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)）登记 `v1.6.0` 立项细化条款。
> **工程铁律**：下游 [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) ~ `06-TEST-AND-ACCEPTANCE.md` 及 [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md) 严格按本冻结基线推进；任何因物理或架构限制倒逼修改本 PRD 的变更，必须经 ADR `caused_by` 反向回流协议并获用户签字。
> **事实基线**：本文件引用的全部本地路径、代码行数与痛点均经本机实盘核验 `[置信度: HIGH (≥80%)]`，零虚构路径，详见 [`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md)。

---

## 目录导航

1. [愿景、本质定位与北极星](#1-愿景本质定位与北极星vision-positioning--north-star)
2. [用户画像、已捕获偏好与设计哲学](#2-用户画像已捕获偏好与设计哲学)
3. [系统总架构概念与角色划分](#3-系统总架构概念与角色划分)
4. [记忆宫殿信息架构与“终身可扩展”设计](#4-记忆宫殿信息架构与终身可扩展设计)
5. [核心场景与有环工作流需求](#5-核心场景与有环工作流需求)
6. [EvoKernel 融合迁移与能力边界需求](#6-evokernel-融合迁移与能力边界需求)
7. [工程治理、质量底线与演进规范需求](#7-工程治理质量底线与演进规范需求)
8. [分阶段路线图与可量化验收指标（Phase 0 ~ Phase 3）](#8-分阶段路线图与可量化验收指标phase-0--phase-3)
9. [已冻结决策锚点汇总（Q1 ~ Q10 与 H1 ~ H12）](#9-已冻结决策锚点汇总q1--q10-与-h1--h12)

---

## 1. 愿景、本质定位与北极星（Vision, Positioning & North Star）

### 1.1 正面回答三个本质问题

#### 问题一：Personal Cognitive OS 究竟是一套架构、存储规范，还是操作系统？

**结论**：PCOS 是 **双平面、三层解耦的本地优先认知操作系统** `[置信度: HIGH (≥80%)]`。它既不是单纯的文件夹命名模板，也不是封闭的桌面/Web 应用，而是类比 POSIX 操作系统的工程分层体系：

| 操作系统类比 | PCOS 对应层 | 核心职责与不可替代性 |
| :--- | :--- | :--- |
| **VFS 与文件系统** | **存储面（Memory Palace Storage Plane）** | 以 100% 开放纯文本（Markdown + YAML Frontmatter + Obsidian 可见目录）承载终身知识，支持多数据源逻辑挂载（Multi-Mount）与零锁定迁移。 |
| **微内核与系统调用** | **执行与治理面（EvoKernel v2 Microkernel Plane）** | 提供 5 个标准系统调用（Meta-MCP `pcos_*`）与 CLI（`pcos`），负责增量索引、防毒化门禁、AST 代码验鲜、受控微工具沙盒、抗熵增整理与宿主同步（Phase 2 Antigravity 深度支持，Phase 3 多宿主扩展）。 |
| **用户态应用与扩展** | **交互壳与领域套件（Surfaces & Ring 1 Kits）** | 人类通过 **Obsidian** 读写知识，AI 通过 **MCP/CLI** 渐进披露上下文；各行业方法论（软件工程、电力电子固件、调研学习、交付件校验）以可拔插套件挂载，永不污染微内核。 |

#### 问题二：EvoKernel 在其中扮演什么角色？如何根治历史乱象？

- **精准角色定位**：EvoKernel **不再是试图包办 UI、IDE 插件与行业校验的“全能应用平台”**，而是收拢回归为 PCOS 的 **认知执行与治理微内核（EvoKernel v2，`packages/*`）**。
- **历史病灶实盘复盘**：当前 `${WORKSPACE_ROOT}/EvoKernel`（v0.5.0）虽沉淀了 410 个高质量测试用例，但暴露出 6 大结构性失控：
  1. **定位摇摆与巨石化**：46 个生产文件总计 **60,474 行**，12 个文件超过 2,000 行（`src/cli/index.ts` 4,580L、`src/mcp/handlers.ts` 4,081L、`src/core/gatekeeper/evaluator.ts` 2,930L、`src/core/telemetry.ts` 2,917L、`src/core/storage.ts` 2,651L），平铺 `src/` 混入约 9,100 行字符串拼接 WebUI、VS Code 扩展与 `.xlsx/.docx` 交付件逻辑。
  2. **对人类隐身**：硬编码 `.evo/` 点目录，Obsidian 原生忽略，迫使用户另建 `${EMPLOYER_KB_ROOT}`（267 篇文档 + Python `legacy-kb-mcp`），导致记忆与知识物理割裂。
  3. **架构不抗规模**：`syncFromDisk()` 全量遍历重读、遥测与知识索引混存单一 `telemetry.db`、`sharedEvoDir` 仅支持 1:1 重定向。
  4. **交互错配**：重型 Web 表单式 Profile Studio 无人使用（实盘旧引擎全局偏好目录为空）。
- **根治之道**：通过 **自顶向下文档冻结（00→07）+ 11 包严格 DAG 解耦 + CI 600 物理行单文件红线（软目标 ≤400 行）+ 彻底剥离 UI/业务插件 + Visible Layout 与双库分离**，从物理结构上锁死失控路径。

#### 问题三：“终身（10–30 年）”与“极致可扩展性”究竟体现在哪？

| 维度 | 必须穿越的现实变迁 | PCOS 的架构级保证（非口号） |
| :--- | :--- | :--- |
| **跨设备 / 换电脑** | Windows ↔ macOS/Linux，盘符与外置存储变化 | 宫殿根 `palace.yaml`（Git 跟踪）仅存逻辑槽位与多后端 `AssetProvider` URI（`local://${ASSETS_ROOT}` / `feishu://` / 个人非密级 `gdrive://`）；本机绝对路径隔离在 `.pcos/local.yaml`（Git 忽略）。新机 clone 后 1 条绑定命令全量恢复。 |
| **跨雇主 / 换工作** | 离职交接、客户密级隔离、行业切换 | 个人终身主宫殿（`Ring 0`）严禁落盘雇主密级；支持双模业务隔离：**外挂独立 Ring 2 Pack**（`pcos unmount` 物理卸载）或 **单仓多环业务胶囊**（`20-Packs/<business-pack>/` + `pcos unmount --purge --delete-files` 整包原子清除），雇主冷资产硬锁 `local://${ASSETS_ROOT}` / `feishu://`，零机密残留、个人方法论 100% 带走。 |
| **跨 AI 模型与宿主** | Antigravity 主力及未来 Claude Code / Codex / Cursor / Windsurf 轮替 | 知识与偏好以纯文本 SSOT 存在，通过 `@pcos/host-sync` 抽象 `HostAdapter`（Phase 2 深度支持 Antigravity，Phase 3 扩展多宿主）、薄 Meta-MCP（`pcos_*`）与 Git `Supersedes` 决策上下文实现换模型零失忆。 |
| **跨软件与内核代际** | 10 年后 Obsidian 停更或 TS 内核重写为 Rust | `schemas/` 开放契约向后兼容；`.pcos/palace.db` 100% 可从纯文本无损重建。即使整个微内核报废重写，30 年沉淀的 Markdown 资产零损失可读。 |
| **跨尺度与跨规模扩展** | 从单仓 1 行 bug 修复到宏观产品设计；从 300 篇扩展到 10,000+ 篇 | **尺度上**：宏观（探索/产品/调研/学习）与微观（单仓 Delta Spec/AST 验鲜/Bootstrap SOP）并列一级工作流；**规模上**：单文件增量索引 + `L0 → L1 → L2` 渐进披露维持固定 Token 预算，增长不带来上下文税。 |

### 1.2 北极星终态（North Star）

> **十年之后打开任意新电脑、接入任意新一代 AI 宿主，3 分钟内完成宫殿挂载：AI 瞬间理解你的工程品味、决策原则与历史踩坑，无需重复解释；面对一个模糊念头，它先追问收敛再切入设计；面对一个十年老仓的新需求，它秒读活态状态与架构不变量，给出最小影响方案并在技术受阻时自动回流修正 PRD；所有产出沉淀在人类用纯文本即可优雅浏览的记忆宫殿里，经年累月却条理清澈、零垃圾堆积。**

### 1.3 反目标（Explicit Non-Goals — 防失焦红线）

为彻底防止重蹈 EvoKernel 定位漂移的覆辙，PCOS 明确宣布**绝不做以下事项**：

1. **绝不自造笔记编辑器或重型内嵌 WebUI**：人类读写工作台全面复用 **Obsidian 原生生态**；废弃 EvoKernel 约 9,100 行字符串 SPA 与表单式 Profile Studio。
2. **绝不做云端封闭 SaaS 或强制托管数据库**：本地文件系统 + Git 永远是唯一真源，拒绝任何需要专有云账号才能解码的格式。
3. **绝不在微内核中硬编码行业逻辑**：电力电子固件参数、飞书卡片逻辑、`.xlsx/.docx` 交付件校验一律外置为 `Ring 1 Kits` 或 `Ring 2 Packs`。
4. **绝不强制批量改写外部存量知识库**：挂载 `${EMPLOYER_KB_ROOT}`（267 篇 `employer-kb`）等历史库时，通过读时 Schema Adapter 投影兼容，严禁强改源文件 Frontmatter。
5. **绝不将个人/雇主数据混入 OS 源码仓**：`Personal Cognitive OS/` 永远只包含引擎源码、契约、通用套件与空白模板。
6. **绝不追求“全自动无监督写入知识库”**：未经防毒化门禁与人类/Curator 确认的 AI 推断，严禁直接污染长期记忆区。

---

## 2. 用户画像、已捕获偏好与设计哲学

本章节直接继承 [`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md)（未来 `10-Self/` 的 0 号种子档案），将本机实盘习惯与用户本轮明示诉求直接固化为系统级一等需求约束：

| 已捕获的用户画像 / 本轮明示偏好 | 实盘溯源依据 | 转化后的 PCOS 产品级硬约束 |
| :--- | :--- | :--- |
| **自顶向下、先蓝图后落码** | 本轮原话：先定 PRD、大框架、架构/交互/工程文档，逐条拍板再开发 | 建立 `00 → 01 → 02 → 03 → 04 → 05/06 → 07` 串行文档门禁；本 PRD 第 9 章冻结 Q1~Q10 与 H1~H12 全量拍板结论。 |
| **极简运行时与 Windows 优先** | `EvoKernel`、`chat-copilot`、`firmware-repos/*`、`desktop-companion-tool` 实盘 | Node `>= 22.5` ESM + strict TS + 内置 `node:sqlite` / `node:test`，微内核 `packages/*` 零三方运行时依赖（含 H5-A 提取器外置、H6-A 受限 YAML 子集解析器）；零后台常驻守护进程（H11-A）；Ring 3 强制实体镜像（零跨根 symlink/Junction）；Hook 锁死 LF；Commit 走 `git commit -F`。 |
| **人类 Obsidian 可见 + AI 渐进披露** | `${EMPLOYER_KB_ROOT}`（12 数字目录 + Dataview/Omnisearch）+ `legacy-kb-mcp` 切片 + EvoKernel L0/L1/L2 | 全部知识落盘为 13 个可见数字宫区（零知识入点目录）；人类手写缺省 Frontmatter 永不拒索（Auto-Hydration）；AI 强制沿 `L0 → L1 → L2` 切片按需读取。 |
| **SSOT、正交分层与防伪抽象** | `embedded-power-firmware-kit` + `.agents/PROFILE.md`、`inductive-abstraction-over-case-logs` 规则 | 通用规约收归 Ring 1 Kit，实例参数下沉 Ring 3；Gatekeeper 内置防伪抽象门禁，通用规则禁止出现具体产品型号、业务阈值或代码符号。 |
| **拒绝填表、偏好即时生效且可撤回** | 实盘旧引擎全局偏好目录为空；`desktop-companion-tool` 30 天回收站与回滚美学 | 废弃表单式 Profile Studio；明确偏好指令走「对话自然捕获 → 即时写入 `10-Self/` 并同步宿主 → 1 行回执 + 1 秒撤销」，模糊推测先问后写（Q4-A）；CLI 软删除入 `.pcos/trash/` 留存 30 天；`pre-push` 硬拦密钥与 `>2MB` 大文件。 |
| **源码级洁癖与 Agent-Native Commit** | Agent-Native Commit 规范 6 轮拍板成果 + 本轮要求前置规划文件/函数/变量/测试 | Day 0 落地 15 个无重叠 Canonical Scopes、Tier 1/2 分级与 `[kebab-key]` Trailers、Annotated Milestone Tags；物理总行数软目标 ≤400 行、CI 硬上限 600 行、单函数 ≤50 行（覆盖 `packages/*/src/**` 与 `scripts/**`，`tests/**` 豁免按场景拆分，Q6-C / H9-A）。 |
| **客观直言、对抗式验收与范围收敛** | `GEMINI.md` 全局规则（STE-Lite、置信度标注、四步范围收敛、存量缺陷三级分流） | Brownfield 流程原生强制 Delta Spec 与影响半径声明；评审与调研强制输出反论证、置信度与否决备选方案。 |

---

## 3. 系统总架构概念与角色划分

### 3.1 双仓物理边界与双平面拓扑（含 ADR-0001 双模部署）

PCOS 严格区分 **OS 引擎源码仓** 与 **用户记忆宫殿数据仓**，通过开放契约（`schemas/`）解耦存储面与执行面。数据仓支持两种物理部署形态（**Dual-Mode Deployment**）：

- **模式 A（多仓外挂式，Multi-Repo External Ring 2 Pack）**：`Ring 0` 个人主宫殿与外部 `Ring 2` 领域/雇主库分属独立目录或仓库，通过 `palace.yaml` + `.pcos/local.yaml` 逻辑挂载。
- **模式 B（单仓多环互斥兄弟根，Single-Repo Multi-Ring Disjoint Sibling Roots）**：同一宫殿仓库内以互斥兄弟根物理分区——`00-Personal/`（`Ring 0` 13 宫区）与 `20-Packs/<pack-id>/`（`Ring 2` 业务胶囊，含专属 `projects/<slug>/`），仅在自研私有领域套件时按需增设 `10-Kits/<kit-id>/`（`Ring 1` 私有覆盖）；OS 内置通用套件始终留在源码仓 `kits/`，**零复制进宫殿**。

```mermaid
flowchart TD
    subgraph Surfaces["交互壳层（Surfaces — 零回流污染内核）"]
        OBS["Obsidian 人类工作台（读写 / 双链 / Dataview / Templater）"]
        AI["AI 宿主（Phase 2: Antigravity 深度支持 · Phase 3: 多宿主扩展）"]
        CLI["终端用户（pcos CLI / Windows PowerShell）"]
    end

    subgraph Kernel["执行与治理面（EvoKernel v2 Microkernel · Personal Cognitive OS/packages/*）"]
        ENTRY["薄协议入口：@pcos/mcp-server (pcos_*) & @pcos/cli"]
        GOV["治理与演化：@pcos/gatekeeper · @pcos/curator · @pcos/anchor-ast · @pcos/runtime-exec"]
        ENG["索引与同步：@pcos/index-engine (palace.db) · @pcos/telemetry (telemetry.db) · @pcos/host-sync"]
        FS["存储抽象层：@pcos/palace-fs (Multi-Mount / Auto-Hydration / Schema Adapter / AssetProvider) & @pcos/contracts"]
    end

    subgraph Palace["存储面（Memory Palace · mount_id 公私所有权正交于 effective_ring 认知四环）"]
        R0["effective_ring=ring-0 · 个人偏好原则（00-Personal/10-Self/ <=1,500t 常驻宿主 · mount=ring0）"]
        R1["effective_ring=ring-1 · 通用能力规范（OS kits/ + 90-Capabilities/ 过 Stage A · tools 仅 model-only）"]
        R2["effective_ring=ring-2 · 领域知识层（00-Personal/80-Domains/ + 20-Packs/<id>/{domains,capabilities} 豁免 Stage A）"]
        R3["effective_ring=ring-3 · 项目实例层（00-Personal/70-Projects/ + <pack>/projects/ 按 repo_id 隔离并折叠至 peers.cases）"]
    end

    OBS --> R0
    OBS --> R2
    AI --> ENTRY
    CLI --> ENTRY
    ENTRY --> GOV
    ENTRY --> ENG
    GOV --> FS
    ENG --> FS
    FS --> R0
    FS --> R1
    FS --> R2
    FS --> R3
```

### 3.2 Ring 0 ~ Ring 3 四层继承与权限隔离栈

为彻底避免与渐进披露深度（`L0 / L1 / L2`）术语撞车，PCOS 的继承与挂载层级独占操作系统特权环术语 **`Ring 0 ~ Ring 3`**：

> **ADR-0002 反向回流修订（`2026-12-21`）**：挂载 `mount_id` 唯一负责公私所有权与单目录 7 步原子卸载；文档级认知环由内核按目录/类型确定性派生 `effective_ring`——仅 `10-Self/**` 归 `Ring 0`（`<=1,500t` 常驻宿主），`kits/**` 与 `90-Capabilities/**`（及通用 `principle|rule`）归 `Ring 1`（过 `Stage A` 脱敏），`80-Domains/**` / 常青学习设计及业务胶囊 `domains/**` 与 `capabilities/**` 归 `Ring 2`（豁免 `Stage A`），`70-Projects/**` 与 `<pack>/projects/**` 归 `Ring 3`（按活跃 `repo_id` 硬隔离并在全局检索中折叠至 `peers.cases`）。详见 [`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md)。

| 环级（`effective_ring`） | 名称与典型载体（正交于 `mount_id` 所有权） | 典型内容与 Stage A 策略 | 隐私与迁移属性 | 优先级与安全裁决规则 |
| :--- | :--- | :--- | :--- | :--- |
| **Ring 0** (`ring-0`) | **Personal Core（个人终身原则）** · 仅限 `mount_id: ring0` 下 `10-Self/` | `10-Self/` 偏好与原则（`<=1,500t` 常驻宿主）；个人跨领域元原则 | 独立个人私有 Git 仓；**绝对禁止**写入雇主代码、客户信息与机密凭证；终身随人迁徙 | **最高安全特权**：Ring 0 声明的 `hard-invariant` 安全红线，低环（Ring 1–3）**严禁覆写**；所有者本人始终保留显式编辑、降级或退役全权（H4-A）。 |
| **Ring 1** (`ring-1`) | **Universal Capabilities（通用能力与方法论）** · OS `kits/` 与 `90-Capabilities/` | `kits/`（零复制）、`00-Personal/90-Capabilities/{rules,skills}`（必过 `Stage A` 脱敏）；`tools` 仅作 `model-only` 静态声明检查 | 随 OS 仓或个人仓分发；仅含跨项目通用规约、工作流模板与校验微工具，零具体业务型号/阈值 | 提供通用能力与默认工作流；默认工程参数可被 Ring 2 / Ring 3 细化。 |
| **Ring 2** (`ring-2`) | **Domain Knowledge（领域知识层）** · 个人 `80-Domains/` 与业务胶囊 `20-Packs/<id>/{domains,capabilities}` | 行业协议、设计规律、常青学习/研究设计、业务胶囊知识卷（**豁免 Stage A**，允许保留具体型号与专业术语） | `mount_id` 管公私所有权与单目录 7 步原子卸载（`mode: ro` / `gated-rw`）；换工作一键卸载，个人挂载零残留 | 领域事实高于 Ring 1 默认模板；`gated-rw` 仅放行白名单路径并过 Schema 校验器 + Gatekeeper + 回滚快照。 |
| **Ring 3** (`ring-3`) | **Project Instances（项目实例与代码锚点）** · `70-Projects/` 与 `<pack>/projects/` | 各代码仓 `.agents/PROFILE.md`、`PROJECT_STATE.md`、项目复盘与 AST 锚点记忆（按活跃 `repo_id` 硬隔离；全局检索中折叠至 `peers.cases`） | 随具体代码仓与 `mount_id` 生命周期存在；规则/插件经确定性实体镜像 + `--check` 同步 | **最高业务实例精度**：项目级事实与硬件参数按 `Ring 3 > Ring 2 > Ring 1 > Ring 0` 生效，检索结果必带 `<mount_id>:<id>` 与相对路径溯源。 |

#### 冲突裁决可执行机制与跨源唯一寻址

为杜绝“安全红线不可覆写、业务参数允许覆写”沦为口号，系统通过确定性元数据字段机械裁决，不依赖模糊语义推断：

1. **策略分级字段（`policy_level`）与所有者防僵化权（H4-A）**：每条规则与偏好声明均携带 `policy_level: hard-invariant | default-preference`：
   - **`hard-invariant`（高环硬不变量，严禁低环覆写）**：凡在 Ring 0 标为 `hard-invariant` 的安全与底线约束（**正例**：严禁 `git commit --no-verify`、严禁将雇主密级或密钥写入 `10-Self/`、CLI 删除必须进 30 天回收站），Ring 1–3 任何企图降级或覆盖的声明均由 `@pcos/gatekeeper` 拦截并报错。同时为防止长期僵化，**Ring 0 所有者本人**始终保留通过 `pcos_propose` / `pcos_curate` 对任意 `hard-invariant` 执行显式编辑、降级为 `default-preference`、`supersede` 或 `retire` 的全权。
   - **`default-preference`（默认偏好/参数，允许低环细化）**：凡标为 `default-preference` 的工程默认选项（**合法覆写示例**：Ring 0 默认偏好 Node `>= 22.5` ESM，而进入 Ring 3 的 ARM MCU / 16-bit DSP 电力电子固件仓时，其 `.agents/PROFILE.md` 可合法覆写为 16-bit C99 / 16-bit DSP 嵌入式工具链），严格按 **`Ring 3 > Ring 2 > Ring 1 > Ring 0`** 生效。
2. **跨 Mount 重名 `id` 防碰撞寻址**：所有跨源检索、双链与 `pcos_inspect` 均采用 **`<mount_id>:<id>` 全限定逻辑寻址**（缺省前缀默认解析至 Ring 0 个人主宫殿，如 `ring0:pcos-doc-01-prd` 区分于 `legacy-kb:model-x-ocp-001`），彻底消除历史外部 Pack 与个人卡片重名冲突。

### 3.3 双轨配置契约与多后端冷资产路由（Q7 / H3-A）

为防止换电脑后丢失挂载声明，同时避免把本机盘符或大体积二进制提交到 Git，宫殿根目录强制拆分为双轨配置，并采用 **本地唯一主索引 + 多后端 `AssetProvider` URI**：

1. **`palace.yaml`（Git 跟踪，唯一可迁移逻辑契约 SSOT）**：声明 `schema_version`、启用的 Ring 1 Kits、Ring 0 逻辑根（支持 `00-Personal/`）、Ring 2 Pack 逻辑挂载槽位（外挂槽位或仓内可移植 `rel_path: 20-Packs/<pack-id>`，含 `mode: ro | gated-rw`、可选 `asset_root_id` 与 Read-Time Schema Adapter 规则）以及冷资产逻辑根占位符（`${ASSETS_ROOT}`）与后端白名单策略。**不引入运行态 `pack.yaml` 分裂真源，严禁出现绝对路径与密钥。**
2. **`.pcos/local.yaml`（Git 忽略，本机物理绑定）**：仅将逻辑槽位绑定至当前设备的真实路径（如 `employer_kb_path: ${EMPLOYER_KB_ROOT}`、`ASSETS_ROOT: ${ASSETS_ROOT}`）。同目录下物理隔离运行态索引 `.pcos/palace.db`、遥测库 `.pcos/telemetry.db` 与 30 天软删回收站 `.pcos/trash/`。
3. **多后端 `AssetProvider` URI 路由与 1:1 对称冷资产子库（Q7 / H3-A / ADR-0001）**：
   - **唯一主索引与 1:1 对称分区铁律**：本地 `.pcos/palace.db` 永远是全宫殿唯一主索引；Git 宫殿内仅存 Markdown 摘要卡与 `asset_refs` URI，严禁将大体积二进制载荷穿过 MCP 通道传输。在单仓多环形态下，`${ASSETS_ROOT}` 采用与宫殿 1:1 对称的子库布局（`${ASSETS_ROOT}/00-Personal/` 对应 `Ring 0`，`${ASSETS_ROOT}/20-Packs/<pack-id>/` 对应业务胶囊，支持按槽位绑定可选 `asset_root_id`）。
   - **雇主/保密资产硬锁定（`visibility: employer`）**：仅允许 `local://${ASSETS_ROOT}/...` 与 `feishu://...` 协议，严禁关联或上传至个人网盘；`@pcos/gatekeeper` 硬拦截跨保密边界引用。
   - **个人非密级大体积资产（`visibility: personal`）**：支持 `local://${ASSETS_ROOT}/...` 与 `gdrive://...`（经 Google Drive Desktop 本地挂载或 `gwscli` 带外传输，绝不经 MCP 传大文件）；**Phase 3** 可选通过 `gwscli` / `drivemcp` 的 `fullText` 接口对个人 `gdrive://` 执行按需二级联邦检索，仅以 L1 摘要形式呈现，不污染本地主索引 `palace.db`。
   - **资产定位收口（H8-A）**：原 `legacy-kb-mcp` 的 `kb_asset_locate` 能力由核心 `AssetProvider` 吸收，通过 `pcos_search` / `pcos_inspect` 统一返回解析后的可用本地路径或外链 URI。

---

## 4. 记忆宫殿信息架构与“终身可扩展”设计

### 4.1 13 个可见顶层宫区（Visible Layout）与防裂脑 SSOT 法则

遵循 **人类直觉 × 认知阶段物理正交** 原则，宫殿全部知识资产落盘为 Obsidian 原生可见的 13 个按 10 步进编号的一级平级目录（预留编号空隙供未来 30 年平滑扩展，参考模板 [`../palace-template/palace.yaml`](../palace-template/palace.yaml)）：

| 顶层宫区 | 认知阶段 / 核心职责 | 写入权限与防毒化门禁 | 下游晋升 / 流转去向 |
| :--- | :--- | :--- | :--- |
| **`00-Atlas/`** | **L0 导航大厅**：全宫殿总览 `Home.md`、跨宫区 MOC（Maps of Content）、Multi-Mount 挂载状态视图 | 人类维护 + Curator 增量更新统计视图 | 人类与 AI 冷启动第一入口（`L0`） |
| **`05-Inbox/`** | **低摩擦捕获与隔离缓冲池**：快速灵感、AI 提案的候选规则/知识/记忆卡片，以及外部资料投递箱 `05-Inbox/incoming/`（H1-A） | 人类零摩擦手写或拖入；AI 自主提炼的规则/知识一律落此隔离态 | 经 Gatekeeper 预检 + 人类/Curator 审阅晋升至各正式宫区，或淘汰归档 |
| **`10-Self/`** | **自我与协作核心**：用户画像（0 号种子）、偏好契约、决策原则、反模式清单 | 人类主导；明确偏好经对话自然捕获即时写入（1 行回执 + 1 秒撤销），模糊推测先问后写（Q4-A） | 通过 `@pcos/host-sync` 抽象 `HostAdapter` 同步（Phase 2 深度支持 Antigravity，Phase 3 扩展多宿主，Q8-B） |
| **`20-Exploration/`** | **模糊探索区**：方向未明时的苏格拉底追问记录、发散假设、头脑风暴、证伪构想 | 人类与 AI 协同探索，禁止在此直接输出最终落码方案 | 问题收敛后晋升至 `30-Product/` 或 `50-Research/`；证伪则入 `99-Archive/` |
| **`30-Product/`** | **产品设计区**：孵化期 PRD、跨项目产品路线图、产品方法论与跨项目 PRD/Delta Spec 一级 MOC 视图 | 人类拍板主控；AI 辅助起草与反证检查 | 立项入仓后按 SSOT 法则归位，与 `40-Architecture/` 形成有环回流 |
| **`40-Architecture/`** | **技术选型与架构区**：跨项目技术雷达、公共方案对比矩阵、跨项目架构原则与 ADR 一级 MOC 视图 | 人类拍板；AI 输出选型矩阵与 ADR 草案 | 技术证伪需求假设时经 `caused_by` 反向回流修订 `30-Product/` 或项目 PRD |
| **`50-Research/`** | **深度调研区**：有界时间盒的竞品、论文、开源或硬件技术实证报告与证伪记录 | 强制标注信息源、置信度与反证边界 | 核心结论支撑 `30-Product/` / `40-Architecture/`，常青知识提炼至 `80-Domains/` |
| **`60-Learning/`** | **系统学习区**：学习路径、读书精馏、费曼重构笔记与个人内化心智模型 | 鼓励人类用自己语言重写，拒绝无脑全文剪藏 | 内化成熟的稳定模型晋升至 `80-Domains/` 或 `10-Self/` |
| **`70-Projects/`** | **项目与代码仓枢纽**：每个活跃/历史项目的活态 `PROJECT_STATE.md`、新仓 Bootstrap 记录与单项目 SSOT 文档聚合区 | 跨会话接续主锚点；每次里程碑更新状态快照 | 项目结项后复利经验经 `Compound` 分流，归档态保持只读可溯源 |
| **`80-Domains/`** | **领域知识区**：长期常青领域概念卡、跨项目参考手册及外挂 Ring 2 Pack 的语义桥接索引 | 仅收经验证的常青结论（`status: active`） | 作为高频 `L1/L2` 检索主库，随演化通过 `supersedes` 更新 |
| **`90-Capabilities/`** | **个人技能、规则与微工具区**：替代隐形 `.evo/{rules,skills,tools}` 的可见个人能力资产（区别于 OS 源码仓 `kits/`） | 严格经 Gatekeeper（防伪抽象 + 安全/ReDoS + `--self-test`）门禁晋升 | 由 `@pcos/runtime-exec` 沙盒调用或同步为 AI 宿主能力 |
| **`95-Templates/`** | **标准模板库**：各宫区 Markdown + Core 6 Frontmatter 模板（Obsidian Templater & CLI 共用） | 随 Schema 演进版本化维护 | 供人类新建笔记与 AI 起草文档一键实例化 |
| **`99-Archive/`** | **Git 跟踪冷归档区**：已废弃笔记、被取代（`superseded`）的历史 ADR、结项项目历史档案 | 只追加不篡改（注：CLI 30 天软删除回收站隔离在 gitignored `.pcos/trash/`，不污染 Git） | 默认移出高频检索权重，仅在显式历史追溯时召回 |

> **关键防裂脑约束（30 / 40 / 70 唯一归属 SSOT 法则 — 已拍板 Q1-A）**：
> - **孵化期与跨项目资产**：尚未立项的构想 PRD 放 `30-Product/`，跨项目技术选型与通用架构研究放 `40-Architecture/`。
> - **正式立项后单项目聚合**：一旦项目正式立项（个人项目或挂钩代码仓），该项目专属的 PRD、Brownfield Delta Spec、ADR 与活态 `PROJECT_STATE.md` **物理聚合在唯一权威位置**（`70-Projects/<slug>/`，或置于代码仓 `docs/` 并在 `70-Projects/<slug>/` 留存同步指针与 `PROJECT_STATE.md`），防止单项目被切碎到 3 个目录导致 Brownfield 迭代与归档困难。
> - **跨项目一级视角**：`30-Product/` 与 `40-Architecture/` 通过 Core 6 元数据（`type: prd | delta-spec | adr`）由 Obsidian Dataview 与 `pcos_search` 自动渲染跨项目一级总览视图，兼顾人类全局视角与项目物理内聚。
> - **单向链接不变量（One-Way Link Invariant，ADR-0001）**：**严禁 `Ring 0 → Ring 2` 静态双向链接**（确保 `Ring 2` 卸载或删除后 `Ring 0` 零断链、零雇主符号泄漏）；`Ring 2` 可单向引用 `Ring 0` 通用方法论，跨包联合发现统一经 `pcos_search` / Dataview 动态元数据查询完成。单仓多环形态下，13 宫区整体位于 `00-Personal/` 下，业务项目物理归位 `20-Packs/<pack-id>/projects/<slug>/`。
> - **50 / 60 / 80 晋升边界**：`50-Research/` 存「有时间与问题边界的实证调查报告」；`60-Learning/` 存「面向个人理解与心智构建的学习过程」；`80-Domains/` 仅存「沉淀后可反复查用的常青客观参考卡与 Ring 2 Pack 桥接卡」。

### 4.2 Core 6 + Pack 扩展双层 Schema、三级 `editable` 与双兼容机制

为平衡 **30 年极简稳定**、**人类零摩擦手写** 与 **存量库零改写挂载**，PCOS 冻结以下双层元数据契约（详见 [`../schemas/README.md`](../schemas/README.md)）：

1. **Core 6 标准核心字段**：`id`（不可变 ULID/slug，文件改名移动不破链）、`type`（节点类型枚举）、`title`、`status`（`inbox | draft | active | superseded | archived`）、`updated`（ISO-8601）、`summary`（`≤ 120` 字，专供 L1 零上下文税披露）。
2. **标准可选治理与图谱字段**：`created`、`tags`、`links`、`caused_by`（用于 ADR 反向回流 PRD 溯源）、`supersedes`（用于决策演化折叠）、`visibility`（`personal | employer | public`）、`editable`（三级权属语义，见第 3 条）、`policy_level`（`hard-invariant | default-preference`）、`code_anchors`（按需触发 AST 验鲜）、`asset_refs`（多后端逻辑 URI：`local://${ASSETS_ROOT}/...`、`feishu://...`、个人非密级 `gdrive://...`）。
3. **三级 `editable` 权属语义契约（H4-A / Q9）**：
   - **`human-owned`**：人类主导编写（如个人原则、冻结 PRD、手写笔记）；Agent 严禁静默覆写，仅可提议变更或获人类显式确认后携带 `expected_sha256` 乐观锁与写前快照更新。
   - **`agent-managed`**：允许 Agent 按三通道路由与 Gatekeeper 门禁执行 5 态动态演化（`create`/`update`/`supersede`/`move`/`retire`），全程强制 `expected_sha256` 乐观锁 + 写前快照保护，人类随时可在 Obsidian 中接管编辑。
   - **`generated`**：机器确定性派生视图（如自动统计 MOC、`legacy-kb` `auto-generated` 投影卡），允许内核幂等重建，禁止在其中手写孤立事实。
4. **Pack 扩展命名空间**：所有领域专属元数据一律挂载于 `ext.<pack_id>`（如 `ext.embedded_power`、`ext.code_anchor`），严禁污染顶层核心字段。
5. **零依赖解析与现实双兼容硬机制（不可妥协）**：
   - **受限 YAML 子集解析器（H6-A）**：`@pcos/palace-fs` 内置严格受限 YAML 子集解析器（支持标量、数组、2 层嵌套 Map 与多行块 `|`/`>`），永久保持微内核零三方运行时依赖。
   - **Auto-Hydration 人类零摩擦降级**：用户在 Obsidian 中手写缺少 Frontmatter 或缺少 `summary`/`id` 的纯 Markdown 笔记时，索引器**绝不拒绝收录**，而是读时自动虚拟补全（路径哈希作临时 `id`、H1/文件名作 `title`、文件 `mtime` 作 `updated`、首段前 120 字作 `summary`、默认 `status: inbox`）；仅对 Agent 写入与 Curator 晋升强制严检。
   - **Read-Time Schema Adapter 存量零改写兼容**：实盘核验 `${EMPLOYER_KB_ROOT}/_config/schema.yaml` 强制 7 字段为 `id / type / product / source_type / source_uri / editable / tags`（另含可选 `status`，且 `editable` 枚举为 `auto-generated | human-owned`）。挂载外部 Ring 2 Pack 时，通过 `palace.yaml` 中声明的 Schema Adapter 在索引读时投影为 Core 6 + 标准可选字段（保留已有 `status` 再回退 `active`，并将 `editable: auto-generated` 映射为 `generated`）+ `ext.embedded_power`，**零批量改写 267 篇存量文件**。

### 4.3 万级文档零上下文税路由与 Meta-MCP 系统调用边界

#### 4.3.1 三层渐进披露路由（`L0 → L1 → L2`）与零守护进程惰性增量同步

彻底根除 EvoKernel `syncFromDisk()` 全量重读与 `legacy-kb` `build_index.py` 全量 `DROP TABLE` 瓶颈，并坚持 **零独立后台常驻守护进程（H11-A）**：在 MCP 启动/查询及 Antigravity `PreInvocation` hook 执行 `<5ms` 惰性 `mtime/sha256` 增量变更检测（会话内可选轻量 `fs.watch`），确保知识库增长至 **10,000+ 篇** 时 AI 每次交互仍维持固定低 Token 预算：

| 披露层级 | 触发接口 | 返回载荷与 Token 预算上限 | 底层机制约束 |
| :--- | :--- | :--- | :--- |
| **`L0`（总图大厅）** | 启动加载 `00-Atlas` / `pcos_search(level="L0")` | 宫区统计、当前挂载的 Ring 0–3 列表、活跃项目清单（`≤ 500 tokens`） | 纯元数据统计，零正文读取 |
| **`L1`（摘要检索）** | `pcos_search(query, rings, types, limit)` | Top-K 命中卡的全限定 ID（`<mount_id>:<id>`）、`title`、`summary`（≤120 字）、`tags`、相关度、资产 URI 与新鲜度标记（`≤ 2,000 tokens`） | 基于增量 `palace.db`（`<5ms` 惰性 `mtime/size` 预检 + SHA-256 确认 + 原子 UPSERT/DELETE），融合双 FTS5（`unicode61` + `trigram`）+ `<3` 字符 CJK 加权回退 + `lexicon` 双语同义词/驼峰拆分；Phase 3 可选串联个人 `gdrive://` `fullText` 二级联邦检索 |
| **`L2`（精确切片）** | `pcos_inspect(id, tier="L2", section?, line_range?)` | 仅返回指定标题章节或起止行号片段（默认单片 `≤ 1,500 tokens`），并按需附带该卡 `code_anchors` 的实时 AST 验鲜结果与解析后的 `asset_refs` 路径/URI | 融合 `legacy-kb-mcp` 的 `section/line` 精准切片、`AssetProvider`（吸收 `kb_asset_locate`，H8-A）与 `@pcos/anchor-ast` 按需验鲜（非代码卡片零 AST 开销） |

#### 4.3.2 Meta-MCP 五大系统调用能力与 5 态动态演化映射（H4-A / Q9）

PCOS 延续“极简工具面、高内聚语义”范式，向所有 AI 宿主仅暴露 5 个正交系统调用，并将 **全生命周期 5 态动态演化（`create` / `update` / `supersede` / `move` / `retire`）** 全部收口映射于现有 5 工具内（绝不扩张第 6 个工具；详尽入参 Schema 留待 [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) 与 `schemas/mcp-tools.schema.json` 定义）：

| 系统调用 | 读写属性 | 核心产品职责（含 5 态演化映射） | 前置硬门禁与审计 | 严禁越界反例 |
| :--- | :--- | :--- | :--- | :--- |
| **`pcos_search`** | 只读（`R`） | 跨 Multi-Mount 执行 `L0` 概览与 `L1` 增量双 FTS5 + CJK + 同义词检索，按 Ring / Type / Mount 过滤；吸收 `kb_asset_locate` 定位逻辑资产 URI（H8-A） | 强制截断在预算上限内（`L0 ≤ 500`、`L1 ≤ 2,000 tokens`）；触发 `<5ms` 惰性增量检查；自动记录召回遥测至 `telemetry.db` | 严禁在检索结果中直接倾倒正文全文；严禁跨出已卸载 Ring 2 Pack 边界检索 |
| **`pcos_inspect`** | 只读（`R`） | 按 `<mount_id>:<id>` 精准读取 `L2` 章节（`section`）或行号切片（`line_range`），返回当前文件 `sha256` 供乐观锁写入，并按需执行 `code_anchors` AST 验鲜与 `asset_refs` 解析 | 默认单片 `≤ 1,500 tokens`；若 `@pcos/anchor-ast` 检测到源码签名漂移，强制标注 `stale` 告警并写审计日志 | 严禁无限制拉取万行全文；严禁将大体积二进制原件灌入 MCP 通道 |
| **`pcos_run`** | 受控执行（`X`） | 在 `@pcos/runtime-exec` 隔离沙盒中运行 `90-Capabilities/` 或 Ring 1 Kit 注册微工具（如 PDF/Office Extractor、校验、报文解码、Phase 3 `kb_lookup_customer` 客户查询等，H5-A / H8-A） | 强制校验 `--self-test` 退出码为 0、5s 超时截断、环境变量净化与 Windows/POSIX 进程树清理 | 严禁执行未注册任意 Shell 指令；严禁放任微工具将海量原始输出直接倾倒至对话上下文 |
| **`pcos_propose`** | 门禁写入（`W`） | 承接 5 态中的 **`create`（新建）**、**`update`（增量更新既有卡）** 与 **`supersede`（以新代旧并立链）**；按场景 D 三通道与场景 E 来源权限路由（含 Ring 2 `gated-rw` 白名单回写） | 强制全量通过 `@pcos/gatekeeper`（防伪抽象 Gate 1.5、密钥/危险命令、ReDoS、保密边界、`editable` 权限与 Ring 0 `hard-invariant` 校验）；`update`/`supersede` 强制校验 **`expected_sha256` 乐观锁**并落盘写前原子回滚快照 | 严禁绕过 `05-Inbox/` 直接覆写 `80-Domains/` 或 `90-Capabilities/`（AI 自主提炼）；严禁无 `expected_sha256` 盲覆盖人类编辑中的文件；严禁向 `mode: ro` 的 Ring 2 静默写入 |
| **`pcos_curate`** | 生命周期治理（`G`） | 承接 5 态中的 **`move`（跨宫区迁移并自动修链）**、**`retire`（归档/软删退役）** 以及 **`reflect_brief`（只读 `<1,500t` 跨环反思简报）**、**`05-Inbox/` 批量审阅晋升**、`supersedes` 折叠、重复卡归并、180 天衰变审计（支持 `decay_mode: activity \| recall_only` 与 `grace_days` 默认 14 天）、偏好冲突三选一裁决与过期锚点体检 | 批量变更前必先生成 dry-run 摘要、校验 `expected_sha256` 并建立回滚快照；任何软删除一律转入 `.pcos/trash/`（保留 30 天）；Ring 0 所有者可显式编辑/降级/退役任意 `hard-invariant` | 严禁静默硬删任何文件；严禁 Agent 未经人类确认自行将 `05-Inbox/` 候选规则晋升为全局强约束 |

### 4.4 跨 10–30 年抗熵增与防僵化机制（Executor vs. Curator 分离，H4-A）

个人知识库长期失败的头号原因是“只写不理，三年成垃圾场”，第二大风险是“旧规则永久锁死，系统逐步僵化”。PCOS 在机制层强制分离两种角色并内置防僵化闭环：

- **Executor（日常执行态）**：在日常开发、调研、聊天中保持极低写入摩擦——明确偏好即时落 `10-Self/`（1 行回执 + 1 秒撤销），人类投喂资料经 4 行编目单 1 行确认上架，AI 自主提炼的规则/知识默认落 `05-Inbox/`，绝不打断人类心流。
- **Curator（周期性抗熵增与防僵化态，`@pcos/curator` + `pcos_curate`）**：按周或按需运行确定性体检与整理任务：
  1. **Inbox 批量分诊**：展示 Gatekeeper 预检结果，由人类快速决策 Approve / Edit / Merge / Reject；
  2. **5 态演化与决策折叠**：支持带 `expected_sha256` 乐观锁的 `update` / `supersede` / `move` / `retire`；沿 `supersedes` 链将已过时方案自动降权归档，防止旧规范与新规范同时被检索造成 AI 精神分裂；
  3. **180 天衰变审计（Decay Audit）**：自动标出超过 **180 天**零召回且未更新的非核心卡片，支持 `decay_mode`（`activity` 默认活动口径 / `recall_only` 纯召回口径）与 `grace_days`（新卡默认宽限 14 天），提示人类决策续期（Keep）、归档（Retire）或降权；
  4. **跨环反思简报（`reflect_brief`）**：按周或按需输出只读 `<1,500 tokens` 反思简报（零后台 LLM API Key），汇总待编织 Ring 3 聚类、检索盲区与漂移告警；
  5. **偏好冲突三选一裁决（3-Way Prompt）**：当新捕获的偏好或原则与 `10-Self/` 既有条目冲突时，强制弹出三选一提示——**① 覆盖旧偏好（自动记 `supersedes`） / ② 保留旧偏好 / ③ 拆分为带作用域条件的并存规则**；Ring 0 所有者对 `hard-invariant` 始终保有显式修订与退役全权；
  6. **重复、孤儿与资产守卫**：识别高度相似笔记建议合并，标出断链、超期停留在 `05-Inbox/` 或代码符号已失效（`stale`）的记忆卡片；校验 `asset_refs`（`${ASSETS_ROOT}`/`feishu://`/`gdrive://`）引用完整性，并通过 `pre-push` 拦截超过 2MB 文件、二进制垃圾与疑似密钥。

---

## 5. 核心场景与有环工作流需求

PCOS 将宏观思考与微观工程纳入同一套**有环认知工作流网络**——允许从任意一级入口切入，并显式支持**下游实证向上游反向回流**，杜绝传统瀑布流“文档写完即过时”的顽疾。

```mermaid
flowchart LR
    A["场景 A：模糊探索 (20-Exploration)"] -->|"问题收敛"| B1["场景 B1：Greenfield 新项目 PRD"]
    A -->|"待核实未知项"| C1["场景 C1：深度调研 (50-Research)"]
    C1 -->|"实证结论支撑"| B1
    C1 -->|"实证结论支撑"| B2["场景 B2：Brownfield 增量 Delta Spec"]
    B1 --> ARCH["技术选型与架构评估 (40-Architecture / ADR)"]
    B2 --> ARCH
    ARCH -->|"反向回流：caused_by ADR 倒逼修订"| B1
    ARCH -->|"反向回流：caused_by ADR 倒逼修订"| B2
    ARCH -->|"架构拍板"| EXEC["编码与交付 (70-Projects / PROJECT_STATE)"]
    C3["场景 C3：新机型/新仓 Bootstrap SOP"] --> B2
    C3 --> EXEC
    EXEC --> C4["场景 C4：收尾复利沉淀 (Compound)"]
    C2["场景 C2：系统学习 (60-Learning)"] --> C4
    C4 --> D["场景 D：三通道防毒化沉淀 (10-Self / Inbox / AST Memory)"]
```

### 5.1 场景 A：模糊方向探索协议（`20-Exploration/`）

- **用户痛点**：想法尚处混沌期时，普通 AI 往往急于讨好并一口气生成长篇代码或过度设计的方案，直接把思考锁死在错误前提上。
- **触发条件**：用户表达开放式念头、目标边界模糊、核心约束缺失或显式进入探索模式。
- **强制行为护栏**：
  1. **禁止过早落方案与写码**：在问题定义、成功标准与核心制约未明确前，AI 严禁直接输出详细技术架构或业务源码。
  2. **苏格拉底式反证追问**：每轮聚焦 2–4 个高信息增益问题，主动暴露隐含假设、边界条件与失败模式（优先切入反论证）。
  3. **多假设并行对比**：将讨论结果结构化沉淀在 `20-Exploration/<slug>.md`，保留被证伪的想法及证伪理由（防止半年后重蹈覆辙）。
- **退出门禁**：用户明确拍板三选一——① 问题已收敛，生成 Problem Brief 转入 **场景 B（产品设计）**；② 存在关键知识盲区，派生任务转入 **场景 C1（深度调研）**；③ 构想不成立，标注证伪原因归入 `99-Archive/`。

### 5.2 场景 B：产品设计主工作流 × 技术选型反向回流闭环（核心深写）

本工作流覆盖从需求立项到架构拍板的完整闭环，显式区分 **新项目** 与 **旧项目新需求** 两条入口，并建立可追溯的 **架构 → 产品反向回流边**。

#### B.1 入口双叉：Greenfield vs. Brownfield Delta Spec

| 维度 | 分支 B1：新项目（Greenfield PRD） | 分支 B2：旧项目新需求（Brownfield Delta Spec） |
| :--- | :--- | :--- |
| **适用场景** | 从零立项的新系统、新工具或重大换代重构 | 既有代码仓/既有产品（如逆变器固件机型、既有软件）新增特性或修复系统性缺陷 |
| **强制前置动作** | 读取 `10-Self/` 偏好 + `20-Exploration/` / `50-Research/` 上游结论 | **强制先读目标仓上下文**：`PROJECT_STATE.md` + `git-context.mjs --brief` + 受影响模块源码与既有 ADR，严禁盲猜现状 |
| **核心产物规格** | 完整 PRD：定位与 Non-Goals、概念架构、核心场景、验收 SLA、分阶段路线图、编号决策锚点 | **增量规格（Delta Spec）**：① 现状基线与因果根因；② 新增/变更契约（仅写增量）；③ 精确影响半径与严禁触碰的非修改边界；④ 存量缺陷三级分流清单（因果链根因 / 阻塞请示 / 非阻塞仅旁注）；⑤ 回归与验收门禁 |
| **防失控护栏** | 必须包含 Explicit Non-Goals 与编号决策锚点供逐条拍板 | 严禁借新需求顺手重构无关存量代码；所有改动必须可映射到最小影响半径 |

#### B.2 下游衔接与「架构 → 产品」反向回流闭环

当 PRD 或 Delta Spec 冻结进入 `40-Architecture/` 技术选型与架构评估后，若技术调研、原型验证或物理平台限制（例如：Windows 下 Antigravity `filterConfinedDiscoveredPaths` 禁止跨根软链；或 16-bit DSP `CHAR_BIT==16` 导致内存模型与原协议假设冲突）**证伪了上游产品需求的前提假设**，系统强制执行以下**反向回流协议**，严禁“口头变通、代码与 PRD 永久劈叉”：

```mermaid
sequenceDiagram
    participant P as 产品层：PRD 与 Delta Spec
    participant A as 架构层：技术选型与 ADR
    participant U as 用户决策者
    participant S as 活态指针：PROJECT_STATE.md

    P->>A: 1. 输入已冻结需求条款与 SLA 约束
    A->>A: 2. 开展方案对比、原型验证与物理约束检查
    alt 约束全部满足
        A->>U: 3a. 提交选型矩阵与 ADR 拍板
        U->>S: 4a. 签字确认，更新 PROJECT_STATE 进入编码
    else 发现物理瓶颈或前提被证伪（触发反向回流）
        A->>A: 3b. 起草 ADR，强制填写 caused_by 指向受影响 PRD 条款
        A->>P: 4b. 发起回流修订提案（说明硬伤、代价对比与替代需求边界）
        P->>U: 5b. 呈报用户审阅（接受降级/改需求 vs 批准更高工程成本）
        U->>P: 6b. 拍板并同步更新 PRD / Delta Spec 版本与决策记录
        P->>S: 7b. 锁定新基线与 ADR 关联，解除编码阻塞
    end
```

- **反向回流硬契约**：
  1. 触发回流的 ADR 必须使用标准模板（[`adr/0000-template.md`](adr/0000-template.md)）并在 Frontmatter 写入 `caused_by: ["<prd-doc-id>#<anchor>"]`；
  2. 受影响 PRD / Delta Spec 在对应条款旁追加修订溯源指针指向该 ADR 编号；
  3. 对应 Git Commit（Tier 2）必须记录带稳定 `[kebab-key]` 的 `Decision:` / `Supersedes:` Trailer，使决策演化在知识库与 Git 历史双向闭合。

#### B.3 跨会话活态接续（`PROJECT_STATE.md`）

每个活跃项目维护唯一一份精简活态状态卡 `PROJECT_STATE.md`（≤ 120 行），强制包含：当前所处阶段、已拍板关键决策与 ADR 索引、当前活跃阻塞点、下一步精确可执行动作、最近 Milestone Tag / Commit。**防双源漂移硬约束（已拍板 Q1-A）**：单项目仅允许存在**唯一可写真源**（立项于 `70-Projects/<slug>/PROJECT_STATE.md`，或挂钩代码仓时置于约定路径并在 `70-Projects/<slug>/` 保留只读单向同步指针）；严禁双端独立编辑导致状态分裂。新会话或换 AI 模型冷启动时，AI 仅需读取 `PROJECT_STATE.md` + `git-context.mjs --brief`，即可在 3 句话内准确接续工作，彻底消除重复铺垫背景的上下文税。

### 5.3 场景 C：同级一级工作流

#### C1 深度调研工作流（`50-Research/`）
- **输入**：明确调研命题、评估维度与决策目标。
- **执行协议**：区分一手实测证据与二手资料；对每个核心结论强制标注置信度（`HIGH / MID / LOW / UNKNOWN`）与失效边界；显式记录被证伪的流行方案与反例；输出高密对比表格与可执行建议。
- **沉淀流向**：报告归档于 `50-Research/`，可被 `30-Product/` / `40-Architecture/` 直接引用，常青结论经提炼晋升至 `80-Domains/`。

#### C2 系统学习工作流（`60-Learning/`）
- **输入**：待掌握的新领域、核心技术栈或经典著作。
- **执行协议**：制定分层学习地图（概念依赖 DAG）→ 以费曼输出法重构为个人语言卡片 → 设计反例题与边界测试验证真懂而非假懂 → 定期通过 Curator 串联既有知识形成跨领域类比。
- **沉淀流向**：成熟的心智模型晋升至 `80-Domains/` 或 `10-Self/` 决策原则库。

#### C3 新机型 / 新代码仓一键接入 SOP（Bootstrap Workflow）
面向用户高频的 **新硬件机型仓（如新逆变器/UPS 型号）** 与 **新软件工程仓** 接入需求，提供标准 5 步确定性接入流水线（`pcos bootstrap`）：
1. **识别与选配套件**：判定项目类别并绑定适用的 Ring 1 Kits（如 `embedded-power-firmware` 或 `software-engineering`）及所需 Ring 2 Pack（如 `employer-kb` 只读挂载）。
2. **生成实例画像**：在目标仓生成 `.agents/PROFILE.md`，隔离填入该机型/该仓专属硬件约束、编译工具链与范围边界，严禁回污染 Ring 1 通用套件。
3. **实体镜像分发（Windows 红线）**：调用 `@pcos/host-sync` 将选中 Kit 规则以**确定性实体镜像**写入仓内目标路径，并运行 `--check` 校验零漂移（严禁跨根 symlink/Junction）。
4. **注册项目活态枢纽**：在个人宫殿 `70-Projects/<slug>/` 创建初始 `PROJECT_STATE.md` 与双链索引。
5. **激活工程门禁**：按需一键装配 Agent-Native `.githooks/commit-msg`（纯 LF）、`pre-push` 密钥与大文件守卫及 `AGENTS.md` 冷启动入口。

#### C4 任务收尾复利沉淀（Compound Workflow）
在任意项目迭代、故障排查或方案评审完成验收后，系统触发轻量收尾复盘：
- 仅提炼**经验证成立**的经验（未实测验证的假设禁止固化）；
- 自动判别资产归属层级（单点代码故障 → Ring 3 AST 记忆；通用方法论 → Ring 0/1 规则升级；可复用脚本 → 带 `--self-test` 的微工具；个人品味调整 → `10-Self/`）；
- 全部进入场景 D 防毒化通道，杜绝“经验只留聊天记录里，关窗即忘”。

### 5.4 场景 D：双向沉淀、防毒化与安全门禁需求

为彻底解决个人知识库“审核太重无人用、放任自流变垃圾场”的两难，PCOS 按风险等级实施 **三通道差异化沉淀机制**：

| 沉淀通道 | 适用对象 | 写入路径与审批模式 | 强制门禁与可逆保护 |
| :--- | :--- | :--- | :--- |
| **通道 1：个人偏好通道** | 协作风格、格式洁癖、命名习惯、反模式红线 | 明确偏好指令经对话自然捕获 → **即时写入 `10-Self/` 并经 `HostAdapter` 同步宿主**（Phase 2 Antigravity，Phase 3 多宿主），回复附 1 行回执 + 1 秒撤销；模糊推测须先询问再写（Q4-A / Q8-B） | 写入前在 `.pcos/telemetry.db` 保存原子回滚点，支持对话一句话或 `pcos undo-pref` **1 秒回滚**；与既有偏好冲突时弹出三选一裁决（覆盖 / 保持 / 条件化并存，H4-A）；拦截雇主密级混入。 |
| **通道 2：代码锚点记忆通道** | 具体代码仓的架构约束、隐蔽坑点、已验证故障根因 | **双落盘隔离模式（`type: memory`，Q5-A）**：① **默认模式（雇主仓零污染）**落盘于个人宫殿 `70-Projects/<slug>/memories/`（Obsidian 原生可见，以 `repo_id` + `code_anchors` 跨仓锚定目标源码，严禁向公司固件等雇主 Git 仓提交个人记忆）；② **可选仓内模式**仅当为个人可控仓或团队明确声明共享时，才按 `.agents/PROFILE.md` 落盘于仓内指定可见目录（或 gitignored 本地目录） | 必填 `code_anchors`（相对路径 + 符号指纹）与实测验证依据，禁存雇主大段专有源码；经 `@pcos/gatekeeper` 安全/对比证据校验；后续读取时由 `@pcos/anchor-ast` 验鲜，源码签名变更即标 `stale` 阻断过时误导。 |
| **通道 3：知识与能力通道** | 通用规则、工作流技能、受控微工具、常青领域知识 | **AI 自主提炼**一律先投递至 **`05-Inbox/` 隔离态**（默认不入高频高权召回）→ 人类/Curator 批量审阅晋升至 `80-Domains/` 或 `90-Capabilities/`（Q5-A）；**人类主动投喂**的外部资料走 §5.5 双脑图书管理员 4 行编目单 1 行确认上架（H2-A） | 强制过 `@pcos/gatekeeper` 流水线：① **Gate 1.5 防伪抽象**（通用规则禁混产品型号/阈值/符号名）；② **安全与密钥扫描**（拦危险命令/凭证）；③ **ReDoS 静态检测**；④ 微工具必带 `--self-test` 且沙盒退出码为 0；⑤ 既有卡写入强制 `expected_sha256` 乐观锁与写前快照。 |

**全局安全与可逆底线**：
- **零静默硬删**：CLI/Agent 触发的任何删除操作均移动至 `.pcos/trash/` 并保留 30 天；批量修改/同步前必须先产出 dry-run 变更摘要并建立工作区快照。
- **防毒化与防僵化并重（H4-A）**：暴露通用方法论缺陷时，优先通过 `supersedes` 升级既有规则/文档；同时通过 180 天衰变审计、偏好冲突三选一及 Ring 0 所有者编辑/退役 `hard-invariant` 权限防止规则体系僵化。
- **ADR-0002 修订**：`ai_distilled` 通道强制锁定 `status: inbox`，禁止调用方通过 `frontmatter.status` 覆写直入 `active`；`update/supersede` 修改 `human-owned` 文档须显式人工确认或 `auto_confirm`。

### 5.5 场景 E：双脑图书管理员与外部资料入库工作流（Dual-Brain Librarian 6-Step SOP，H1-A / H2-A / H5-A）

针对用户日常收集论文、手册、PDF Datasheet、网页纪要与技术长文的“只存不理、入库成本高”痛点，PCOS 采用 **双脑图书管理员（Dual-Brain Librarian）** 架构，零独立后台 LLM API Key：

- **双脑分工（H1-A · 经 ADR-0002 强化）**：
  - **确定性内核左脑（`pcos-catalog stage` + `@pcos/curator` + `@pcos/gatekeeper` + `@pcos/palace-fs`）**：执行原件对称子库锁定与 SHA-256 去重、无损合并格/换行 IR 抽取、确定性《硬事实账本》（`Fact Ledger`）提取、Top-8 同级关联探针、机械保真门与防孤岛双链门禁、`expected_sha256` 乐观锁单事务批量原子写、写前快照与 30 天回收站。原始资产与云同步原始表留存 `${ASSETS_ROOT}`，不进入常规 `palace.db` FTS5 索引（`Distill-Before-Evict`）。
  - **宿主会话语义右脑（活跃对话会话）**：零额外 API Key，在当前会话内完成多对多同级拆解融合（新建原子卡 + 更新邻卡双向双链 + 同步升级结构化查询微工具），展示 1 张紧凑多卡融合表由用户 1 次确认后经 `operations[]` 原子落盘。
- **三大零摩擦入口（H1-A / H11-A）**：
  1. **对话投喂（Chat Feeding）**：用户在聊天中粘贴内容、链接或指向本地文件；PDF/Office 由 Ring 1 Extractor 微工具（`pcos_run`）或 Antigravity 原生多模态 `read_file` 提取，微内核 `packages/*` 保持零三方依赖（H5-A）。
  2. **投递箱触发（`05-Inbox/incoming/`）**：用户将原始资料拖入 `05-Inbox/incoming/`，Antigravity `PreInvocation` hook 执行 `<5ms` 惰性检测并在会话开始时提示待编目条目（零常驻后台守护进程，H11-A）。
  3. **CLI 显式入库（`pcos ingest <path>`）**：预提取元信息并生成待编目清单，交由会话编目或显式 `--auto` 执行。
- **按来源分级的上架权限（H2-A）**：
  - **人类主动投喂资料**：单篇展示 **4 行编目单**（`目标路径` / `type + tags` / `summary` / `关联双链与重复检测`），多篇展示紧凑批量表，用户 **1 行确认**后直达正式宫区（`50-Research`/`60-Learning`/`80-Domains`/`70-Projects` 等）；或由用户显式指定 `--auto` 自动上架（同样受 30 天 `.pcos/trash/` 与回滚快照保护）。
  - **AI 自主提炼的规则与常青知识**：严格遵循 Q5-A，一律落入 `05-Inbox/` 隔离态，等待人类批量审阅晋升。

```mermaid
flowchart TD
    IN1["入口 1: 对话投喂 (文本 / 链接 / 本地路径)"] --> S1
    IN2["入口 2: pcos-catalog stage (raw -> 冷锁 + 无损 IR + Fact Ledger + Top-8 探针)"] --> S1
    IN3["入口 3: 1:1 兼容 CLI pcos ingest target-path"] --> S1

    S1["Step 1 捕获与无损提取: 密级判定 + 冷资产锁定 asset_refs + 无损 Canonical IR / Fact Ledger / 多模态兜底"] --> S2
    S2["Step 2 去重与同级探针: pcos_search 核查 SHA-256 与 Top-8 同级卡 (create / update / supersede)"] --> S3
    S3["Step 3 多对多融合编目: 生成单卡或 operations[] 批量提案 (Core 6 + >=2 同级双链 + Fact Ledger)"] --> S4
    S4{"Step 4 保真门禁与来源权限分流 (@pcos/gatekeeper + Fidelity Gate + H2-A)"}

    S4 -->|"人类主动投喂 (默认)"| H1["展示 4 行编目单 / 批量表 → 人类 1 行确认"]
    S4 -->|"人类主动投喂 (--auto)"| S5
    S4 -->|"AI 自主提炼规则 / 知识 (Q5-A)"| IB["隔离落盘 05-Inbox/ (status: inbox) → 待 Curator 批量审阅"]
    H1 -->|"确认上架"| S5

    S5["Step 5 单事务原子上架: pcos_propose(operations[], fact_ledger) / pcos_curate + expected_sha256 + 写前快照"] --> S6
    S6["Step 6 增量入索与回执: palace.db 单文件 UPSERT (<=50ms) + 1 行回执与 30 天回滚句柄"]
```

- **Librarian 6 步标准作业程序（6-Step SOP）**：
  1. **捕获与提取（Capture & Extract）**：校验密级（雇主资产锁 `local://${ASSETS_ROOT}`/`feishu://`，个人非密级大文件可分流 `gdrive://`）；PDF/Office 走 Ring 1 Extractor 或多模态 `read_file`，严禁微内核引入解析三方依赖。
  2. **去重与关联探针（Dedup & Link Probe）**：调用 `pcos_search` 识别精确重复或高度相似既有卡，判定执行 `create`、`update` 还是 `supersede`。
  3. **会话内语义编目（Semantic Cataloging）**：在当前会话内生成唯一目标宫区、Core 6、`summary (≤120 字)`、`tags`、`links` 与 `asset_refs`。
  4. **门禁预检与权限分流（Gate & Authority Routing）**：过 `@pcos/gatekeeper`（防伪抽象、密钥/ReDoS、保密边界、`editable` 权限）；按 H2-A 区分人类投喂（4 行编目单 1 行确认或显式 `--auto`）与 AI 自主提炼（必经 `05-Inbox/`）。
  5. **原子上架与快照保护（Atomic Shelving）**：通过 `pcos_propose`/`pcos_curate` 执行 Windows 安全原子写，附 `expected_sha256` 乐观锁与写前快照。
  6. **增量入索与回执（Incremental Index & Receipt）**：单文件增量更新 `palace.db`（P95 ≤ 50ms），输出 1 行上架回执与 30 天回滚句柄。

---

## 6. EvoKernel 融合迁移与能力边界需求

### 6.1 痛点清算与资产处置矩阵

基于本机对 `${WORKSPACE_ROOT}/EvoKernel`（v0.5.0，46 生产文件 **60,474 行**，18 测试套件 **31,256 行 / 410 用例**；另含现网 2,105 行 `evo_antigravity_hook.mjs`）与 `${EMPLOYER_KB_ROOT}`（`legacy-kb-mcp`，**267 篇文档**）的实盘核验，明确全部存量模块的去留与归属目标（含 H7-A / H8-A / H12-A）：

| 处置策略 | 现有资产精确锚点 | PCOS 目标归属 | 核心迁移理由与改造要求 |
| :--- | :--- | :--- | :--- |
| **拆解迁移复用** | `EvoKernel/src/core/gatekeeper/{abstraction-gates.ts(707L), security-patterns.ts(635L), redos-guard.ts(452L), workspace-snapshot.ts(1318L)}` | `packages/gatekeeper` (`@pcos/gatekeeper`) | 保留经过 410 测试验证的防伪抽象、密钥/危险命令、ReDoS 扫描与快照回滚原语；按 600 物理行硬上限（软目标 ≤400 行）拆细；**彻底废弃 2,930L `evaluator.ts` 巨石，重写为可插拔中间件管线**。 |
| **拆解迁移复用** | `EvoKernel/src/core/memory/{lexical-mask.ts(925L), symbol-extractor.ts(1989L), freshness-verifier.ts(2705L), git-utils.ts(580L)}` | `packages/anchor-ast` (`@pcos/anchor-ast`) | 极高价值（含 C/C++/Rust/TS/Py 注释续行与符号指纹历史修复）；拆分为按语言独立文件（≤600 物理行），仅对含 `code_anchors` 的卡片按需触发，零拖累纯文档检索。 |
| **融合升级重构** | `EvoKernel/src/core/lexicon.ts(707L)` + `${EMPLOYER_KB_ROOT}/_tools/{build_index.py(227L), mcp_server.py(730L)}` | `packages/index-engine` (`@pcos/index-engine`) | 融合 EvoKernel 双语同义词/驼峰拆分/词干提取与 `legacy-kb` 双 FTS5（`unicode61` + `trigram`）+ `<3` 字符 CJK 加权回退；彻底改为 **单文件增量 UPSERT/DELETE + `<5ms` 惰性检测**（零后台守护进程，H11-A），消灭全量重读与 `DROP TABLE`。 |
| **抽象+分期迁移** | `EvoKernel/src/core/profile-sync.ts(596L)`、`profile-import.ts(602L)`、`evo_antigravity_hook.mjs(2105L)` + `${WORKSPACE_ROOT}/firmware-repos/.shared-agents/sync-plugins.mjs(403L)` 范式 | `packages/host-sync` (`@pcos/host-sync`) | 抽象 `HostAdapter` 接口（Q8-B / H10-A）：**Phase 2** 深度实现 Antigravity Adapter、模块化 **`pcos-antigravity-hook`**（单文件 ≤600 行替代 2,105L 巨石，H7-A）与 Ring 3 确定性实体镜像 + `--check`；**Phase 3** 扩展 Claude Code / Codex / Cursor / Windsurf（复用 6,000 字符守卫与 Token 预算仪）。 |
| **拆解迁移复用** | `EvoKernel/src/core/sandbox.ts(755L)`、`hook-engine.ts(309L)` | `packages/runtime-exec` (`@pcos/runtime-exec`) | 复用 `--self-test` 协议、5s 超时、环境净化、Windows/POSIX 进程树清理与双语纠偏信号识别；拆分满足 600 物理行红线（软目标 ≤400 行）。 |
| **协议复用+代码重写** | `EvoKernel/src/mcp/handlers.ts:49-280`（5 工具协议）+ `legacy-kb-mcp` `kb_asset_locate` / `kb_lookup_customer` | `packages/mcp-server` / `packages/palace-fs` / `kits/embedded-power-firmware` | 保留低工具数与 `L0/L1/L2` 渐进披露，映射 5 态动态演化至 `pcos_search`/`pcos_inspect`/`pcos_run`/`pcos_propose`/`pcos_curate`（废弃 4,081L `handlers.ts`）；**`kb_asset_locate` 吸收进核心 `AssetProvider` + `pcos_search`/`pcos_inspect`**，**`kb_lookup_customer` 归属 Phase 3 `kits/embedded-power-firmware` 作为 `pcos_run` 微工具**（H8-A）。 |
| **重写为薄 CLI 命令** | `EvoKernel/src/cli/{bootstrap.ts(814L), audit.ts(1938L), score.ts(1350L)}` | `packages/cli` (`@pcos/cli`) | 按 H12-A 拆解为独立薄子命令文件（`pcos bootstrap` / `pcos doctor` / `pcos stats` / `pcos ingest` 等），核心诊断、评分与建档逻辑下沉至 `@pcos/curator` 与 `@pcos/gatekeeper`。 |
| **推倒重来** | `storage.ts(2651L)`、`telemetry.ts(2917L)`、`cli/index.ts(4580L)`、`cli/init.ts(2448L)`、`cli/harness.ts(2446L)` | `packages/{contracts, palace-fs, telemetry, curator, cli}` | 按 Visible Layout、受限 YAML 子集解析器（H6-A）、Multi-Mount、Read-Time Schema Adapter、多后端 `AssetProvider`、物理分库（`palace.db` vs `telemetry.db`）与薄入口全量重构。 |
| **彻底剥离 / 废弃** | `src/templates/ui/*(~9,100L)`、`cli/ui.ts(1927L)`、`workbench-actions.ts(2718L)`、`ide/vscode-extension.ts(680L)`、`tools/deliverable.ts(2096L)`、**`mcp/proxy.ts(549L)`、`cli/virtualize.ts(905L)`、`cli/visualizer.ts(894L)`** | 人类工作台回归 **Obsidian**；交付件校验剥离至 `kits/deliverable-qa`；其余永久废弃（H12-A） | 永久禁止将前端 SPA、IDE 插件、MCP 代理转发、虚拟化/可视化实验命令及行业交付件校验塞回核心微内核。 |

### 6.2 融合五大硬架构约束

1. **物理分库铁律**：`.pcos/palace.db`（100% 可从纯文本无损重建的索引与图谱库）与 `.pcos/telemetry.db`（召回事件、门禁审计、偏好 1 秒撤销快照与写前原子回滚快照）物理分库，严禁混表。
2. **Visible Layout 不可逆转**：废除 `.evo/` 存知识的全部假定；所有人类与 AI 资产存放于 13 个可见目录，`.pcos/` 仅存可忽略的运行态产物。
3. **Multi-Mount 取代 1:1 重定向**：废除 `sharedEvoDir` 单字符串映射，全面升级为支持 Ring 0 + 多 Ring 1 Kits + 多 Ring 2 Packs（`ro` / `gated-rw`）+ Ring 3 Workspace 的层叠挂载表。
4. **11 包严格 DAG 隔离（含 H12-A 向下依赖边）**：源码按 [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) 定义的 5 层严格无环 DAG 划分（`Pkg Layer 0` `contracts` → `Pkg Layer 1` `palace-fs`/`telemetry` → `Pkg Layer 2` `index-engine`/`anchor-ast`/`gatekeeper`/`runtime-exec`/`host-sync` → `Pkg Layer 3` `curator` [含向下边 `curator -> host-sync`] → `Pkg Layer 4` `mcp-server`/`cli` [含向下边 `mcp-server -> host-sync` 与 `mcp-server -> anchor-ast`]），CI 强制检测循环依赖与越层引用。
5. **双跑验证与一次性切换清单（Q3-A / H7-A / H8-A）**：Phase 2 验收期支持新 `pcos_*` 与旧 `evo_*` / `legacy-kb-mcp` 短期双跑对照验证（召回与门禁零回退）；验收达标后**一次性切换**至主力 `pcos_*`（5 工具）并停用旧 `evo-kernel` / `legacy-kb-mcp`。**强制切换核查清单（5 项全绿）**：① 全局 `mcp_config.json` 切换为 `pcos`；② 全局 `hooks.json` 切换为模块化 `pcos-antigravity-hook`；③ `GEMINI.md` 全局指令切换至 `pcos_*` 协议；④ `chat-copilot` 只读 MCP 白名单同步更新为 `pcos_search`/`pcos_inspect`；⑤ `kb_asset_locate` 由核心 `AssetProvider` 承接、`kb_lookup_customer` 纳入 Phase 3 `kits/embedded-power-firmware` 排期。

---

## 7. 工程治理、质量底线与演进规范需求

为从 Day 0 根治历史项目“越写越乱、换模型失忆”的隐患，PCOS 将工程纪律提升为产品一等需求（完整细则落盘于 [`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md)）：

### 7.1 Agent-Native Commit Message 协议（继承《【feishu】Commit Message》拍板标准）

- **全英文精炼技术风格**：严禁 `Model:`、`Assisted-by:` 等 AI 归因噪音；Header `≤ 72` 字符（`<type>(<scope>)[!]: <subject>`，祈使句、小写开头、无尾句号）。
- **15 个无重叠 Canonical Scopes**：1:1 映射 Monorepo 物理边界——`contracts`、`palace`、`index`、`ast`、`gatekeeper`、`telemetry`、`exec`、`curator`、`host-sync`、`mcp`、`cli`、`kits`、`docs`、`tooling`、`multi`（跨 `≥ 2` 域必带 `Scopes:` Trailer）。
- **分级 Body 与抗 Rebase Trailers**：
  - **Tier 1**（`fix`/`docs`/`test`/`chore`/`build`/`ci`/`revert`）：必填 `Why:`（动机/根因，禁复述 diff）+ `Verify:`；
  - **Tier 2**（`feat`/`refactor`/`perf`/`!`/`multi`）：额外必填 `≥ 1` 条带稳定 `[kebab-key]` 的原生 Git Trailer（`Decision:` / `Rejected:` / `Invariant:` / `Supersedes:`），彻底防止换模型丢失 Decision Shadow。
- **千次提交 O(1) 冷启动与硬门禁**：每 ~25–30 次提交或架构跃迁打 Annotated Milestone Tag（`≤ 20` 行），配零依赖 `scripts/git-context.mjs` 自动按 `Supersedes:` 折叠失效决策；`.githooks/commit-msg`（`.gitattributes` 锁死 LF）强制拦截违规提交，**严禁 `--no-verify`**；Windows 统一走 `git commit -F <file>`；仓库 `git init` 随 Phase 2 S4 与 `.githooks/` 同步落地（H10-A）。

### 7.2 源码反巨石化与命名规范需求（Q6-C / H9-A / H5-A / H6-A）

| 维度 | 强制底线 | 验收手段 |
| :--- | :--- | :--- |
| **单文件行数** | 物理总行数（`wc -l` / `ReadAllLines`）**软目标 ≤ 400 行**，**CI 硬上限 600 物理行**（作用域：`packages/*/src/**` 与 `scripts/**`；`tests/**` 豁免但按场景拆分；数据表/词典豁免须附 ADR 与原因注释） | CI 自动化行数扫描脚本 `scripts/check-file-limits.mjs` 阻断合并 |
| **单函数复杂度** | 单函数 **≤ 50 行**，圈复杂度 **≤ 10**，最大嵌套 **≤ 3** | 静态 Lint 门禁 |
| **职责命名隔离** | 源码 `kebab-case.ts`；接口禁 `I` 前缀；函数读写动词严格分离（`query*/parse*/resolve*` vs `write*/upsert*/apply*/mirror*`）；严禁创建 `utils.ts`/`helpers.ts`/`common.ts` 垃圾桶文件 | Code Review 清单 + 静态规则校验 |
| **运行时纯净度** | Node `>= 22.5` ESM + strict TypeScript + `node:sqlite` + `node:test`，微内核 `packages/*` 零三方运行时依赖（PDF/Office 提取外置 Ring 1 Extractor 或多模态 `read_file` [H5-A]；YAML 采用 `@pcos/palace-fs` 受限子集解析器 [H6-A]） | `package.json` 依赖审计门禁 |

### 7.3 四层自动化测试金字塔与全文档套件路线

- **测试金字塔**：`Test Layer 1` 包内确定性单测（`packages/*/tests/`，`node:test`，零网络）→ `Test Layer 2` 跨包集成测试（`tests/integration/`：Multi-Mount、增量索引、`legacy-kb` Adapter、Gatekeeper、Meta-MCP）→ `Test Layer 3` 平台 E2E 测试（`tests/e2e/`：Windows PowerShell、Hook 拦截、实体镜像 `--check`）→ `Test Layer 4` 万级文档性能基准（`benchmarks/`）。
- **自顶向下全文档门禁**（导航见 [`docs/README.md`](README.md) 与 [`docs/07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md)）：
  - `00-USER-PROFILE-AND-PREFERENCES.md`（已完成）→ `01-PRD.md`（**已冻结 v1.4**）→ `02-ARCHITECTURE.md`（已冻结 v1.2）→ `03-UX-INTERACTION.md`（已冻结 v1.2）→ `04-ENGINEERING-STANDARDS.md`（已冻结）→ `05-EVOKERNEL-MIGRATION-PLAN.md`（已冻结）→ `06-TEST-AND-ACCEPTANCE.md`（已冻结）→ `07-DEVELOPMENT-PLAN.md`（S1–S18 `v1.0.0` 已闭环）。

---

## 8. 分阶段路线图与可量化验收指标（Phase 0 ~ Phase 3）

### 8.1 分阶段演进路线图（映射 [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md) S1 ~ S18）

| 阶段 | 状态 | 核心目标与交付物 | 退出门禁（Exit Gate） |
| :--- | :--- | :--- | :--- |
| **Phase 0：考古摸底与基线定界** | **已完成** | 本机 6 大资产实盘核验、EvoKernel 痛点清算、[`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md) 落地、Monorepo 与 `palace-template/` 物理骨架创建。 | 全仓事实核验 100% 实证对齐、零虚构路径、0 断链。 |
| **Phase 1：自顶向下蓝图对齐与契约冻结（S1 ~ S3）** | **已闭环（v1.0.0 → v1.5.0）** | 冻结本 PRD（现演进至 v1.4，含 Q1~Q10 & H1~H12、`ADR-0001` 与 `ADR-0002`）、[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)、[`03-UX-INTERACTION.md`](03-UX-INTERACTION.md)、[`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md)、[`05-EVOKERNEL-MIGRATION-PLAN.md`](05-EVOKERNEL-MIGRATION-PLAN.md)、[`06-TEST-AND-ACCEPTANCE.md`](06-TEST-AND-ACCEPTANCE.md) 与 6 份 JSON Schema。 | 已签字冻结，后续架构回流由 ADR 持续维护。 |
| **Phase 2：微内核 MVP、双库增量引擎与核心切换（S4 ~ S14）** | **已闭环发布（v1.0.0 → v1.5.0）** | 落地 Git Hooks/600 行/DAG/密钥守卫与 11 个 `@pcos/*` 包（受限 YAML、物理分库、`<5ms` 惰性增量双 FTS5 + CJK bigram + 断崖截断、Read-Time Schema Adapter、`AssetProvider`、Gatekeeper、AST 按需验鲜、双脑 Librarian、5 态演化、`HostAdapter` + Antigravity、`pcos-antigravity-hook`、Ring 3 实体镜像、Meta-MCP `pcos_*`）；完成 5 项切换并演进至 `v1.5.0`。 | 全量单测、Windows/Linux CI 与 `v1.0.0`–`v1.5.0` 发布验收已通过。 |
| **Phase 3：全有环工作流、多宿主与云盘联邦、万级压测（S15 ~ S18）** | **已闭环发布（v1.0.0 → v1.5.0）** | 落地 4 个 Ring 1 `kits/`（版本 `1.5.0`）、多宿主 `HostAdapter` 扩展、个人非密级 `gdrive://` `fullText` 二级联邦、万级 SLA 压测、`EXT-003` 双语召回准确度基准、分层 18+4 密钥/PII 守卫与 `reflect_brief` 认知飞轮。 | 万级 SLA、`EXT-003` 4 桶基准与多宿主 E2E 全绿，已发布 `v1.0.0`→`v1.5.0` Milestone Tags。 |

### 8.2 可量化核心验收指标（North Star SLA）

| 指标类别 | 验收指标项 | 目标阈值（硬指标） | 验证载体 |
| :--- | :--- | :--- | :--- |
| **万级扩展性能** | 10,000 篇文档规模下，单文件增量更新索引延迟（P95） | **≤ 50 ms** | `benchmarks/` 自动化压测 |
| **零守护惰性同步** | MCP 启动/查询与 Antigravity `PreInvocation` hook 变更/投递箱检测延迟 | **< 5 ms**（零独立后台守护进程，H11-A） | `tests/integration/` 延迟基线 |
| **检索响应性能** | 10,000 篇文档双 FTS5 + `<3` 字 CJK + 双语同义词检索延迟（P95） | **≤ 100 ms**（留足 Windows I/O 与 CJK 回退余量） | `benchmarks/` 自动化压测 |
| **冷启动无损重建** | 10,000 篇文档全量从纯文本无损重建 `.pcos/palace.db` 耗时 | **< 15 s** | `benchmarks/` 自动化压测 |
| **零上下文税** | AI 冷启动 `L0` + 首轮 `L1` 召回总消耗 Token 上限 | **≤ 2,500 tokens**（与库总文档数无关，O(1)） | `tests/integration/` Token 预算仪 |
| **冷启动 Git 上下文** | `scripts/git-context.mjs --brief`（300+ 提交 / 10+ Tag）耗时与体积 | **≤ 1,000 ms** 且严格受控于 **≤ 8,000 字符**预算内 | `scripts/git-context.mjs` 基准 |
| **存量零破坏兼容** | 挂载 `${EMPLOYER_KB_ROOT}`（267 篇 `employer-kb`）后源文件变更数 & 核心查询召回对齐度 | 源文件改写数 **= 0**；与原 `legacy-kb-mcp` Top-5 召回重合率 **≥ 95%** | `tests/integration/` `legacy-kb` 夹具回归 |
| **物理隔离与可逆性** | Ring 2 雇主 Pack 卸载后 Ring 0 残余引用数；偏好撤销延迟 | 残余引用 **= 0**；`pcos undo-pref` 耗时 **≤ 1 s** | `tests/e2e/` 隔离与回滚测试 |
| **代码治理底线** | `packages/*/src/**` 与 `scripts/**` 超 600 物理行文件数；DAG 环数；跨根软链数 | 全部 **= 0** | CI 静态门禁 + Windows E2E |

---

## 9. 已冻结决策锚点汇总（Q1 ~ Q10 与 H1 ~ H12）

> **冻结状态**：以下 **Q1 ~ Q10** 顶层取舍与 **H1 ~ H12** 架构细化项已全部经用户拍板冻结（`2026-12-02`），作为 Phase 1–3 设计与编码的不可违背硬契约。

### 9.1 顶层产品与架构决策锚点（Q1 ~ Q10 — 全部已拍板）

#### Q1：项目级文档（PRD / Delta Spec / ADR / `PROJECT_STATE.md`）的唯一物理归属法则

- **核心矛盾**：若将同一项目的 PRD 放 `30-Product/`、ADR 放 `40-Architecture/`、活态状态放 `70-Projects/`，单个项目会被物理切碎，Brownfield 迭代与结项归档极易失同步。
- **方案 A（已采纳）**：孵化期与跨项目资产存放于 `30-Product/`、`40-Architecture/`；项目正式立项后，单项目专属 PRD / Delta Spec / ADR / `PROJECT_STATE.md` 物理聚合在 `70-Projects/<slug>/`（若绑定独立代码仓，可存于代码仓 `docs/` 并在 `70-Projects/<slug>/` 保留同步指针与活态 `PROJECT_STATE.md`）；`30-Product/` 与 `40-Architecture/` 通过元数据 MOC 渲染跨项目一级总览视图。
- **已否决备选**：方案 B（按认知阶段切碎单项目）；方案 C（禁止代码仓自带设计文档）。
- **影响范围**：`palace-template/` 目录规范、场景 B 工作流、Obsidian Dataview 视图设计。
- `[x] 用户拍板：方案 A（已冻结）`

#### Q2：个人终身主宫殿数据仓的落地策略（新建独立仓 vs. 原地改造 `${EMPLOYER_KB_ROOT}`）

- **核心矛盾**：`${EMPLOYER_KB_ROOT}` 现存 267 篇电力电子工程知识库（含雇主产品线强绑定内容），若直接原地改造为个人终身主仓，未来换工作极难物理剥离雇主资产。
- **方案 A（已采纳）**：新建独立个人私有 Git 仓作为 **Ring 0 个人终身主宫殿**（由 `palace-template/` 初始化，零雇主密级）；将现有 `${EMPLOYER_KB_ROOT}` 原样作为 **Ring 2 Pack** 通过 Read-Time Schema Adapter 零改写挂载。
- **已否决备选**：方案 B（原地重构 `${EMPLOYER_KB_ROOT}`，Git 历史难剥离雇主密级）。
- **影响范围**：`palace.yaml`、`00-USER-PROFILE` 迁移目标、Multi-Mount 首批验收场景。
- `[x] 用户拍板：方案 A（已冻结）`

> **ADR-0001 修订补充（2026-12-15）**：在保留多仓外挂模式 A 为基线的前提下，[`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md) 新增支持 **单仓多环互斥兄弟根模式（Mode B）**：允许个人工作区以 `00-Personal/`（`Ring 0`）与 `20-Packs/<pack-id>/`（`Ring 2` 业务胶囊，通过 `palace.yaml` 仓内 `rel_path` 挂载）共处同一宫殿仓，换工作时通过 `pcos unmount --purge --delete-files` 整目录原子清除并严守 `Ring 0 → Ring 2` 静态链接禁用不变量。

#### Q3：新旧 MCP 切换策略（`pcos_*` vs. 现存 `evo_*` 与 `legacy-kb-mcp`）

- **核心矛盾**：本机当前全局 `mcp_config.json` 已注册 `evo-kernel` 与 `legacy-kb-mcp`，一步硬切有工作流中断风险，长期并行又会增加 Agent 工具选择混淆。
- **方案 A（已采纳）**：Phase 2 验收期短期双跑对照验证（召回率与门禁零回退），验收达标后**一次性切换**为主力 `pcos_*`（5 工具）并停用旧 `evo-kernel` / `legacy-kb-mcp` 服务；切换核查清单覆盖 `mcp_config.json`、`hooks.json` + 模块化 `pcos-antigravity-hook`、`GEMINI.md`、`chat-copilot` 白名单，以及 `kb_asset_locate`（入核）与 `kb_lookup_customer`（入 Phase 3 Kit）。
- **已否决备选**：方案 B（在微内核永久保留 `evo_*` 兼容别名）。
- **影响范围**：`packages/mcp-server`、`packages/host-sync`、`docs/05-EVOKERNEL-MIGRATION-PLAN.md`、全局配置。
- `[x] 用户拍板：方案 A（已冻结）`

#### Q4：对话自然捕获偏好的生效与确认粒度

- **核心矛盾**：太繁琐的二次确认弹窗会打断对话心流，完全静默写入又容易在误解用户意思时悄悄污染 `10-Self/`。
- **方案 A（已采纳）**：**弱干预 + 显式回执 + 1 秒撤销**——当对话中出现明确偏好指令（如“以后统一用 X 风格”）时，AI 直接写入 `10-Self/` 并同步宿主，同时在回复末尾附 1 行回执 + `pcos undo-pref` / 对话 1 秒回滚；对于模糊推测则先询问再写。
- **已否决备选**：方案 B（全部偏好强制二次确认阻塞心流）。
- **影响范围**：`packages/telemetry`、`packages/host-sync`、`docs/03-UX-INTERACTION.md`。
- `[x] 用户拍板：方案 A（已冻结）`

#### Q5：`05-Inbox/` 知识与规则晋升的自动化权限边界

- **核心矛盾**：AI 沉淀频率高时，全人工逐条审核会积压 `05-Inbox/`；全自动写入正式区又会引入伪抽象或低质噪音。
- **方案 A（已采纳）**：**分级半自动**——Gatekeeper 自动拦截不合格提案并完成分类草稿；AI 自主提炼的规则/技能/常青知识晋升至高权重 `80-Domains/` 与 `90-Capabilities/` 必须经人类批量审批；已通过 AST 验鲜与安全门禁的单点代码故障记忆，默认直接写入个人宫殿 `70-Projects/<slug>/memories/`（零污染雇主仓）。（人类主动投喂外部资料另按 H2-A 4 行编目单 1 行确认或 `--auto` 上架。）
- **已否决备选**：方案 B（连同代码记忆一律落 Inbox 阻塞）；方案 C（AI 规则全自动免审晋升）。
- **影响范围**：`packages/curator`、`packages/gatekeeper`、场景 D 与场景 E。
- `[x] 用户拍板：方案 A（已冻结）`

> **ADR-0001 / ADR-0002 修订补充（2026-12-21）**：[`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md) 与 [`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) 将 Gate 1.5（Stage A）绑定至文档的 **`effective_ring`**：仅 `ring-1`（如 `90-Capabilities/{rules,skills}` 与通用 `rule|skill|principle`）强制执行全量 Stage A 脱敏（拦截具体型号、业务阈值与雇主符号名）；`tools` 清单仅作 `model-only` 静态声明校验；`ring-2`（`80-Domains/` 及 `20-Packs/<id>/{domains,capabilities}`）、`ring-3`（`70-Projects/` 及 `<pack>/projects/`）与 `inbox` 一律豁免 Stage A，允许保留完整业务参数与工程事实。

#### Q6：反巨石化源码单文件行数红线阈值

- **核心矛盾**：阈值过宽无法遏制文件再次膨胀至千行巨石；阈值过严会导致核心状态机过度碎片化与拆拆合合。
- **方案 C + H9-A（已采纳）**：以物理总行数（`wc -l` / `ReadAllLines`）计量，**CI 硬上限 600 物理行**，**软目标 ≤ 400 行**，**单函数 ≤ 50 行**；强制作用域覆盖 `packages/*/src/**` 与 `scripts/**`；`tests/**` 豁免硬上限但按场景拆分文件；数据表/词典文件确需豁免必须附 ADR 与注释。
- **已否决备选**：方案 A/B（更紧的单文件硬上限易触发过度碎片化拆分）。
- **影响范围**：`docs/04-ENGINEERING-STANDARDS.md`、`scripts/check-file-limits.mjs`、全仓源码拆分粒度。
- `[x] 用户拍板：方案 C + H9-A（600 物理行 CI 硬上限 / ≤400 软目标 / ≤50 单函数，已冻结）`

#### Q7：大体积冷资产（Datasheet PDF / 原理图 / 固件包 / 截图视频）的跨设备存储策略

- **核心矛盾**：Git 仓库不适合存储大体积二进制资产，而纯单机路径与个人云端大文件又面临跨设备访问与雇主密级隔离的双重挑战。
- **方案 A 升级为 H3-A（已采纳）**：**本地 `palace.db` 唯一主索引 + 多后端 `AssetProvider` URI**——Git 宫殿内仅存 Markdown 摘要卡与 `asset_refs` URI，`pre-push` 硬拦 `> 2MB` 文件；**雇主/保密资产硬锁定** `local://${ASSETS_ROOT}/...` 与 `feishu://...`；**个人非密级大体积资产**额外支持 `gdrive://...`（经 Google Drive Desktop 本地挂载或 `gwscli` 带外传输，严禁大二进制穿 MCP）；**Phase 3** 可选通过 `gwscli`/`drivemcp` `fullText` 接口对个人 `gdrive://` 做按需二级联邦搜索。
- **已否决备选**：方案 B（Git LFS 绑定托管商配额且跨平台迁移脆弱）。
- **影响范围**：`palace.yaml`、`packages/palace-fs`、`packages/gatekeeper`、`pre-push` 守卫。
- `[x] 用户拍板：方案 A 升级 H3-A（本地主索引 + 多后端 AssetProvider URI + Phase 3 个人 Drive 联邦，已冻结）`

#### Q8：Phase 2 首批支持的 AI 宿主范围与扩展策略

- **核心矛盾**：Phase 2 同步为多个 AI 宿主编写 E2E 回归测试维护成本过高，而缺乏抽象又会导致未来切换宿主被锁定。
- **方案 B + H10-A（已采纳）**：Phase 2 在 `@pcos/host-sync` 内抽象 `HostAdapter` 契约，**仅深度实现 Antigravity Adapter**、模块化 **`pcos-antigravity-hook`**（≤600L/file）与 **Ring 3 实体镜像 + `--check`**；**Phase 3** 基于同一 `HostAdapter` 扩展 Claude Code / Codex / Cursor / Windsurf（含 Windsurf 6,000 字符守卫）。
- **已否决备选**：方案 A（Phase 2 首批 5 宿主 E2E）；方案 C（Phase 2 全量 8 宿主 Day 1 E2E）。
- **影响范围**：`packages/host-sync`、`tests/e2e/`、Phase 2–3 交付节奏。
- `[x] 用户拍板：方案 B + H10-A（Phase 2 Antigravity 深度支持 + 抽象 HostAdapter，Phase 3 多宿主扩展，已冻结）`

> **ADR-0003 立项补充（2026-12-30 · Target `v1.6.0` / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)，已立项待实施）**：在多宿主 `HostAdapter` 基础上，规划新增平台感知的 `pcos mcp-config` 一键配置/CLI/IDE 原生深链生成器，以及仅持久化于本机 `.pcos/local.yaml` 的可选生态档位字段 `install_profile?: "core" | "obsidian" | "full"`（缺省 `"core"`，保持 `palace.yaml` 跨机纯净），配合 `pcos doctor --issue-report` 输出零隐私泄漏的标准诊断回执。

#### Q9：外部 Ring 2 挂载读写权限与全生命周期动态演化机制

- **核心矛盾**：Ring 2 只读最安全但偶有受控回写雇主库需求；同时个人记忆宫殿若只增不改或永久锁死旧约束，长期必然走向僵化与冲突。
- **方案 A 升级为 H4-A（已采纳）**：
  1. **Ring 2 `mode: ro` 默认 + `mode: gated-rw` 受控回写**：默认严格只读；需回写时显式开启 `mode: gated-rw`，强制绑定路径白名单、写入 Schema 校验器、Gatekeeper 与回滚快照（废弃无约束裸 `rw`）。
  2. **5 态动态演化映射入现有 5 Meta-MCP**：`create` / `update` / `supersede` / `move` / `retire` 全部收口至 `pcos_propose` 与 `pcos_curate`，强制 `expected_sha256` 乐观锁 + 写前原子快照 + 30 天 `.pcos/trash/`。
  3. **三级 `editable` 与防僵化**：显式冻结 `human-owned` / `agent-managed` / `generated` 语义；引入 180 天衰变审计与偏好冲突三选一提示；**Ring 0 所有者始终保留编辑、降级或退役任意 `hard-invariant` 的最高权限**。
- **已否决备选**：方案 B（Ring 2 默认裸可写 `rw`）。
- **影响范围**：`palace.yaml`、`packages/palace-fs`、`packages/gatekeeper`、`packages/curator`、`packages/mcp-server`。
- `[x] 用户拍板：方案 A 升级 H4-A（5 态演化 + 三级 editable + 防僵化 + Ring 2 gated-rw，已冻结）`

#### Q10：Phase 3+ 独立可视化界面（Web UI）的边界定位

- **核心矛盾**：Obsidian 已覆盖 90% 人类编辑检索需求，而遥测热力图与锚点批量排查在纯文本下观测受限。
- **方案 A（已采纳）**：**Phase 1–2 零自建 Web UI**（全面拥抱 Obsidian）；进入 **Phase 3+** 后，仅在确有运行态观测刚需时，作为完全独立的只读外部前端或 Obsidian 插件通过只读 MCP/CLI JSON 挂载，**永久禁止任何前端代码或 HTML 模板回流 `packages/*` 微内核**。
- **已否决备选**：方案 B（永久禁止外置看板）；方案 C（Phase 2 同步自建看板）。
- **影响范围**：`docs/03-UX-INTERACTION.md`、Monorepo 演进路线。
- `[x] 用户拍板：方案 A（已冻结）`

> **ADR-0003 立项补充（2026-12-30 · Target `v1.6.0` / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)，已立项待实施）**：细化 `Q10-A` 物理边界——保持 `packages/*` 微内核与 `palacekernel` npm 单包永久零 Web UI、零 HTML 模板、零前端构建依赖（`0 bytes` 入包增量）不变；显式允许在 `docs/site/` 下维护零构建、零 `.woff2` 二进制字体、零外部运行时 CDN 的纯静态 GitHub Pages 开源宣传门户，由路径隔离的 `.github/workflows/pages.yml` 独立部署。

---

### 9.2 架构细化拍板汇总表（H1 ~ H12 — 全部按推荐方案 A 冻结）

| 编号 | 决策主题 | 冻结结论（全部方案 A） | 落地归属与阶段 |
| :--- | :--- | :--- | :--- |
| **H1** | 双脑图书管理员（Dual-Brain Librarian） | 确定性内核原语落 `@pcos/curator` + `@pcos/gatekeeper`，语义分类在 Antigravity 会话内完成（**零独立后台 LLM API Key**）；支持三入口：对话投喂 / `05-Inbox/incoming/` + `<5ms` `PreInvocation` hook 提示 / `pcos ingest`。 | Phase 2 S11–S13 |
| **H2** | 按来源分级的上架权限 | 人类主动投喂文档展示 **4 行编目单**（或批量表）待 1 行确认后直达正式宫区，或显式 `--auto`（享 30 天回滚）；AI 自主提炼的规则/常青知识严格按 Q5-A 经 `05-Inbox/` 人类批量审批。 | Phase 2 S12–S13 |
| **H3** | 多后端冷资产与个人云盘联邦（升级 Q7） | 本地 `palace.db` 为唯一主索引；多后端 `AssetProvider` URI：雇主资产硬锁 `local://${ASSETS_ROOT}` / `feishu://`；个人非密级支持 `gdrive://`（Drive Desktop 或 `gwscli` 带外传输）+ Phase 3 `gwscli`/`drivemcp` `fullText` 二级联邦搜索；严禁大二进制穿 MCP。 | Phase 2 S5 / Phase 3 S17 |
| **H4** | 全生命周期 5 态动态演化与防僵化（升级 Q9） | `create`/`update`/`supersede`/`move`/`retire` 映射于现有 5 Meta-MCP；`expected_sha256` 乐观锁 + 写前快照 + 30 天 `.pcos/trash/` + 180 天衰变审计 + 偏好冲突三选一；三级 `editable`（`human-owned`/`agent-managed`/`generated`）；Ring 0 所有者可编辑/退役 `hard-invariant`；Ring 2 新增 `mode: gated-rw`。 | Phase 2 S5, S9, S12–S13 |
| **H5** | PDF / Office 文档提取依赖边界 | 微内核 `packages/*` 严守零三方运行时依赖；PDF/Office 提取外置至 Ring 1 Extractor 微工具（`pcos_run`）或直接复用 Antigravity 原生多模态 `read_file`。 | Phase 2 S10 / Phase 3 S15 |
| **H6** | 零依赖 Frontmatter 与配置解析 | `@pcos/palace-fs` 实现严格受限 YAML 子集解析器（标量、数组、2 层嵌套 Map、多行块 `|`/`>`），永久保持零三方运行时依赖。 | Phase 2 S5 |
| **H7** | Antigravity Hook 重构与全量切换清单 | Phase 2 `@pcos/host-sync` 实现模块化 **`pcos-antigravity-hook`**（≤600 物理行/文件）替代现网 2,105 行 `evo_antigravity_hook.mjs`；切换时同步更新 `mcp_config.json`、`hooks.json`、`GEMINI.md` 与 `chat-copilot` 白名单。 | Phase 2 S11, S14 |
| **H8** | 原 `legacy-kb-mcp` 工具能力收口 | `kb_asset_locate` 吸收进核心 `AssetProvider` + `pcos_search`/`pcos_inspect`；`kb_lookup_customer` 归属 Phase 3 `kits/embedded-power-firmware` 作为 `pcos_run` 微工具。 | Phase 2 S5, S13 / Phase 3 S16 |
| **H9** | 反巨石行数口径固化（细化 Q6-C） | 以物理总行数（`wc -l` / `ReadAllLines`）统计：软目标 ≤400 行、CI 硬上限 **600 物理行**、单函数 ≤50 行；作用域 `packages/*/src/**` 与 `scripts/**`；`tests/**` 豁免但按场景拆分。 | Phase 2 S4 |
| **H10** | 宿主适配分期与 `git init` 时机（细化 Q8-B） | Phase 2 抽象 `HostAdapter` 并深度实现 Antigravity + Ring 3 实体镜像；`Personal Cognitive OS` 仓库 **`git init` 推迟至 Phase 2 S4** 随 `.githooks/` 同期落地。 | Phase 2 S4, S11 / Phase 3 S17 |
| **H11** | 零独立后台常驻守护进程 | 严禁常驻后台守护进程；在 MCP 启动/查询及 Antigravity `PreInvocation` hook 中执行 `<5ms` 惰性 `mtime/sha256` 增量检测（会话内可选轻量 `fs.watch`）。 | Phase 2 S6, S11 |
| **H12** | DAG 向下依赖补边与 EvoKernel 残余模块定性 | 在 [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) 补充严格无环向下边 `curator -> host-sync`、`mcp-server -> host-sync` 与 `mcp-server -> anchor-ast`；明确将 EvoKernel `mcp/proxy.ts`、`cli/virtualize.ts`、`cli/visualizer.ts` 永久废弃剥离，将 `cli/{bootstrap,audit,score}.ts` 重写为薄 CLI 子命令。 | Phase 1 S1–S2 / Phase 2 S12–S13 |

> **ADR-0001 修订补充（2026-12-15 · 覆盖 H3 / H4）**：
> - **H3 补充（1:1 对称冷资产子库）**：单仓多环形态下，`${ASSETS_ROOT}` 采用与宫殿兄弟目录 1:1 对称的 `${ASSETS_ROOT}/00-Personal/` 与 `${ASSETS_ROOT}/20-Packs/<pack-id>/` 隔离结构，并在 `palace.yaml` 槽位支持可选 `asset_root_id`，确保业务胶囊卸载时对应冷资产子库可同步物理定位与清理。
> - **H4 补充（单仓业务胶囊演化与两阶段定界）**：`palace.yaml` 成为单仓多环唯一挂载 SSOT（支持 `rel_path`，不引入运行态 `pack.yaml`）；业务项目落于 `20-Packs/<pack-id>/projects/<slug>/` 并受 `One-Way Link Invariant`（禁止 `Ring 0 → Ring 2` 静态链接）与 Gate 1.5 两阶段作用域约束；`pcos unmount --purge --delete-files` 提供单目录原子卸载能力。

> **ADR-0003 立项补充（2026-12-30 · 覆盖 H7 / H11 · Target `v1.6.0` / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)，已立项待实施）**：
> - **H7 / H11 补充（四事件无守护钩子与只读报错主动召回）**：严守零常驻后台守护进程与 11 包 29 边 DAG（零新增 `host-sync -> index-engine` 边），规划将 `@pcos/host-sync` 钩子事件由 `PreInvocation | Stop` 扩展至 `PreInvocation | Stop | PreToolUse | PostToolUseFailure`：`PostToolUseFailure` 通过内置 `node:sqlite`（`{ readOnly: true, timeout: 35 }`，P95 `<= 50 ms`）只读检索本地 `.pcos/palace.db` 活跃避坑卡（强制 `\0` 截断、活跃挂载与 `ring-3` `repo_id` 隔离及 `<untrusted_reference>` 包裹）；`PreToolUse` 提供可选危险命令前置防呆。
