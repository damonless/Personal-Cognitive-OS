---
id: pcos-doc-10-system-concept-and-blueprint
type: architecture
title: Personal Cognitive OS（PCOS）四层生态全景概念与开源蓝图
status: active
updated: 2026-12-21
summary: 敲定 PCOS 四层生态角色边界、可替换性矩阵、外部依赖分层、双模单仓多环与 1:1 对称档案原件库契约及开源母仓蓝图。
tags:
  - concept
  - blueprint
  - ecosystem
  - obsidian
  - cataloging
  - assets
  - open-source
visibility: public
editable: human-owned
---

# 10 — Personal Cognitive OS（PCOS）四层生态全景概念与开源蓝图

> **文档定位**：本文档承接已发布的 PCOS `v1.0.1` 认知微内核（[`01-PRD.md`](01-PRD.md) ~ [`09-REMEDIATION-AND-MIGRATION-PLAN.md`](09-REMEDIATION-AND-MIGRATION-PLAN.md)），正式敲定 **人机工作台 × 认知微内核 × 图书编目加工台 × 不可变档案原件库** 的四层完整生态概念，为后续四阶段渐进补齐与公开开源推广确立唯一蓝图真源。`[置信度: HIGH (≥80%)]`
> **执行总计划**：分阶段单卡执行细则、量化退出门禁与微内核随行加固清单见 [`plans/0001-ecosystem-workbench-master-plan.md`](plans/0001-ecosystem-workbench-master-plan.md)；双模单仓多环与业务胶囊演进见 [`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md) 与 [`plans/PLAN-0004-single-repo-multi-ring.md`](plans/PLAN-0004-single-repo-multi-ring.md)；正交四环派生与双层精华提炼架构见 [`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) 与 [`plans/PLAN-0005-essence-palace-and-orthogonal-rings.md`](plans/PLAN-0005-essence-palace-and-orthogonal-rings.md)。

---

## 1. 四层生态全景概念（Four-Layer Ecosystem Concept）

PCOS 的完整形态不再止步于「纯文本宫殿 + 微内核」，而是由四个职责正交、契约解耦的层级协同构成的终身认知基础设施：

```mermaid
flowchart TD
    subgraph Layer1["Layer 1 · 人机交互工作台（Surfaces）"]
        OBS["Obsidian 原生工作台 · 4 核心插件 + Bases / Canvas / Properties / CSS Snippets"]
        AI["AI 宿主（Meta-MCP pcos_* / CLI pcos）· L0 -> L1 -> L2 渐进披露与多模态精读"]
    end

    subgraph Layer2["Layer 2 · 认知治理微内核（@pcos/* · 11-Package DAG 冻结）"]
        KERNEL["contracts / palace-fs / telemetry / index-engine / anchor-ast / gatekeeper / runtime-exec / host-sync / curator / mcp-server / cli"]
        DBS[".pcos/palace.db（可重建索引） · .pcos/telemetry.db（审计与 1 秒撤销）"]
        KERNEL --- DBS
    end

    subgraph Layer3["Layer 3 · 记忆宫殿与编目加工平面（Dual-Mode Palace & Workbench）"]
        PALACE["记忆宫殿纯文本真源（${PALACE_ROOT} · Git）· Mode A 多仓外挂 / Mode B 单仓多环（00-Personal/ + 20-Packs/）"]
        WORKBENCH["图书编目加工台（integrations/cataloging-workbench/）· pcos-catalog stage 无损 IR + Fact Ledger / 1:1 pcos ingest"]
    end

    subgraph Layer4["Layer 4 · 不可变档案原件库（Immutable Archive · Git 外 1:1 对称子库）"]
        ASSETS["档案原件库（${ASSETS_ROOT} · 00-Personal/ + 20-Packs/ 对称分区）· 8 语义分区 + manifest.yaml SHA-256"]
    end

    OBS <-->|"Markdown / YAML / 双链 / Bases"| PALACE
    AI <-->|"5 工具 Meta-MCP / CLI"| KERNEL
    KERNEL <-->|"受控读写 / 增量同步 / AST 验鲜"| PALACE
    KERNEL -.->|"AssetProvider 盘面校验"| ASSETS
    WORKBENCH -->|"锁定原件 + 写 SHA-256 清单"| ASSETS
    WORKBENCH -->|"pcos_propose(operations[], fact_ledger) / pcos ingest"| KERNEL
    AI -.->|"L2 复杂排版/扫描件原生 read_file"| ASSETS
    PALACE -.->|"local://${ASSETS_ROOT}/... 单向引用"| ASSETS
```

