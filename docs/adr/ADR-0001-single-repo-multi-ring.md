---
id: pcos-adr-0001-single-repo-multi-ring
type: adr
title: ADR-0001：确立单仓多环宫殿与自包含业务胶囊双模式架构
status: active
updated: 2026-12-15
summary: 将继承/权限环（Ring 0–3）与物理所有权/可删性（业务胶囊）解耦，确立单仓互不相交兄弟根与多仓外挂 Ring 2 双模式架构、单一 palace.yaml 真源、两阶段 Gate 1.5、MCP 同步热重载与 7 步零残留卸载契约。
tags:
  - adr
  - architecture
  - multi-mount
  - single-repo
  - ring-isolation
caused_by:
  - "pcos-doc-01-prd#q2"
  - "pcos-doc-01-prd#q5"
  - "pcos-doc-01-prd#h3"
  - "pcos-doc-01-prd#h4"
supersedes: []
---

# ADR-0001：确立单仓多环宫殿与自包含业务胶囊双模式架构

- **状态**：`active`
- **日期**：2026-12-15
- **Commit 关联 Key**：`[single-repo-disjoint-rings]`
- **影响范围（Canonical Scopes）**：`contracts`, `palace`, `index`, `gate`, `curation`, `exec`, `mcp`, `host`, `cli`
- **反向回流影响（`caused_by`）**：回流修订 [`../01-PRD.md`](../01-PRD.md) 中的 `Q2`（多环挂载与所有权模型）、`Q5`（Ring 1 套件与私有套件边界）、`H3`（Gate 1.5 跨环抽象与冲突裁决）及 `H4`（资产与工作区同步）。

---

## 1. 背景与待解问题

随着 `Personal Cognitive OS` 进入真实多雇主/多项目长期演进阶段，既有将 `Ring 0–3` 等同于“物理独立仓库”的隐含假设暴露出两项结构性矛盾：

1. **权限继承环与物理所有权未解耦**：`Ring 0–3` 本质是策略优先级、可见性与抽象准入的**逻辑权限环**；而业务知识包（Employer / Domain Pack）则是具备明确生命周期与可删除性的**物理所有权胶囊**。二者强绑定会导致“单私有仓统一托管全部个人与业务笔记”和“多仓外挂只读雇主库”无法并存。
2. **单一私有 Git 仓与单目录原子剥离诉求**：用户需要将个人记忆与业务沉淀统一存放在单个私有宫殿仓库 `${PALACE_ROOT}`（及配套原件库 `${ASSETS_ROOT}`）中以便长期备份与 Obsidian 同窗检索，同时要求在更换雇主或项目退役时，能够通过**单目录级别**的原子卸载操作彻底剥离对应业务胶囊，不污染 `Ring 0` 个人核心，也不在索引库、链接图、偏好缓存与原件库中留下幽灵残留。

---

## 2. 拍板决策

确立 **“单仓多环互不相交兄弟根 + 多仓外挂 Ring 2” 双模式引擎架构**，核心契约如下：

### 2.1 双模式挂载拓扑（Dual-Mode Topology）

引擎同时原生支持以下两种模式，并允许在同一运行时实例中混合挂载：

| 模式 | 物理目录布局 | 适用场景 | 约束条件 |
| :--- | :--- | :--- | :--- |
| **单仓兄弟根模式（Single-Repo Disjoint Sibling Roots）** | `${PALACE_ROOT}/00-Personal/`（Ring 0）<br>`${PALACE_ROOT}/20-Packs/<pack-id>/`（Ring 2）<br>可选 `${PALACE_ROOT}/10-Kits/<kit-id>/`（用户自撰私有 Ring 1 套件） | 单一私有 Git 仓统一管理个人与业务知识，按需整包原子剥离 | 兄弟根物理路径严格互不相交（Disjoint）；`10-Kits/` 仅限用户自撰私有 Ring 1 套件 |
| **多仓外挂模式（Multi-Repo External Ring 2）** | `${PALACE_ROOT}`（Ring 0）<br>`${EMPLOYER_KB_ROOT}`（外部独立 Ring 2 仓） | 雇主知识库需独立 Git 仓库、只读挂载或跨团队共享 | 外部挂载点同样受单一 `palace.yaml` 注册管理，支持只读/可写权限声明 |

### 2.2 单一配置真源 `palace.yaml`

