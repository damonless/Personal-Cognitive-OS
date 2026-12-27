# PalaceKernel — Personal Cognitive OS（个人认知操作系统）

**本地优先、纯文本 10–30 年可迁移的终身记忆宫殿、AST 代码锚点防腐烂记忆与零运行时依赖的 5 工具 Meta-MCP 认知微内核。**

[![PCOS CI](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml/badge.svg)](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-v1.5.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen)
![Dependencies](https://img.shields.io/badge/runtime%20deps-0-success)
![Meta-MCP](https://img.shields.io/badge/Meta--MCP-5%20tools%20%E2%89%A42500t-blueviolet)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[**English**](README.md) | **简体中文**

> **真实生产自举实证**：由 [@damonless](https://github.com/damonless) 在日常生产研发中持续高强度自举打磨，横跨 **10 个固件与 AI 工程代码仓**、**536 张结构化知识卡片**、**352 份不可变冷数据二进制原件**与 **1,078+ 次真实 MCP 检索调用**——微内核维持 **0 第三方运行时 npm 依赖**、**0 常驻后台守护进程**与 **0 外部向量/大模型 API Key 依赖**。

---

## 为什么选择 PalaceKernel？

主流 AI 记忆方案往往陷入两难：要么将对话碎片塞进黑盒向量数据库，代码一重构旧记忆便沦为“幻觉毒药”；要么把成千上万行静态 Markdown 全量塞进系统提示词，导致上下文预算迅速爆表。

**PalaceKernel**（内部微内核包 `@pcos/*`）以操作系统内核的确定性工程纪律治理个人与工程认知：

1. **万级文档 `< 3 ms` 双 FTS5 + CJK 二元组极速检索（`0` 向量库 / `0` API Key）**
   - 纯粹基于 Node.js `>= 22.5` 内置 `node:sqlite`（`unicode61` + `trigram` 双 FTS5 索引 + CJK 二元组分词 + 复合标识符边界拆解 + 高置信度断崖截断）。
   - **`v1.5.0` 10,000 篇文档 / 44,950 条双链实测 SLA**：Linux CI（`ubuntu-latest`）L1 检索 **`P95 = 2.19 ms`**（`P50 = 1.18 ms`），Windows 本地 **`P95 = 6.41 ms`**（`P50 = 4.27 ms`）；无守护进程惰性变更探测 Linux **`0.33 ms`** / Windows **`3.82 ms`**（`< 5 ms` 硬门禁）。
2. **反过拟合双语召回准确度实证（`EXT-003` OOV 零词典重叠门禁）**
   - CI 每次运行强制执行 `assertZeroLexiconOverlap`，数学保证 `oov_holdout` 盲测查询与内置同义词表之间 **零词面、词干、CJK 子串与模式扩展重叠**：
     - `oov_holdout`（12 组零重叠盲测）：**`Hit@1 = 1.00` · `Hit@5 = 1.00` · `MRR@5 = 1.00` · `NDCG@5 = 1.00` · `Hit@Budget = 1.00`**
     - `in_lexicon`：**`Hit@1 = 0.90` · `Hit@5 = 1.00` · `MRR@5 = 0.95` · `NDCG@5 = 0.97` · `Hit@Budget = 1.00`**
     - `unanswerable`（不可回答拒识）：**`FPR = 0.00`**（零误报幻觉） · `dual_path_superseded`：**`5/5 PASS`**
3. **AST 语法树锚定代码记忆（按需验鲜，免疫代码重构腐烂）**
   - 代码实锤记忆通过 `code_anchors`（`repo_id`、`path`、`symbol`、`signature_hash`、可选 `branch`）绑定 C/C++、TypeScript/JavaScript、Python 及配置源码符号。
   - 当 AI 调用 `pcos_inspect` 读取卡片时，`@pcos/anchor-ast` 按需实时校验目标仓库 AST 签名——一旦函数签名变更或被删除，立即标记 **`stale`**，杜绝过时经验误导 Agent。
4. **严守 5 工具 Meta-MCP（冷启动 `<= 2,500t` 硬上限）与 `--self-test` 微工具沙盒**
   - 仅暴露 **5 个正交 MCP 工具**（`pcos_search`、`pcos_inspect`、`pcos_run`、`pcos_propose`、`pcos_curate`），通过 `L0 Atlas 总图 -> L1 摘要/同级双链 -> L2 章节/行号切片` 三级渐进披露，10,000 篇规模下实测冷启动仅消耗 **`649 tokens`**。
   - `pcos_run` 在物理 `realpath` 边界受控子进程沙盒中执行 Ring 1 套件与宫殿 `90-Capabilities/tools` 微工具，强制通过 `--self-test` 自检并自动剥离宿主环境敏感 API Key。
5. **零 API Key 双脑反思飞轮（`reflect_brief`）与 8 级门禁 + 机械保真门（Fidelity Gate）**
   - 只读 `pcos_curate(action: "reflect_brief")`（`< 1,500t`）基于 SQLite 确定性聚合未编织的 `ring-3` 故障簇、`ring-2` 锚点覆盖缺口、漂移/重叠替代候选及 `.pcos/telemetry.db` 零命中盲区，**无需任何后台大模型 API Key**，直接复用当前编码宿主（Claude Code / Cursor / Windsurf / Antigravity / Codex）作为推理大脑。
   - 所有写入强制经过 **8 级 Gatekeeper 管道**：Gate 1.5 抽象度门禁（拦截将单点故障流水账、具体机型或业务符号混入通用规则）、**机械保真门**（批量提炼时自动核对数值阈值、比较符方向 `<`/`<=` vs `>`/`>=` 及 `>= 2` 条非枢纽同级双链）、**18 条强前缀密钥 + 4 条公开态 PII 规则**（与 `pre-push-guard` 1:1 对齐），以及 `< 1s` `pcos undo-pref` 一键回滚。
6. **正交 Ring 0–3 保密隔离与 7 步零幽灵卸载（`unmount --purge`）**
   - 正交隔离 **Ring 0** 个人核心（`10-Self` 终身偏好与画像）、**Ring 1** 通用领域套件、**Ring 2** 领域/雇主知识胶囊（强制保密天花板，阻断雇主级内容向个人/公开挂载写入及外部联邦 CLI 调用）与 **Ring 3** 工作区实体镜像（Windows 零跨根软链）。
   - 物理双库隔离：`.pcos/palace.db`（100% 可随时删库重建的派生索引）与 `.pcos/telemetry.db`（审计快照与偏好回滚账本）。脱离客户或雇主项目时，`pcos unmount --purge` 按外键拓扑顺序执行 **7 步零残留物理卸载**。

---

## 同类方案横向对比

| 核心维度 | **PalaceKernel (`v1.5.0`)** | MemPalace | Mem0 | Basic Memory | 传统向量 RAG |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **唯一事实源（30 年可迁移性）** | 纯文本 Markdown + Core 6 YAML + 双链（`palace.db` 可随时删库重建） | ChromaDB + SQLite 房间/抽屉库 | 云端 / 向量库 + 图数据库 | 纯文本 Markdown + SQLite 索引 | 切片向量数据库 |
| **运行时依赖与外部 API Key** | **0 第三方 npm 依赖 · 0 API Key**（Node 内置 `node:sqlite`） | Python + ChromaDB / Embedding | 强依赖 LLM + Embedding API Key | Python + FastMCP + SQLite | 强依赖 Embedding 模型或 API |
| **AI 冷启动上下文税** | **实测 `649t`（`<= 2,500t` 硬上限）**，5 工具三级渐进披露 | 中等（按 Wing/Room 过滤） | 低–中（Top-K 注入） | 中–高（随工具与笔记增长） | 高（原始切片堆砌） |
| **代码重构记忆腐烂检测** | **按需实时 AST 语法签名验鲜（`fresh` / `stale`）** | 无 | 无 | 无 | 无（静默返回过期切片） |
| **写入防毒化与数值保真校验** | **8 级门禁 + Gate 1.5 抽象门 + 阈值/比较符机械保真门** | 无 | 依赖大模型提示词抽取 | 仅基础 Schema 校验 | 无 |
| **雇主/个人多租户隔离与净空卸载** | **正交 Ring 0–3 保密天花板 + 7 步零幽灵 `unmount --purge`** | Wing/Room 命名空间 | User/Agent 元数据过滤 | 目录/项目级隔离 | 仅 Collection 过滤 |
| **10,000 篇文档检索延迟（P95）** | **`2.19 ms`（Linux CI）/ `6.41 ms`（Windows）** | 数十毫秒（向量 ANN） | 网络 + 大模型推理 RTT | 数十毫秒（FTS） | 数十至数百毫秒 |

---

## 60 秒快速上手

### 方式 A：`npx` 零克隆一键体验（`palacekernel`）

仅需 **Node.js `>= 22.5`**（直接调用内置 `node:sqlite`，核心微内核无需编译任何 C++ 原生扩展，也无需安装 Python）：

```bash
# 1. 一键初始化 13 宫区纯文本记忆宫殿 + 8 宫区冷数据原件库骨架
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets

# 2. 运行宫殿契约、挂载与健康度体检
npx -y palacekernel doctor --palace ./my-palace

# 3. 在终端执行 L0 全景图 / L1 混合检索
npx -y palacekernel search --palace ./my-palace --level L0
```

在任意支持 MCP 的编码宿主（**Claude Code**、**Claude Desktop**、**Cursor**、**Windsurf**、**Antigravity** 或 **Codex**）中挂载 5 工具 stdio Meta-MCP 服务：

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "npx",
      "args": [
        "-y",
        "palacekernel",
        "mcp",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

> **离线环境 / 本地单包构建说明**：在源码检出目录运行 `npm run build && npm run pack:bundle` 即可生成零外部依赖的自包含离线单包 `.pcos/dist-npm/palacekernel-1.5.0.tgz`，支持直接执行 `npm install -g ./.pcos/dist-npm/palacekernel-1.5.0.tgz`。

---

### 方式 B：源码构建与完整四层生态（Obsidian 工作台 + 异构编目加工台）

建议将个人记忆宫殿（`../my-palace`）与不可变冷原件库（`../my-assets`）作为**与本引擎仓同级的外部兄弟目录**独立存放，实现引擎与个人数据 100% 物理分离：

```bash
# 1. 克隆并构建 11 包零依赖微内核
git clone https://github.com/damonless/Personal-Cognitive-OS.git
cd Personal-Cognitive-OS
npm ci
npm run build
npm test

# 2. 初始化同级外部记忆宫殿与冷数据原件库
node packages/cli/dist/bin.js init --dir ../my-palace --assets-root ../my-assets
node scripts/init-assets-vault.mjs --target ../my-assets --verify
node packages/cli/dist/bin.js doctor --palace ../my-palace

# 3. （可选）部署 Obsidian 工作台预设、Bases 视图、Canvas 与配色片段
# 先用 --dry-run 预览变更，确认无误后移除 --dry-run 写入
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace ../my-palace --dry-run
node integrations/obsidian/scripts/install-obsidian-skills.mjs --dry-run

# 4. （可选）初始化 Python L1/L2/L3 异构原件编目加工台（PDF / 表格 / CAD 图纸）
cd integrations/cataloging-workbench
uv sync
uv run pcos-catalog scan --assets ../../../my-assets
uv run pcos-catalog catalog <file> --assets ../../../my-assets --palace ../../../my-palace --dry-run
```

源码模式直连 MCP 配置：

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "node",
      "args": [
        "/absolute/path/to/Personal-Cognitive-OS/packages/mcp-server/dist/cli-entry.js",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

---

## 四层解耦生态架构

PalaceKernel 将人类纯文本笔记、AI 确定性认知治理、异构文档编目与冷数据二进制原件解耦为四个严格契约边界层级：

```mermaid
flowchart TD
    subgraph L1["Layer 1: 人类与 AI 交互平面"]
        OBS["Obsidian 工作台 (Bases / Canvas / Properties / CSS + 4 个锁定插件)"]
        AI["AI 编码宿主 (5 工具 Meta-MCP pcos_* + CLI palacekernel / pcos)"]
    end

    subgraph L2["Layer 2: 零依赖认知微内核"]
        KERNEL["PalaceKernel @pcos/* (11 包 5 层 29 边有向无环图)"]
        DBS["双库物理隔离 (.pcos/palace.db 可重建索引 vs .pcos/telemetry.db 审计与 <1s 撤销)"]
        KERNEL --- DBS
    end

    subgraph L3["Layer 3: 记忆宫殿与编目加工台"]
        PALACE["记忆宫殿 (${PALACE_ROOT} Git 纯文本, 正交 Ring 0-3, 13 宫区, Core 6)"]
        WB["编目加工台 (integrations/cataloging-workbench/ L1 纯 CPU / L2 多模态 / L3 重型 OCR)"]
    end

    subgraph L4["Layer 4: 不可变冷数据原件库"]
        ASSETS["${ASSETS_ROOT} (Git 仓外独立存放, 8 大语义分区, manifest.yaml SHA-256 入库锁定)"]
    end

    OBS <-->|"Markdown / Core 6 YAML / 双链"| PALACE
    AI <-->|"5 工具 Meta-MCP / CLI"| KERNEL
    KERNEL <-->|"多挂载 / 双 FTS5 / 8 级门禁 / AST 验鲜"| PALACE
    KERNEL -.->|"AssetProvider 存在性核验"| ASSETS
    WB -->|"SHA-256 入库防篡改锁定"| ASSETS
    WB -->|"pcos ingest 4 行编目单 + fact_ledger"| KERNEL
    AI -.->|"L2 按需多模态原件直读"| ASSETS
    PALACE -.->|"local://${ASSETS_ROOT}/... 引用"| ASSETS
```

### 5 个正交 Meta-MCP 工具一览

| MCP 工具 | 核心职责 | 关键工程保证 |
| :--- | :--- | :--- |
| **`pcos_search`** | `L0` 全景图与 `L1` 混合检索 | 双 FTS5（`unicode61` + `trigram`）、CJK 二元组、Ring 0–3 过滤、`peers.cases` 案例折叠、微工具智能推荐、冷启动 `<= 2,500t` 硬上限 |
| **`pcos_inspect`** | `L2` 章节与行号切片精读 | 按标题或 `line_range` 最小切片读取、返回 `sha256` 乐观锁令牌、按需触发 `@pcos/anchor-ast` 代码锚点 `fresh`/`stale` 验鲜及 `resolved_assets` |
| **`pcos_run`** | 受控微工具沙盒执行 | 统一调度 Ring 1 套件与宫殿 `90-Capabilities/tools` 微工具，强制 `--self-test` 校验、`realpath` 目录越界拦截、敏感环境变量剥离与 `tool_id` 纠错提示 |
| **`pcos_propose`** | 分渠道受控演化写入 | 按 `verified_code_memory`、`explicit_preference`（`<1s` 宿主同步与回滚）、`ai_distilled`（`05-Inbox/` 隔离）及单事务 `operations[]` 批量入宫，全量过 8 级门禁与机械保真门 |
| **`pcos_curate`** | 生命周期审计与 `reflect_brief` | 只读 `< 1,500t` `reflect_brief` 周回顾简报、`recall_only` 衰减审计、宫殿健康度评分、三选一冲突裁决及强制 `expected_sha256` 乐观锁的晋升/替代/归档 |

---

## `v1.5.0` 万级文档实测性能基线（10,000 篇文档 / 44,950 条双链）

本地可随时通过 `npm run build && npm run bench` 完整复现（全部合成宫殿均在 `os.tmpdir()` 动态生成并自动清理，零仓库污染）：

| SLA 指标 | 硬门禁阈值 | Linux CI (`ubuntu-latest`) | Windows 本地实测 | 结论 |
| :--- | :--- | :---: | :---: | :---: |
| **`SLA-1`** 10,000 篇文档冷启动全量重建 `.pcos/palace.db` | `< 15,000 ms` | `5,217.47 ms` | `11,837.50 ms` | **PASS** |
| **`SLA-2`** 零守护惰性变更与投递箱探测（P95） | `< 5.00 ms` | **`0.33 ms`** | **`3.82 ms`** | **PASS** |
| **`SLA-3`** 单文件增量更新索引 + 边解析延迟（P95） | `<= 50.00 ms` | **`1.40 ms`** | **`12.35 ms`** | **PASS** |
| **`SLA-4`** 万级文档双 FTS5 + CJK + 双语同义词检索（P95） | `<= 100.00 ms` | **`2.19 ms`** | **`6.41 ms`** | **PASS** |
| **`SLA-5`** AI 冷启动 `L0 Atlas + 首轮 L1` 上下文总开销 | `<= 2,500 tokens` | **`649 tokens`** | **`647 tokens`** | **PASS** |
| **`SLA-6`** `git-context.mjs --brief` 305 提交历史摘要（P95） | `<= 1,000 ms` 且 `<= 8,000 字符` | `48.33 ms`（`7,960c`） | `325.85 ms`（`7,960c`） | **PASS** |
| **`SLA-7`** `pcos undo-pref` 偏好一键回滚 + 宿主同步（P95） | `<= 1,000 ms` | **`7.31 ms`** | **`47.77 ms`** | **PASS** |

---

## 外部依赖分层表

| 层级 | 组件范围 | 运行时与包管理 | 依赖策略 |
| :--- | :--- | :--- | :--- |
| **Layer A** | 核心微内核（`packages/*` / `palacekernel`） | Node `>= 22.5` ESM（`node:sqlite`、`node:test`） | **0 第三方运行时 npm 依赖**（`typescript` 与 `@types/node` 仅限开发期）。 |
| **Layer B** | Obsidian 人类工作台（`integrations/obsidian/`） | Obsidian `v1.15.1` + 4 个锁定社区插件 | 可选人类图形界面（`Bases`、`Canvas`、`Properties`、`CSS Snippets`、`dataview`、`obsidian-git`、`omnisearch`、`templater-obsidian`）。 |
| **Layer C** | 异构编目加工台（`integrations/cataloging-workbench/`） | Python `>=3.11,<3.14`、`uv` + `uv.lock` | 可选异构原件入库：L1 纯 CPU（`markitdown`、`pymupdf`、`pdfplumber`、`openpyxl`、`xlrd`、CAD 解析）；L2 宿主原生多模态直读；L3 可选 `heavy-ocr`（`docling`、`mineru`）。 |

---

## 仓库目录结构与全量文档导航

```text
Personal-Cognitive-OS/
├── README.md                    # 英文开源主门面 (PalaceKernel)
├── README.zh-CN.md              # 简体中文开源主门面
├── LICENSE                      # MIT 开源许可证
├── CONTRIBUTING.md              # 贡献工作流、DAG 边界、隐私红线与验收门禁
├── AGENTS.md                    # Agent-Native 冷启动与提交协议
├── docs/                        # 自顶向下 PRD、架构、交互、规范、计划书与 ADR
├── schemas/                     # 跨语言冻结 JSON Schemas (Core 6 / 挂载 / MCP / Commit)
├── packages/                    # 11 包 5 层 29 边零运行时依赖微内核
├── kits/                        # Ring 1 通用领域套件 (软件 / 固件 / 研究 / 交付质检)
├── palace-template/             # 标准 13 宫区 Ring 0 记忆宫殿纯文本骨架
├── assets-template/             # 标准 8 分区不可变冷数据原件库骨架
├── integrations/                # 可选生态外设 (obsidian/, cataloging-workbench/)
├── tests/                       # 单元、集成、E2E 与独立 npm 单包冒烟测试套件
├── benchmarks/                  # 万级文档 SLA 与 EXT-003 零重叠召回准确度基准
└── scripts/                     # 零依赖治理门禁、原件库初始化与单包构建脚本
```

| 领域 | 核心文档 | 定位说明 |
| :--- | :--- | :--- |
| **文档总纲** | [`docs/README.md`](docs/README.md) | 自顶向下阅读索引、7 类工程文档契约与全局冻结术语表 |
| **生态蓝图** | [`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) | 四层生态全景概念、角色边界与组件可替换性矩阵 |
| **产品与架构** | [`docs/01-PRD.md`](docs/01-PRD.md) · [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) | 冻结版 PRD（`v1.4`）、11 包 DAG、物理分库与正交四环模型 |
| **交互与规范** | [`docs/03-UX-INTERACTION.md`](docs/03-UX-INTERACTION.md) · [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md) | 双平面 UX 规范、15 个标准 Scope、600 行上限与 CI 门禁 |
| **验收与发布** | [`docs/06-TEST-AND-ACCEPTANCE.md`](docs/06-TEST-AND-ACCEPTANCE.md) · [`docs/08-RELEASE-V1-ACCEPTANCE.md`](docs/08-RELEASE-V1-ACCEPTANCE.md) · [`docs/releases/RELEASE-v1.5.0.md`](docs/releases/RELEASE-v1.5.0.md) | `AC-01`–`AC-24` 验收矩阵、万级文档压测与 `v1.5.0` 发布报告 |
| **计划与契约** | [`docs/plans/README.md`](docs/plans/README.md) · [`docs/adr/README.md`](docs/adr/README.md) · [`schemas/README.md`](schemas/README.md) | `PLAN-0001`–`PLAN-0010` 可追溯台账、架构决策记录与 JSON Schemas |
| **内核与套件** | [`packages/README.md`](packages/README.md) · [`kits/README.md`](kits/README.md) | 11 个 `@pcos/*` 核心包职责清单与 4 套 Ring 1 领域套件 |
| **标准模板** | [`palace-template/README.md`](palace-template/README.md) · [`assets-template/README.md`](assets-template/README.md) | Ring 0 记忆宫殿骨架（13 宫区）与冷原件库骨架（8 分区） |
| **外围生态** | [`integrations/README.md`](integrations/README.md) · [`integrations/obsidian/README.md`](integrations/obsidian/README.md) · [`integrations/cataloging-workbench/README.md`](integrations/cataloging-workbench/README.md) | Obsidian 工作台预设/技能包与 L1/L2/L3 异构编目加工台 |
| **基准与规则** | [`benchmarks/README.md`](benchmarks/README.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`AGENTS.md`](AGENTS.md) · [`LICENSE`](LICENSE) | North Star 基准套件、贡献指南、Agent 协作协议与 MIT 许可证 |

---

## 作者署名与开源许可

由 **[@damonless](https://github.com/damonless)** 设计并持续维护，基于 [MIT License](LICENSE) 开源发布。