### 1.1 端到端资料流转闭环（经 ADR-0002 升级为无损 IR + 多对多同级融合）

外部非结构化资料及云文档原始快照进入系统时，严格遵循「原件冷锁零检索 → 无损 IR 与硬事实账本 → 右脑多对多同级融合 → 保真门禁与单事务上架」流水线（`Distill-Before-Evict`）：

```mermaid
flowchart LR
    RAW["外部原始资料（PDF / Office / 图纸 / 波形）"] --> INTAKE["投递入口（${ASSETS_ROOT}/00-Intake/ 或外部路径）"]
    INTAKE --> LOCK["原件冷锁（归入 10~60 语义分区 · SHA-256 写 manifest.yaml）"]
    LOCK --> STAGE["pcos-catalog stage（无损 Canonical IR + Fact Ledger + Top-8 同级探针落 .pcos/staging/）"]
    STAGE --> SYNTH["右脑多对多融合（LLM / L2 read_file 精读并结合既有同级卡拆建/更新多卡）"]
    SYNTH --> PROPOSE["pcos_propose(operations[], fact_ledger)（保真门禁 + >=2 同级双链门禁 + 单事务原子上架；兼容 1:1 pcos-catalog catalog / pcos ingest）"]
    PROPOSE --> PALACE["写入目标宫区（palace.db 增量入索）"]
    PALACE --> CONSUME["Obsidian 图谱/Bases 浏览 · AI L0 -> L1 -> L2 按需检索"]
```

---

## 2. 角色边界、契约接口与可替换性矩阵

为防止微内核重演巨石化失控，各层必须严守单一职责与禁止越界红线：

| 层级 | 核心组件 | 唯一职责 | 标准契约接口 | 严禁越界行为 | 10–30 年可替换性保障 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Layer 1** | Obsidian 工作台（`integrations/obsidian/`） | 人类读写、可视化导航、模板创建、图谱/画布/Bases 浏览与 Git 同步 | Markdown、Core 6 YAML、Wikilinks、`.base`、`.canvas`、CSS Snippets | 禁止将私有插件状态作为唯一真源；禁止提交 `.obsidian/graph.json` 噪音 | 任何支持 Markdown + YAML 的编辑器均可无损接管全部宫殿文档 |
| **Layer 1** | AI 宿主（Meta-MCP / CLI） | `L0→L1→L2` 渐进检索、对话沉淀、偏好同步与复杂原件多模态兜底精读 | `pcos_*` 5 工具、`pcos` CLI、`HostAdapter` 标记块 | 禁止跳过 Gatekeeper 直写常青区；禁止向上下文倾倒原始二进制或全文 | 切换任意 AI 模型/客户端仅需适配薄 `HostAdapter` 或标准 MCP |
| **Layer 2** | 认知微内核（`packages/*`） | 多源挂载、双 FTS5 增量索引、AST 锚点验鲜、防毒化门禁、微工具沙盒与体检 | `schemas/*.schema.json`、11 包 5 层 29 边 DAG | **严禁引入第三方运行时 npm 依赖**；严禁内置重量级 PDF/OCR 解析器或重型 WebUI | `.pcos/palace.db` 100% 可重建；内核整体换语言重写零损伤知识资产 |
| **Layer 3** | 记忆宫殿（`${PALACE_ROOT}`） | 双模 Ring 0–3 纯文本真源（`00-Personal/` 13 宫区 + `20-Packs/<pack-id>/` 业务胶囊或外挂卷）、单项目 `PROJECT_STATE.md` 唯一活态 SSOT | Core 6 Frontmatter、`palace.yaml`（唯一挂载 SSOT，支持 `rel_path`）+ `.pcos/local.yaml` | 禁止入库 >2MB 二进制原件；禁止 `Ring 0 → Ring 2` 静态双向链接；禁止在外部目录并行维护第二份活态项目状态 | 纯文本 + Git 跨平台开放存储，天然脱离任何商业 SaaS 锁定 |
| **Layer 3** | 图书编目加工台（`integrations/cataloging-workbench/`） | 异构资料无损提取、原件 SHA-256 锁定、`pcos-catalog stage`（IR + Fact Ledger + Top-8 探针）、`pcos-catalog catalog` 兼容草拟 | `pyproject.toml`、`manifest.yaml`、`.pcos/staging/`、`pcos_propose` / `pcos ingest` | 禁止直接绕过微内核修改 `.pcos/*.db`；禁止相对路径跨层直引 `packages/*/src/` | 提取后端（L1/L2/L3）可独立热插拔升级，不影响既有 Markdown 与内核 |
| **Layer 4** | 档案原件库（`${ASSETS_ROOT}`） | 独立于 Git 的大体积冷资产不可变存档与哈希溯源（与宫殿 `00-Personal/` + `20-Packs/<pack-id>/` 1:1 对称分区） | 8 语义分区、`manifest.yaml`（SHA-256）、`local://${ASSETS_ROOT}/...`、可选 `asset_root_id` | 禁止入库编译器/IDE 安装包与临时构建缓存；定稿原件禁止原地改名或覆盖 | 仅需同步目录并在新机器 `.pcos/local.yaml` 重绑 `ASSETS_ROOT` 即可全量恢复 |