- 全局及各挂载点的拓扑、权限、路由与生命周期配置**唯一归口于 `palace.yaml`**。
- **严禁引入运行时 `pack.yaml`**：禁止在 `20-Packs/<pack-id>/` 内部新增第二份运行时配置清单，杜绝双真源覆盖冲突与加载顺序漂移。

### 2.3 1:1 对称原件库与 `asset_root_id`

- `${ASSETS_ROOT}` 采用与 `${PALACE_ROOT}` 1:1 对称的物理分区：`00-Personal/` 与 `20-Packs/<pack-id>/`。
- 挂载声明支持可选 `asset_root_id` 字段，将业务胶囊的附件、大文件与外部原件绑定至对应的 `${ASSETS_ROOT}/20-Packs/<pack-id>/` 子库，确保卸载清理时原件与索引同步剥离。

### 2.4 Ring 1 内置 OS 套件零复制

- PCOS 内置 Ring 1 套件（如工程通用方法论、研究与文档工具）**永久保留在引擎仓库 `kits/` 目录中**，运行时直接加载，严禁复制或镜像进用户宫殿目录。
- 宫殿内的 `10-Kits/<kit-id>/` 仅在用户需要编写**个人私有 Ring 1 套件**时按需创建，不作为默认必需目录。

### 2.5 Ring 3 工作区绑定与覆盖层

- `Ring 3` 定位为代码仓工作区绑定与覆盖层（Workspace Binding / Overlay），通过 `repo_ids` 实现自动路由与上下文注入。
- 业务项目工作区文档（如 `FW-1..FW-5` 对应项目记录）归属并落盘于 `20-Packs/<pack-id>/projects/<slug>/`；个人项目文档落盘于 `00-Personal/70-Projects/<slug>/`，避免跨所有权混放。

### 2.6 两阶段 Gate 1.5（Two-Stage Gate 1.5）

将准入脱敏与规则冲突裁决拆分为严格顺序的两阶段门禁：

- **Stage A（Token-Abstraction 脱敏校验）**：
  - 强制校验 `Ring 0` 与 `Ring 1` 的 `rule | skill | principle` 条目、`90-Capabilities/(rules|skills)/` 防伪装路径及 `Ring 1` `tool`；
  - 对 `Ring 0` `tool` 仅校验具体产品型号字面量；
  - 显式豁免 `domain` 类型以及全部 `Ring 2` / `Ring 3` 内容。
- **Stage B（`compareRuleClauses` 冲突裁决）**：
  - 跨 `Ring 0–3` 全环生效，依据作用域与优先级完成高环覆盖、同环冲突告警与裁决。

### 2.7 `activeMountIds` 作用域策略解析与热重载

- `resolveEffectivePolicies` 与 `RING_WEIGHT` 计算必须显式受 `activeMountIds` 作用域约束，未激活的业务胶囊策略严禁串入当前会话上下文或宿主同步块。
- MCP 服务采用**同步 2-stat `build-before-swap` 热重载**机制：在检测到配置或活跃挂载拓扑变更时先构建新快照再原子切换，兼顾热更新确定性与 `<5ms` 检索 SLA。

### 2.8 7 步零残留卸载契约

执行 `pcos unmount <id> --purge [--delete-files]` 时，必须按确定性 7 步完成零残留剥离：
1. 校验目标挂载存在且非不可卸载核心；
2. 解除活跃上下文与 `repo_ids` 路由绑定；
3. 清理 `palace.db` 中归属该挂载的文档、chunk、FTS5 索引与向量；
4. 清理 `link-index` 中出/入边并校验单向跨环引用完整性；
5. 清除 `telemetry.db` 及宿主同步标记块中归属该挂载的偏好/策略快照（含 `pref-employer-tracker` 等业务衍生项）；
6. 清理该挂载关联的快照与回收站引用；
7. 从 `palace.yaml` 注销挂载，并在指定 `--delete-files` 时对 `20-Packs/<pack-id>/`（及关联 `${ASSETS_ROOT}/20-Packs/<pack-id>/`）执行受控删除/软删。

---

## 3. 备选方案与否决理由（Rejected Alternatives）

