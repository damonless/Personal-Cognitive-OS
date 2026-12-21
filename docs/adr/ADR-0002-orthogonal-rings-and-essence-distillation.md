---
id: pcos-adr-0002-orthogonal-rings-and-essence-distillation
type: adr
title: ADR-0002：确立正交四环认知模型与双层精华提炼架构
status: active
updated: 2026-12-21
summary: 解耦挂载所有权胶囊与文档认知特权环，确立原始资产零 FTS 隔离、先提炼后退索、工作区 repo_id 隔离折叠与机械保真批量融合事务契约。
tags:
  - adr
  - architecture
  - orthogonal-rings
  - essence-library
  - distillation
  - fidelity-gate
caused_by:
  - "pcos-doc-01-prd#3.2"
  - "pcos-doc-01-prd#5.4"
  - "pcos-doc-01-prd#5.5"
  - "pcos-doc-10-system-concept-and-blueprint#1.1"
  - "pcos-doc-10-system-concept-and-blueprint#4"
supersedes: []
---

# ADR-0002：确立正交四环认知模型与双层精华提炼架构

- **状态**：`active`
- **日期**：2026-12-21
- **Commit 关联 Key**：`[orthogonal-effective-rings]`, `[raw-assets-zero-fts]`, `[distill-before-evict]`, `[fact-ledger-fidelity-gate]`
- **影响范围（Canonical Scopes）**：`contracts`, `palace`, `index`, `gatekeeper`, `curator`, `exec`, `host-sync`, `mcp`, `kits`, `tooling`, `docs`
- **反向回流影响（`caused_by`）**：回流修订 [`../01-PRD.md`](../01-PRD.md)（§3.2、§5.4、§5.5）与 [`../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md)（§1.1、§4）。

---

## 1. 背景与待解问题

`ADR-0001` 实现了单仓互不相交兄弟根与单目录原子卸载，但在真实长期使用中暴露出四项结构性错位：

1. **挂载级 `ring` 压扁了文档认知语义**：`00-Personal/` 全量挂载被统一标为 `ring-0`，导致个人画像/对话偏好（`10-Self/`）与项目实例记忆（`70-Projects/`）、通用工程规约（`90-Capabilities/`）、领域笔记（`80-Domains/`）混同；同时业务胶囊的专属能力目录若盲目划入 `ring-1`，会触发 `Gate 1.5 Stage A` 通用脱敏门禁误拦业务参数。
2. **原始快照与过程流水淹没精华图书馆**：大体积云同步快照、全量导出长表与单文件目录定位壳同处 `palace.db` 主 FTS5 索引，配合无阈值 `OR` 回退凑数，使常规检索被长表噪音霸榜、概念原子卡沉底。
3. **跨仓实例记忆串台与同级图谱断层**：`PROJECT_STATE` / `DEFECTS` 等运行态账本混入常规 `L1` 知识召回；跨项目排障记忆在全局或他仓查询中缺乏作用域隔离；`pcos_inspect` 与 `pcos_search` 未暴露归一化同级双链邻居与领域微工具推荐槽位。
4. **编目提取有损且缺多对多同级融合**：轻量提取器存在固定行列/页数硬截断且未展开合并格与转义换行；缺乏确定性阈值保真门与单事务多卡融合写入，无法实现“投喂原始文件 → 提炼原子精华 → 与既有同级卡双向互链或同步更新查询微工具”。

---

## 2. 拍板决策

### 2.1 双轴正交模型：`Mount（所有权胶囊） × effective_ring（认知特权环）`

保持 `ADR-0001` 物理目录拓扑、`<mount_id>:<doc_id>` 寻址与 7 步原子 `unmount --purge` **零破坏不变**，在文档索引与门禁层新增确定性派生的 `effective_ring`：

| 认知环 (`effective_ring`) | 唯一认知语义 | 个人胶囊（`visibility: personal`） | 套件 / 业务胶囊（`kits/` & `20-Packs/<pack>/`） | 宿主同步与门禁策略 |
| :---: | :--- | :--- | :--- | :--- |
| **`ring-0`** | 自我内核（人物画像、对话习惯、交互偏好、硬红线） | **仅 `10-Self/**`** | **严禁存在** | 唯一常驻注入宿主（`<=1,500 tokens` 摘要预算）；唯一可声明 `hard-invariant` |
| **`ring-1`** | 跨雇主/跨项目普适方法论、规约与通用工具 | `90-Capabilities/**`；`30-Product`/`40-Architecture` 中 `principle \| rule` | 内置 `kits/**`（虚拟投影入索）、私有 `10-Kits/**` | **强制过 `Gate 1.5 Stage A`**（禁混型号/业务阈值/耦合符号） |
| **`ring-2`** | 常青领域原理精华图书馆与业务专属能力/微工具 | `80-Domains/**`、常青 `60-Learning/**`、跨项目设计卡 | `<pack>/domains/**`、`<pack>/capabilities/**` | **豁免 `Stage A`**；常规概念检索最高基础权重（`1.10`），附 `peers` 与 `recommended_tools` |
| **`ring-3`** | 单项目/代码仓活态实例与实证排障记忆 | `70-Projects/<slug>/**` | `<pack>/projects/<slug>/**` + 仓内 `.agents/` 镜像 | 受活跃 `repo_id` 硬隔离；全局概念检索时折叠进对应 `ring-2` 原理卡的 `peers.cases` |

*(非环隔离/冷态层：`${ASSETS_ROOT}`、`05-Inbox/`/`inbox/`、`95-Templates/`/`templates/`、`99-Archive/`/`archive/`。`palace.yaml` 可通过扁平字符串数组 `ring_routes: ["prefix=ring-N"]` 显式覆写默认路由，完全符合 `PCOS-YAML-1.0`。)*

### 2.2 双层物理硬隔离与 `Distill-Before-Evict`

- **原始资产层（`${ASSETS_ROOT}`）**：PDF / Office / 图纸 / 波形原件与云文档原始同步快照、全量导出表一律存放于 `${ASSETS_ROOT}` 对应对称子库，**彻底不进入常规 `palace.db` FTS5 索引**。
- **精华图书馆层（`${PALACE_ROOT}`）**：仅存放按概念/原理切分的原子精华卡（建议 `<3 KB`）及确定性 `pcos_run` 查询微工具，通过单向 `asset_refs` 精确溯源冷原件。
- **存量迁出铁律（`Distill-Before-Evict`）**：任何既有原始快照或单文件目录壳在独有事实通过 `Fact-Ledger` 核验并合入 `ring-2` 精华卡或微工具前，严禁先行退索删除。

### 2.3 高信噪比检索、工作区 `repo_id` 隔离与图谱/工具巡航

- **词法与阈值门禁**：索引与查询期增加中文二元分词（Bigram）与 ASCII↔CJK 边界切分；常规 `L1` 默认仅搜 `status = 'active'` 并排除 `project-state`、`DEFECTS.md` 与 `README.md`/`Home.md`；废除无底线 `OR`+子串补齐凑数，改为 `>=50%` 词覆盖率与最低相关性门槛；`L0` 无查询词时按活跃挂载保底返回入口卡。
- **工作区 `repo_id` 隔离与折叠**：传入 `repo_id` 时硬屏蔽外仓 `ring-3` 记忆；未传 `repo_id` 的全局检索主返 `ring-1/ring-2` 原理卡，将关联 `ring-3` 实证案例折叠进 `peers.cases`。
- **内置套件入索与推荐微工具槽位**：启用态 `kits/*` 文档虚拟投影至 `palace.db`（`ring-1`）；`SearchOutput` 增加独立 `recommended_tools` 槽位，`InspectOutput` 增加归一化 `<80 tokens` 的 `peers: { outbound, inbound, cases, tools }`。

### 2.4 无损暂存 IR、`Fact-Ledger` 机械保真门与原子批量融合

- **左脑无损预处理（`pcos-catalog stage`）**：按 `--mount` 自动解析对称子库前缀锁入 `${ASSETS_ROOT}`，取消固定行列/页数硬截断，展开合并单元格、转义格内换行，输出 `.pcos/staging/<asset_id>.ir.md` 与确定性《硬事实账本》`.ledger.json`，并召回 Top-8 相关同级卡与微工具（禁止加工台直写正式 `active` 宫区）。
- **机械保真门与防孤岛门禁（`fidelity-gate`）**：携带 `fact_ledger` 提交时机械校验关键数值/单位/比较符（拦截 `<=` 与 `<` 反转或关键阈值遗漏）；新建或晋升的 `ring-2` `domain` 活跃卡在域内已有 `>=3` 张同类卡时必须具备 `>=2` 条已解析的非中心页同级横向双链。
- **单事务多卡融合（`pcos_propose.operations[]`）**：一次展示紧凑多卡融合编目表，确认一次即在单一快照组内原子完成新建、邻卡双链/增量更新与 `superseded` 折叠，任一步失败全量回滚。

---

## 3. 备选方案与否决理由（Rejected Alternatives）

| 备选方案 | 核心优势 | 否决理由（硬伤/成本） |
| :--- | :--- | :--- |
| **物理重命名 `00-Personal/` 并拆成 4 个逻辑挂载** | 文件夹名与环号一一对应 | 打碎 `<mount_id>:<doc_id>`、既有双链与单目录原子卸载，且内置 `kits/` 仍无法归入单仓根目录 |
| **将 `<pack>/capabilities/` 划入 `ring-1`** | 表面上“所有能力都在 Ring 1” | 直接违反 `Gate 1.5 Stage A` 对 `ring-1` 的通用脱敏红线，迫使为雇主路径开豁免后门并破坏单向跨环约束 |
| **保留原始长表在 FTS5 中仅降权（如 `0.3x`）** | 无需迁移历史同步表 | 数百 KB 长表含海量高频词，BM25 乘 `0.3x` 仍挤占长尾查询首屏，且持续污染人类图谱视角 |
| **在 Python 加工台内直连外部 LLM API 摘要** | 看似一键全自动 | 违背零后台 API Key 约束，且脱离宫殿同级上下文盲摘要仍制造孤立碎片卡并易篡改物理阈值 |

---

## 4. 系统不变量与影响边界（Invariants）

- `[orthogonal-effective-rings]`：挂载 `mount_id` 唯一表达所有权与卸载边界；文档 `effective_ring` 按目录/类型确定性派生且允许 `palace.yaml` `ring_routes` 覆写，业务胶囊文档严禁派生为 `ring-0` 或 `ring-1`。
- `[raw-assets-zero-fts]`：二进制原件、云文档原始同步快照与全量导出表一律位于 `${ASSETS_ROOT}` 冷库，不进入 `palace.db` 常规 FTS5 索引。
- `[distill-before-evict]`：存量原始表或目录定位壳迁出索引前，必须先完成独有事实提炼与 `Fact-Ledger` 核验落盘。
- `[fact-ledger-fidelity-gate]`：携带 `fact_ledger` 的融合提交禁止遗漏关键事实或反转比较符；新 `ring-2` `domain` 活跃卡在成熟域内必须包含 `>=2` 条非中心页同级横向双链。
- `[peer-horizontal-weave]`：`pcos_inspect` 的 `peers` 输出归一化 `<mount_id>:<doc_id>`，常规知识图谱健康度必须剔除 `README/MOC/atlas/index` 中心页独立统计横向孤点率。
- `[public-repo-desensitization]`：本 ADR 与全量母仓代码/夹具严禁出现任何真实雇主、机型、客户或本机私有路径。

---

## 5. 验证方式

1. **Schema 与契约回归**：`packages/contracts` 校验 `ring_routes`（符合 `PCOS-YAML-1.0`）、5 工具数量锁定、`SearchInput.repo_id`、`SearchOutput.recommended_tools`、`InspectOutput.peers` 与 `ProposeInput.operations[]`。
2. **正交四环与隔离单测**：覆盖个人四环派生、业务胶囊永不落 `ring-0/1`、`Gate 1.5 Stage A` 放行与拦截、活跃 `repo_id` 硬屏蔽外仓 `ring-3` 记忆与全局 `peers.cases` 折叠。
3. **检索精度与图谱基准**：覆盖 CJK 二元分词与 ASCII↔CJK 边界切分、词覆盖率门槛、`L0` 各环入口保底、`kits/*` 虚拟投影入索（`ring-1` 可检）、中文词干归一化双链与 `<5ms` 惰性同步 SLA。
4. **无损 IR 与保真门单测**：`integrations/cataloging-workbench` 覆盖 600+ 行合并格与格内多行换行表格、对称子库 URI、比较符篡改拦截（`<=` vs `<`）及批量原子 `operations[]` 失败全回滚。