---

## 3. Obsidian 人类工作台标准化体系（`integrations/obsidian/`）

Obsidian 定位为人类唯一旗舰阅读与交互工作台，遵循 **「极简核心插件 + 原生能力最大化 + 零同步噪音」** 原则：

1. **4 款锁定核心社区插件**：
   - `dataview`：驱动首页四宫格、跨项目 MOC 与动态健康度面板；
   - `obsidian-git`：提供宫殿纯文本仓的定时/手动 Git 同步；
   - `omnisearch`：提供人类端毫秒级全文模糊搜索；
   - `templater-obsidian`：承担全部宫区 Core 6 模板的动态字段与 ID 生成。
2. **原生能力优先（Obsidian `v1.15.1`）**：
   - 优先使用原生 `Bases`（`.base` 数据库视图）、`Canvas`（`.canvas` 架构/概念白板）、`Properties`、`Bookmarks` 与轻量 `CSS Snippets`，避免为边角视觉需求堆砌脆弱社区插件。
3. **关闭冲突核心插件**：
   - 显式禁用核心插件 `templates`（避免与 `templater-obsidian` 冲突）、`sync`（与 `obsidian-git` 冲突）与 `daily-notes`（避免在宫殿根生成游离日记文件破坏 13 宫区秩序）。
4. **模板与运行态卫生规则**：
   - 全部宫殿模板统一修复中文标题 ID 回退与 Templater 变量传递缺陷，确保新笔记创建即满足 Core 6 与 `PCOS-YAML-1.0`；
   - 宫殿 `.gitignore` 忽略运行态 `.obsidian/graph.json`（连同 `workspace.json` / `workspace-mobile.json`），杜绝缩放与拖拽图谱触发 `obsidian-git` 噪音提交；图谱配色与分组预设改由 `integrations/obsidian/` 模板与初始化脚本下发。
5. **外部 Obsidian Skills 可复用安装配方**：
   - 在 `integrations/obsidian/` 提供声明式配方与安装脚本，支持按需复用主流 Obsidian 技能包（`obsidianmd/obsidian-skills`、`axton-obsidian-visual-skills`、`obsidian-plugin-skills`），确保开源用户一键复现同等体验。

---

## 4. 图书编目加工台与外部依赖分层（`integrations/cataloging-workbench/`）

面向无独立 CUDA GPU 的通用桌面设备，加工台采用 **三层解耦提取策略** 与 **可复现开源依赖标准**：

| 提取层级 | 定位与默认状态 | 技术组件 | 适用场景与边界 |
| :--- | :--- | :--- | :--- |
| **L1 · 默认轻量提取层** | 默认安装（纯 CPU、低内存） | `MarkItDown`、`pymupdf`、`pdfplumber`、`openpyxl`、`xlrd`、泛化硬件 CAD / Altium 文本解析器 | `pcos-catalog stage` 全量无损 Canonical IR（展开合并格、转义格内换行、无固定行列/页数硬截断）+ 确定性《硬事实账本》（`Fact Ledger`）+ Top-8 同级卡/微工具探针；严禁直写正式 `active` 宫区 |
| **L2 · 多模态兜底层** | 零本地模型依赖（复用宿主能力） | AI 宿主原生多模态 `read_file` | 复杂跨页合并表格、手绘/扫描件、波形截图与高密度原理图局部精读 |
| **L3 · 重型扩展配置** | 开源仓 `Optional Profile`（默认不装） | `Docling`、`MinerU` | 具备独立 GPU 或大批量离线深度版面解析需求的高级用户按需开启 |

### 4.1 开源 Python 依赖安装与复现标准

- **主力工具链**：统一采用 **`uv` + `pyproject.toml` + `uv.lock`**，实现跨平台锁版本、零全局环境污染与秒级环境初始化；
- **网络友好性**：文档与安装脚本显式提供国内镜像源环境变量配置（如 `UV_DEFAULT_INDEX` / `PIP_INDEX_URL`）；
- **标准回退路径**：同步保留零额外工具依赖的 `python -m venv .venv` + `pip install -e .` 回退指引，确保任何标准 Python 环境均可平滑部署；
- **脚本收口原则**：历史分散的域内提取/同步脚本在加工台落地后统一替代归档，仅按需保留面向私有云文档的增量同步脚本。