| 备选方案 | 核心优势 | 否决理由（硬伤/成本） |
| :--- | :--- | :--- |
| **Candidate C：字面 4 环根目录**（`00-Ring0/`..`30-Ring3/`） | 文件夹命名与环号一一对应，概念直观 | 将逻辑权限环与物理目录强耦合；导致内置 Ring 1 套件被迫复制到宫殿、Ring 3 与业务项目物理割裂、单目录业务剥离困难 |
| **Candidate A：仅嵌套私有宫殿**（不支持单仓兄弟根或外部挂载混用） | 结构单一，实现路径短 | 无法同时满足“单私有 Git 仓统一备份”与“外部只读雇主库并行挂载”两类真实场景 |
| **运行时 `pack.yaml`**（每个业务包自带独立清单） | 业务包看似自描述 | 分裂 `palace.yaml` 单一真源，导致跨包优先级裁决、卸载注销与 Schema 校验复杂度倍增 |
| **将业务/雇主文档扁平写入 `Ring 0`** | 无需多环路由与作用域过滤 | 彻底破坏所有权边界；触发 Gate 1.5 误拦合法业务规则，且离职/退役时无法单目录原子清除 |

---

## 4. 系统不变量与影响边界（Invariants）

- `[single-repo-disjoint-rings]`：单仓多环模式下，各挂载根路径（`00-Personal/`、`10-Kits/<kit-id>/`、`20-Packs/<pack-id>/`）必须物理互不相交，严禁父子嵌套挂载。
- `[one-way-cross-ring-links]`：仅允许低可信环/业务环向高稳定环单向引用（`Ring 2/3 -> Ring 0/1`），严禁 `Ring 0/1` 反向依赖 `Ring 2/3` 内部节点。
- `[single-ssot-palace-yaml]`：`palace.yaml` 为挂载拓扑、权限与路由的唯一运行时真源，禁止引入运行时 `pack.yaml`。
- `[two-stage-gate-1-5]`：Stage A（Token-Abstraction）仅守卫 Ring 0/1 通用抽象与防伪装路径，Stage B（`compareRuleClauses`）跨 Ring 0–3 生效。
- `[zero-ghost-pack-purge]`：`pcos unmount <id> --purge [--delete-files]` 完成后，索引库、链接图、偏好/宿主块与快照中归属 `<id>` 的记录数必须严格为 `0`。
- `[public-repo-desensitization]`：公开仓库源码、Schema、测试夹具与文档严禁出现任何真实雇主、项目代号、个人路径或客户名称。

---

## 5. 验证方式与 `caused_by` 反向回流映射

### 5.1 自动化验证标准

1. **双模式挂载与路径隔离测试**：验证单仓兄弟根与多仓外挂混合拓扑下，`cold-sync`、`search` 与 `sync-store` 严格按互不相交根路径隔离运行。
2. **两阶段 Gate 1.5 回归测试**：覆盖 Ring 0/1 拦截、防伪装路径检测、Ring 0 `tool` 型号拦截、`domain` 与 Ring 2/3 豁免，以及跨环 `compareRuleClauses` 裁决。
3. **`activeMountIds` 与热重载测试**：验证未激活挂载策略不串台，且 MCP 同步 2-stat `build-before-swap` 热重载在无重启条件下即时生效。
4. **零残留卸载验证**：在临时克隆宫殿中执行 `pcos unmount <pack> --purge --delete-files`，校验数据库、链接图、宿主同步与文件系统残留为 `0`。
5. **公开仓脱敏门禁**：`npm.cmd run check:guard` 保持 `0 leaks, 0 blocks`。

### 5.2 `caused_by` 反向回流映射

| PRD 锚点 | 原有假设 | 本 ADR 确立的回流修订 |
| :--- | :--- | :--- |
| `pcos-doc-01-prd#q2` | 倾向多仓物理隔离对应多环 | 明确权限环（`Ring 0–3`）与物理所有权解耦，确立单仓兄弟根与多仓外挂双模式 |
| `pcos-doc-01-prd#q5` | Ring 1 套件与用户宫殿边界待细化 | 锁定内置套件驻留 `kits/` 零复制，宫殿 `10-Kits/` 仅用于用户自撰私有 Ring 1 套件 |
| `pcos-doc-01-prd#h3` | Gate 1.5 抽象校验与冲突裁决耦合描述 | 正式拆分为 Stage A（Token-Abstraction 作用域化）与 Stage B（跨环 `compareRuleClauses`） |
| `pcos-doc-01-prd#h4` | 原件库与工作区映射粒度偏粗 | 确立 `${ASSETS_ROOT}` 1:1 对称子库、`asset_root_id` 及 `Ring 3` `repo_ids` 自动路由 |