---

## 5. 不可变档案原件库契约（`assets-template/` · `${ASSETS_ROOT}`）

1. **物理落点与 1:1 对称子库（ADR-0001）**：与记忆宫殿目录兄弟并列、位于 Git 仓库之外，通用配置一律抽象为 `${ASSETS_ROOT}` 并通过 `.pcos/local.yaml` 绑定至本机目录。在单仓多环形态下，`${ASSETS_ROOT}` 采用与宫殿互斥兄弟根 1:1 对称的子库布局——`${ASSETS_ROOT}/00-Personal/`（对应 `Ring 0`）与 `${ASSETS_ROOT}/20-Packs/<pack-id>/`（对应 `Ring 2` 业务胶囊，支持在 `palace.yaml` 槽位声明可选 `asset_root_id`），每个子库内部遵循同一套 8 分区语义分层。
2. **8 分区语义分层**：
   - `00-Intake/`（待编目暂存区）
   - `10-Documents/`（规范、合同、白皮书、长篇 PDF/Office）
   - `20-Datasheets/`（器件手册、芯片规格书、应用笔记）
   - `30-Hardware-CAD/`（原理图、PCB、结构图纸与 BOM 原件）
   - `40-Deliverables-Releases/`（定版交付物、发布包、评审归档）
   - `50-Lab-Waveforms/`（实验室示波器波形、测试原始数据与抓包）
   - `60-Media/`（高分辨率图表、录屏、培训音视频素材）
   - `90-Archive/`（已替代旧版原件与历史冷封存）
3. **入库即锁定不可变制**：
   - 文件从 `00-Intake/` 完成编目移入目标分区后即视为不可变定稿，**永不原地改名或覆写**；
   - 同步写入根目录 `manifest.yaml` 记录 `asset_id`、`rel_path`、`sha256`、`bytes`、`ingested_at` 与 `palace_doc_ids`；
   - 新版本以新文件名入库并在 `manifest.yaml` 标注 `supersedes_asset_id`，严禁破坏历史引用稳定性；
   - 明确排除编译器安装包、IDE 安装程序、可重下构建缓存与系统垃圾文件。

---

## 6. 开源母仓预留结构与治理边界

为兼顾当前稳定运行与未来 GitHub 公开推广，母仓保持既有 **11 包 `packages/` DAG 零改动**，在顶层新增两个严格受控的预留目录，并同步扩展工程守卫：

```text
Personal Cognitive OS/
├── packages/                    # 11 包微内核源码（DAG 与零三方依赖冻结不变）
├── schemas/                     # 6 份跨语言 JSON Schema 契约
├── kits/                        # Ring 1 内置可组合领域套件
├── palace-template/             # Ring 0 记忆宫殿可见骨架模板（含工作台协同预留说明）
├── integrations/                # [新增预留] 内核外围生态集成与可复用安装配方
│   ├── README.md                # 生态集成总纲与边界守则
│   ├── obsidian/                # Phase 1：Obsidian 预设、CSS Snippets、Bases 与外部 Skills 配方
│   └── cataloging-workbench/    # Phase 3B：图书编目加工台（L1/L2 + Optional Profile + uv 工程）
├── assets-template/             # [新增预留] 档案原件库标准骨架与 manifest.yaml 契约（零真实原件）
│   └── README.md
└── scripts/                     # 工程门禁脚本（已扩展覆盖 integrations/ 与 assets-template/）
```

### 6.1 Canonical Scopes 兼容性与治理守卫

- **保持 `.gitmessage` 15 个 Canonical Scopes 零破坏兼容**：
  - `integrations/**` 中的脚本、安装配方、配置与测试归属 `tooling`；纯概念或用户指南归属 `docs`；
  - `assets-template/**` 中的模板骨架与清单契约归属 `palace`（与 `palace-template/` 同属存储骨架面），纯说明文档归属 `docs`；
  - 单次变更横跨 2 个及以上 Scope 时，按既有规范使用 `multi` + `Scopes:` Trailer。待 `integrations/` 演进为独立发布包集合后，再通过正式 ADR 评估是否增设专用 Scope。
- **双守卫脚本全面覆盖**：
  - `scripts/check-file-limits.mjs`：覆盖 `integrations/` 与 `assets-template/` 全部代码脚本（大小写不敏感匹配 `.mjs`/`.cjs`/`.js`/`.ts`/`.mts`/`.cts`/`.py`/`.sh`/`.ps1`），强制 ≤400 行软目标 / ≤600 物理行硬上限、禁垃圾桶文件名、禁从 `integrations/` 经相对路径（含 `import`/`require` 与反斜杠）或深包路径导入 `packages/`，同时跳过 `.venv/`、`venv/`、`__pycache__/` 等本地运行缓存；
  - `scripts/pre-push-guard.mjs`：覆盖 `integrations/` 与 `assets-template/` 全文本扩展名（含 `.toml`、`.lock`、`.base`、`.canvas`、`.cjs`、`.cfg`、`.ini`）的密钥与硬编码本机路径检查（含 JSON 双反斜杠 Windows 路径与无尾斜杠 POSIX 路径），阻断 `.env`/`.env.*`（`.env.example` 除外）、`.venv/`、`venv/`、`__pycache__/`、`.pytest_cache/`、`.mypy_cache/`、`.ruff_cache/`、`.pyc`/`.pyo`、`.obsidian/{workspace,workspace-mobile,graph}.json` 误提交，并在 `assets-template/` 实施大小写不敏感骨架白名单，**彻底阻断任何真实二进制原件或数据文件误入母仓**。

---

## 7. 拍板决策总索引（EC-01 ~ EC-07）与四阶段路线图

| 编号 | 拍板主题 | 核心锁定结论 | 承接阶段与执行卡 |
| :---: | :--- | :--- | :--- |
| **EC-01** | 开源母仓预留结构 | 保持 11 包 `packages/` DAG 不动；顶层新增 `integrations/` 与 `assets-template/`，同步更新 `palace-template/` 说明并扩展双守卫脚本与单测 | **Phase 0（`E0` · 本轮完成）** |
| **EC-02** | 公开仓脱敏与推广节奏 | 单列 Phase 4 清理 33 份既有追踪文件、泛化 `palace-template/` 并焕新公众版 `README.md`；即日起所有新建文件与改动 100% 通用脱敏 | **Phase 0 严守 · Phase 4（`E4-A` ~ `E4-B`）** |
| **EC-03** | Obsidian 补齐边界 | 锁定 4 核心插件 + `v1.15.1` 原生能力；关 3 个冲突核心插件；修 12 份模板；忽略运行态 `.obsidian/graph.json`；经 `integrations/obsidian/` 引入外部 Skills 配方 | **Phase 1（`E1-B`）** |
| **EC-04** | 宫殿精细化与 SSOT 归口 | `70-Projects/<slug>/PROJECT_STATE.md` 唯一活态 SSOT；48 篇云表快照分层治理；保留 123 篇 `auto-*` ID；活跃孤点 `<10%`、232 篇脏摘要清零、精准修 6 篇 `\n`（护 2 篇串口协议）与标签收敛 | **Phase 2（`E2-B` ~ `E2-C`）** |
| **EC-05** | 档案原件库定位与骨架 | 与宫殿兄弟并列（`${ASSETS_ROOT}`），单仓多环下按 `00-Personal/` + `20-Packs/<pack-id>/` 1:1 对称子库隔离并支持可选 `asset_root_id`；8 分区语义分层 + `manifest.yaml` SHA-256 + 入库即锁定不可变制；迁入有效桌面冷资产（排除安装包）并修全量 `local://` 与 `file:///` 断链（参见 [`ADR-0001`](adr/ADR-0001-single-repo-multi-ring.md) / [`PLAN-0004`](plans/PLAN-0004-single-repo-multi-ring.md)） | **Phase 3A（`E3-B`）· ADR-0001 扩展** |
| **EC-06** | 编目加工台与依赖标准 | L1 轻量 CPU 提取（`MarkItDown` + `pymupdf`/`pdfplumber` + `openpyxl`/`xlrd` + 泛化 CAD 解析）+ L2 宿主原生多模态 `read_file` 兜底；`Docling`/`MinerU` 作 `Optional Profile`；`uv` + `pyproject.toml`/`uv.lock` 为主力并附镜像与 `venv+pip` 回退 | **Phase 3B（`E3-C`）** |
| **EC-07** | 微内核 5 项顺带小加固 | 按所属阶段随行落地：`yaml.ts:278` Level-2 空键修复（P1）、`@pcos/anchor-ast` C# 提取器 + `branch` 锚点感知（P2）、`link-index.ts` `asset_refs_json` 盘面校验 + `ingest.ts` 中文空 ID 修复与加工台串联（P3） | **P1（`E1-A`）· P2（`E2-A`）· P3（`E3-A`）** |
