---
id: pcos-plan-0001-ecosystem-workbench
type: plan
title: PCOS 四层生态补齐、个人宫殿精细化与开源推广总计划（Phase 0 ~ Phase 4）
status: completed
updated: 2026-12-10
summary: 按 AGY 单卡防漂移风格编排 Obsidian 工作台、宫殿精细化、原件库与编目加工台及开源脱敏四阶段总计划。
tags:
  - plan
  - ecosystem
  - obsidian
  - palace-refinement
  - cataloging-workbench
  - assets-vault
  - open-source
  - anti-drift
visibility: public
editable: human-owned
---

# 0001 — PCOS 四层生态补齐、个人宫殿精细化与开源推广总计划（Phase 0 ~ Phase 4）

> **计划编号**：`PLAN-0001` · **目标里程碑**：`v1.1.0`（Phase 1–3 生态闭环 ✅）→ `v1.2.0`（Phase 4 开源推广就绪 ✅） · **当前状态**：`completed`（`Phase 0 E0 ~ Phase 4 E4-B 全线闭环` · Tag: `v1.2.0`）
> **基线 Commit**：`e974984`（`v1.0.1` + R6 加固） · **立项时间**：`2026-12-08 20:26 +08:00` · **Phase 0 动工 → 完工（含独立红队复审加固）**：`2026-12-08 20:26 +08:00` → `2026-12-08 20:52 +08:00`
> **上游概念蓝图**：[`../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md)（锁定 EC-01 ~ EC-07 全部 7 项拍板决策）
> **全局防漂移天花板**：单会话代码变更 **≤ 2,800 LOC**｜工具步数 **≤ 35 步**｜源码与脚本单文件 **≤ 600 物理行**（软目标 ≤ 400 / 单函数 ≤ 50，覆盖 `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**`）｜严格单卡单会话，零跨阶段越界改造。

---

## 1. 总控执行盘（Master Execution Dashboard · Phase 0 ~ Phase 4）

| Card | Phase | 核心交付范围 | 承接决策 / 内核加固 | 状态 | 动工 → 完工（+08:00） | Commit |
| :--- | :---: | :--- | :--- | :---: | :--- | :--- |
| [`E0`](#E0) | **Phase 0** | 生态概念蓝图、四阶段总计划、母仓预留骨架（`integrations/` + `assets-template/`）与双守卫扩展及单测 | `EC-01` · `EC-02` | ✅ Completed | `2026-12-08 20:26` → `2026-12-08 20:52` | `483bf11`, `d567f6b`, `ba7b7e0` |
| [`E1-A`](#E1-A) | **Phase 1** | 微内核前置修复：`packages/palace-fs/src/yaml.ts:278` Level-2 Map 空键接兄弟键解析崩溃 | `EC-07 (#1)` | ✅ Completed | `2026-12-09 10:55` → `2026-12-09 11:04` | `4ec2a3e` |
| [`E1-B`](#E1-B) | **Phase 1** | Obsidian 工作台补齐：4 插件 + `v1.15.1` 原生能力、关 3 冲突核心插件、修 12 份模板、忽略 `graph.json` 与 `integrations/obsidian/` 配方 | `EC-03` | ✅ Completed | `2026-12-09 11:08` → `2026-12-09 11:28` | `caeb842`（实例已同步） |
| [`E2-A`](#E2-A) | **Phase 2** | 微内核随行加固：`@pcos/anchor-ast` 补齐 C# `.cs` 提取器 + `code_anchors` 可选 `branch` 多分支锚点感知 | `EC-07 (#2, #3)` | ✅ Completed | `2026-12-09 11:40` → `2026-12-09 12:06` | `b6a229b` |
| [`E2-B`](#E2-B) | **Phase 2** | 宫殿 SSOT 归口与脏数据清零：唯一活态 `PROJECT_STATE.md`、48 篇云表快照分层、保 123 `auto-*` ID、清 232 脏摘要、精准修 6 篇 `\n` | `EC-04` | ✅ Completed | `2026-12-09 14:17` → `2026-12-09 14:47` | `实例已同步 (74efc5b)` |
| [`E2-C`](#E2-C) | **Phase 2** | 宫殿语义织网与抗熵增收口：活跃孤点 `51.3% → <10%`、清理失效双链/自环链/游离技能/Inbox、收敛 114 大写与 12 中文标签 | `EC-04` | ✅ Completed | `2026-12-09 14:56` → `2026-12-09 15:18` | `实例已同步 (79b82dd)` |
| [`E3-A`](#E3-A) | **Phase 3** | 微内核随行加固：`link-index.ts` 补 `documents.asset_refs_json` 盘面存在性校验 + `ingest.ts` 修中文名空 ID Bug 与加工台串联 | `EC-07 (#4, #5)` | ✅ Completed | `2026-12-09 15:24` → `2026-12-09 15:53` | `00411c7` |
| [`E3-B`](#E3-B) | **Phase 3A** | 不可变档案原件库定型：实例化兄弟目录 `${ASSETS_ROOT}`（8 分区 + `manifest.yaml` SHA-256）、迁入有效冷资产、清零 `local://` 与 `file:///` 断链 | `EC-05` | ✅ Completed | `2026-12-09 17:20` → `2026-12-09 17:35` | `18b1b27`（实例已同步 `7957e8e`） |
| [`E3-C`](#E3-C) | **Phase 3B** | 图书编目加工台落地：`integrations/cataloging-workbench/`（L1 轻量默认 + L2 原生多模态 + L3 Optional Profile + `uv` 工程）与旧脚本收口 | `EC-06` | ✅ Completed | `2026-12-09 18:55` → `2026-12-09 19:28` | `675ae8a`（实例已同步） |
| [`E4-A`](#E4-A) | **Phase 4** | 公开仓脱敏清洗与模板泛化：清理 33+ 份既有追踪文件个人/雇主信息、泛化 `palace-template/` 并收紧 `pre-push-guard` | `EC-02` | ✅ Completed | `2026-12-09 23:53` → `2026-12-10 00:08` | `382d3d3`, `f153069` |
| [`E4-B`](#E4-B) | **Phase 4** | 公众版 `README.md` 焕新、外部依赖一键复现指南、跨平台全新克隆冒烟与推广里程碑发布 | `EC-02` | ✅ Completed | `2026-12-10 00:17` → `2026-12-10 01:18` | `fc22eb4`, `e029afa`, `92d3141` (`v1.2.0`) |

---

## 2. 背景与问题清单（Why）

PCOS `v1.0.1` 已完成认知微内核与存量资产向个人主宫殿（`${PALACE_ROOT}`）的底座迁移（见 [`../09-REMEDIATION-AND-MIGRATION-PLAN.md`](../09-REMEDIATION-AND-MIGRATION-PLAN.md)），但从「内核可用」到「人类每日顺手 + 资料精细化加工 + 可公开推广的完整系统」，存在 5 类结构性缺口与 5 项微内核边角缺陷：

| 编号 | 缺口 / 缺陷现象 | 根本原因（Root Cause） | 严重级别 | 承接卡片 |
| :---: | :--- | :--- | :---: | :---: |
| `G-01` | Obsidian 工作台未收敛：12 份模板存在中文标题空 ID / Templater 变量 Bug；核心插件与社区插件并存冲突；缩放图谱改动 `.obsidian/graph.json` 触发 `obsidian-git` 噪音提交 | 迁移期仅补齐了 Core 6 骨架，未建立标准化工作台预设与外部 Skills 安装配方 | `P1` | `E1-B` |
| `G-02` | 个人宫殿内部文档精细度不足：外部 `handoffs/` 与宫殿 `70-Projects/` 存在活态状态双脑裂；48 篇云表快照缺分层与导读；232 篇脏摘要、6 篇真字面量 `\n`、活跃孤点 `51.3%`、114 大写 / 12 中文标签及零散失效链未收口 | 历史多源导入以“零丢失迁入”为首要目标，尚未执行精细化语义织网与质量清零 | `P1` | `E2-B`, `E2-C` |
| `G-03` | 档案原件库缺固定目录与不可变契约，桌面冷资产分散且存在 `local://` 断链与裸 `file:///` 引用 | 原件存放未统一落点为兄弟 `${ASSETS_ROOT}` 8 语义分区及 `manifest.yaml` SHA-256 台账 | `P1` | `E3-B` |
| `G-04` | 缺独立、可复现的图书编目加工台流程，旧提取/同步脚本散落且缺无独立 GPU 环境的开源依赖标准 | 重型解析工具不宜进入零依赖微内核，尚未在母仓建立 `integrations/cataloging-workbench/` | `P1` | `E3-C` |
| `G-05` | 母仓历史追踪文件（33 份）与 `palace-template/` 仍保留早期个人/雇主示例痕迹，根 `README.md` 仍停留在 Phase 1 叙事 | 早期自顶向下立项以真实资产作基线实证，尚未执行面向公开推广的全仓脱敏与门面焕新 | `P1` | `E4-A`, `E4-B` |
| `K-01` | `packages/palace-fs/src/yaml.ts:278` 解析 Level-2 Map 空键接同级兄弟键时误报 `Map depth > 2` 崩溃 | 条件 `if (!next \|\| next.indent < line.indent)` 漏判 `next.indent === line.indent && !next.text.startsWith('-')` 的同级兄弟键（注意须保留同缩进 `- item` 列表兼容） | `P0` | `E1-A` |
| `K-02` | `@pcos/anchor-ast` 尚未覆盖 C#（`.cs`）源码符号提取 | `defaultExtractorRegistry` 当前仅注册 C/C++、TS/JS、Python、Rust 4 类提取器 | `P2` | `E2-A` |
| `K-03` | `code_anchors` 缺可选 `branch` 字段，多分支仓库切换时无法提示分支上下文 | `core-frontmatter.schema.json` 与验鲜器尚未定义可选 `branch` 感知逻辑 | `P2` | `E2-A` |
| `K-04` | `packages/curator/src/link-index.ts` 仅扫描 `edges` 表，未校验 `documents.asset_refs_json` 中的 `local://` 原件是否存在于盘面 | `findBrokenLinksWithIndex` 遗漏 Frontmatter `asset_refs` 盘面存在性审计通道 | `P1` | `E3-A` |
| `K-05` | `packages/cli/src/commands/ingest.ts:32-38` 对纯中文文件名清洗非 ASCII 字符后产生空 `id`（`""`）导致 Core 6 拒收，且未预留加工台串联参数 | `basename.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')` 缺少稳定哈希/时间戳非空回退 | `P1` | `E3-A` |

---

## 3. 架构定位、Scope 兼容性与 Non-Goals

### 3.1 不可违反的架构不变量
1. **11 包 DAG 冻结不变**：`packages/*` 严格维持 5 层 29 边有向无环图与零三方运行时 npm 依赖；外围工具与 Python/Obsidian 生态全部隔离在顶层 `integrations/` 与 `assets-template/`。
2. **Canonical Scopes 零破坏兼容**：继续沿用 `.gitmessage` 冻结的 15 个 Canonical Scopes，不擅自修改 commit 校验器枚举：
   - `integrations/**` 的工具代码、配方、配置与测试提交归属 `tooling`；纯概念/说明文档归属 `docs`；
   - `assets-template/**` 的模板骨架与清单契约归属 `palace`；纯说明文档归属 `docs`；
   - 跨 2 个及以上 Scope 的逻辑变更使用 `multi` + `Scopes:` Trailer；待 `integrations/` 演进为独立发行子系统后再通过正式 ADR 评估是否扩展 Scope。
3. **新文档与预留位 100% 脱敏**：自 Phase 0 起，所有新建文档、预留目录、脚本与测试严禁写入个人本机绝对路径、雇主名、旧知识库代号、具体机型/客户名或私有业务仓名。
4. **物理分库与可逆底线**：`.pcos/palace.db` 与 `.pcos/telemetry.db` 保持物理隔离；任何批量迁移、改写或退役操作先 dry-run 并保留快照或 Git 基线回滚点。

### 3.2 Explicit Non-Goals 与历史门禁保护
- **M6 旧源目录清理保持只读未删**：[`../09-REMEDIATION-AND-MIGRATION-PLAN.md`](../09-REMEDIATION-AND-MIGRATION-PLAN.md) §4.1 所列历史旧目录在 Phase 0–4 全程继续保持只读未删，独立等待用户人工终审签字后再决定清理，严禁在任何执行卡中顺手删除。
- **不自建重型 WebUI**：继续坚持 `Q10-A`，所有人类浏览/编辑/看板全面依托 Obsidian 原生与 4 款核心插件。
- **不强绑 GPU / 重型推理框架**：加工台默认路径面向无独立 CUDA GPU 的桌面机运行；`Docling`/`MinerU` 仅作可选扩展 Profile 预留。
- **Phase 0 不抢跑后续业务改造**：本轮仅完成蓝图、总计划、预留骨架与双守卫扩展，不修改个人主宫殿实例，不提前修改 `packages/*/src/**`，不抢跑 Phase 4 重写根 `README.md`。

---

## 4. 分阶段 AGY 单卡执行计划（Execution Cards）

### 执行纪律（所有卡片通用）
1. **单卡单会话**：每张卡独立会话按序执行，完工后同步更新本文件顶部总控盘、§5 执行日志与本地热交接单 `PROJECT_STATE.md`（≤120 行）指向下一张卡。
2. **先测试后合入**：凡涉及 `packages/*/src/**`、`schemas/**`、`scripts/**` 或 `integrations/**` 的卡片，必须先补齐回归单元测试并跑通全套本地门禁（`build` / `typecheck` / `test` / `check:limits` / `check:guard` / `check:commits`）。

---

<a id="E0"></a>
### E0（Phase 0 · 已完成）
**四层生态概念蓝图、四阶段总计划书、母仓预留骨架与双守卫扩展**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 0 | ✅ Completed | `multi` (`tooling`, `palace`, `docs`), `docs`, `tooling` | `1,160+ / 56-`（含单测与复审加固） | ≤35 | `483bf11`, `d567f6b`, `ba7b7e0` |

- **交付范围**：落地 [`../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) 并登记于 [`../README.md`](../README.md)；落地本计划书并登记于 [`README.md`](README.md)；创建母仓预留骨架 [`../../integrations/README.md`](../../integrations/README.md)、[`../../integrations/obsidian/README.md`](../../integrations/obsidian/README.md)、[`../../integrations/cataloging-workbench/README.md`](../../integrations/cataloging-workbench/README.md)、[`../../assets-template/README.md`](../../assets-template/README.md)；同步 [`../../palace-template/README.md`](../../palace-template/README.md) 与根 [`../../README.md`](../../README.md) 目录树最小索引；扩展 `scripts/check-file-limits.mjs` 与 `scripts/pre-push-guard.mjs` 覆盖新增目录并补齐 `tests/tooling/ecosystem-guards.test.mjs`。
- **防漂移天花板**：LOC ≤ 2,800｜单文件 ≤ 600 行｜工具步数 ≤ 35 步｜零触碰个人主宫殿与 `packages/*/src/**`。
- **退出门禁**：`npm.cmd run build`、`typecheck`、`test`、`check:limits`、`check:guard`、`check:commits` 与远端 GitHub Actions CI 5/5 全绿；新文件 100% 通用脱敏、纯 LF、零断链。

---

### Phase 1：微内核前置修复与 Obsidian 工作台标准化（`E1-A` ~ `E1-B`）

<a id="E1-A"></a>
### E1-A
**微内核前置修复：`packages/palace-fs/src/yaml.ts:278` Level-2 空键解析崩溃**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 1 | ✅ Completed | `palace` | `141+ / 1-` | ≤ 15 | `4ec2a3e` |

- **交付范围与精准动作**：将 `packages/palace-fs/src/yaml.ts:278` 处 `if (!next || next.indent < line.indent)` 修正为 `if (!next || next.indent < line.indent || (next.indent === line.indent && !next.text.startsWith('-')))`，使 Level-2 Map 空值键后紧跟同缩进兄弟键时正确解析为 `null` 而非误报 `Map depth > 2`，同时严格保护 Level-2 PyYAML 同缩进块序列（如 `tags:\n- one`）不发生回归；在 `packages/palace-fs/tests/yaml.test.ts` 补齐 Level-2 空键接兄弟键、Level-2 空键接缩进列表、Level-2 空键接同缩进 PyYAML 列表、真 Level-3 嵌套仍拦截与 stringify 往返 5 类回归单测。
- **读写白名单**：
  - 启动读：`docs/plans/0001-ecosystem-workbench-master-plan.md`（`#E1-A`）、`packages/palace-fs/src/yaml.ts`、`packages/palace-fs/tests/yaml.test.ts`。
  - 允许写：`packages/palace-fs/src/yaml.ts`、`packages/palace-fs/tests/yaml.test.ts`、本计划书台账。
- **防漂移天花板**：LOC ≤ 150｜单文件 ≤ 400 行｜工具步数 ≤ 15 步｜绝不放宽真正的 3 层嵌套禁止不变量。
- **量化退出门禁**：新增 5 类单测全绿；`build` / `typecheck` / `test` / `check:limits` / `check:guard` / `check:commits` 100% 通过。
- **依赖与回滚**：无前置阻塞；回滚仅需 `git revert <sha>`。

---

<a id="E1-B"></a>
### E1-B
**Obsidian 工作台补齐、12 份模板修复与 `integrations/obsidian/` 可复用配方落地**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 1 | ✅ Completed | `multi` (`tooling`, `palace`, `docs`) + `${PALACE_ROOT}` 实例 | `1,120+ / 29-`（母仓） | ≤ 35 | `caeb842`（实例已同步） |

- **交付范围与精准动作**：
  1. 在母仓 `integrations/obsidian/` 落地标准预设（`presets/`、`css-snippets/`、`bases/`、`skills-manifest.json` 与幂等初始化脚本 `scripts/`，脚本 ≤600 行）：锁定 4 款核心社区插件（`dataview`、`obsidian-git`、`omnisearch`、`templater-obsidian`），启用 Obsidian `v1.15.1` 原生能力（`Bases` `.base`、`Canvas` `.canvas`、`Properties`、`Bookmarks`、`CSS Snippets`），显式关闭 3 款冲突核心插件（`templates`、`sync`、`daily-notes`）；
  2. 落地外部 Obsidian Skills（`obsidianmd/obsidian-skills`、`axton-obsidian-visual-skills`、`obsidian-plugin-skills`）声明式一键安装脚本（支持 `--dry-run` 与版本锁定）；
  3. 更新 `palace-template/.gitignore` 与 `${PALACE_ROOT}/.gitignore` 显式忽略运行态 `.obsidian/graph.json`（连同 `workspace.json` / `workspace-mobile.json`），通过初始化脚本将图谱宫区配色预设下发至目标宫殿；
  4. 统一修复 `${PALACE_ROOT}/95-Templates/` 全部 **12 份模板**（修复中文标题生成空 ID 及 Templater 变量传递 Bug），并把通用核心模板沉淀回 `palace-template/95-Templates/`。
- **读写白名单**：
  - 启动读：`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`（§3）、`docs/plans/0001-ecosystem-workbench-master-plan.md`（`#E1-B`）、`integrations/obsidian/README.md`、`palace-template/.gitignore`、`${PALACE_ROOT}/95-Templates/**`、`${PALACE_ROOT}/.obsidian/*.json`。
  - 允许写：`integrations/obsidian/**`、`palace-template/.gitignore`、`palace-template/95-Templates/**`、`tests/tooling/**`、`${PALACE_ROOT}/.gitignore`、`${PALACE_ROOT}/.obsidian/**`、`${PALACE_ROOT}/95-Templates/**`、`${PALACE_ROOT}/00-Atlas/**`（仅新增 `.base`/`.canvas` 视图）。
- **防漂移天花板**：母仓 LOC ≤ 1,200｜单文件 ≤ 600 行｜工具步数 ≤ 35 步｜不触碰 `packages/*/src/**` 与宫殿既有正文笔记。
- **量化退出门禁**：12/12 模板经中文标题实例化测试全部生成合法非空 Core 6 ID 且零 Templater 残留占位符；冲突核心插件 3/3 确认关闭；`git status` 在缩放图谱后对 `.obsidian/graph.json` 呈零变更噪音；母仓 `check:limits`、`check:guard`、`test` 全绿；外部 Skills 配方 `--dry-run` 与实盘安装验证通过。
- **依赖与回滚**：依赖 `E1-A`；母仓可 `git revert`，宫殿可基于提交前基线回滚 `.obsidian/` 与 `95-Templates/`。

---

### Phase 2：微内核多语言/分支锚点加固与个人宫殿精细化治理（`E2-A` ~ `E2-C`）

<a id="E2-A"></a>
### E2-A
**微内核随行加固：`@pcos/anchor-ast` 补齐 C# `.cs` 提取器与 `code_anchors` 可选 `branch` 感知**

| Phase | Status | Scope | Target LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 2 | ✅ Completed | `multi` (`contracts`, `ast`, `curator`) | `839+ / 47-` | ≤ 30 | `b6a229b` |

- **交付范围与精准动作**：
  1. 在 `packages/anchor-ast/src/` 新增独立 `extract-csharp.ts`（≤ 400 行，支持 `namespace`/`class`/`struct`/`record`/`interface`/`enum`/方法/属性/特性与 `/* */`、`//`、`@""` 词法掩码），更新 `LanguageId` 并注册至 `defaultExtractorRegistry`；
  2. 在 `schemas/core-frontmatter.schema.json`、`packages/contracts`、`packages/anchor-ast` 与 `packages/curator` 为 `code_anchors[]` 增设可选字段 `branch?: string`（严格向后兼容，无 `branch` 字段行为不变；存在 `branch` 且当前工作区分支不一致时输出结构化分支差异提示，避免误判为源码内容损坏）；
  3. 补齐 C# 提取、词法掩码、重定位与 `branch` 感知全套单测。
- **读写白名单**：
  - 启动读：`schemas/core-frontmatter.schema.json`、`packages/contracts/src/**`、`packages/anchor-ast/src/{types,lexical-mask,symbol-registry,freshness-verifier}.ts`、`packages/curator/src/**`（锚点调用点）。
  - 允许写：`schemas/core-frontmatter.schema.json`、`packages/contracts/{src,tests}/**`、`packages/anchor-ast/{src,tests}/**`、`packages/curator/{src,tests}/**`。
- **防漂移天花板**：LOC ≤ 900｜严格维持 11 包 DAG（`@pcos/anchor-ast` 仅依赖 `@pcos/contracts`）｜单文件 ≤ 600 行｜工具步数 ≤ 30 步。
- **量化退出门禁**：C# 常见声明与注释干扰回归测试 100% 通过；旧无 `branch` 锚点 100% 零破坏兼容；跨分支 `branch` 不匹配提示单测通过；全仓 `build` / `typecheck` / `test` / `check:limits` / `check:guard` 全绿。
- **依赖与回滚**：无硬前置；回滚 `git revert`。

---

<a id="E2-B"></a>
### E2-B
**个人宫殿 SSOT 归口、48 篇云表快照分层治理与脏数据清零**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 2 | ✅ Completed | `${PALACE_ROOT}` 实例 + 外部交接指针收口 | 数据治理（零内核改码） | ≤ 35 | `实例已同步 (74efc5b)` |

- **交付范围与精准动作**：
  1. **活态 SSOT 归口**：将活跃项目的唯一活态状态收口至 `${PALACE_ROOT}/70-Projects/<slug>/PROJECT_STATE.md`，外部 `handoffs/` 目录降级为轻量只读指针或单向引导，终结双脑裂；
  2. **48 篇外部云表原始快照分层治理**：逐篇核定版本线——权威最新版保留 `editable: generated` 并补齐干净 `summary` 与导读卡；历史旧版统一置 `status: superseded`（填 `supersedes` 链）或归入 `99-Archive/`，同步刷新所属导航页入链；
  3. **ID 稳定红线**：完整保留既有 **123 篇历史 `auto-*` ID**，严禁为追求命名美观批量改 ID 导致历史双链和外部引用失效；
  4. **脏摘要清零与字面量 `\n` 精准修复**：清理全部 **232 篇脏摘要**（替换为高信息密度 ≤120 字摘要）；精准修复 **6 篇含真字面量 `\n` 损坏排版的文档**，并严格白名单保护 **2 篇合法串口协议转义文档**零误改。
- **读写白名单**：
  - 启动读：`${PALACE_ROOT}` 体检报告（dry-run 扫描清单）、`70-Projects/**`、云表快照所在目录与外部 `handoffs/`。
  - 允许写：`${PALACE_ROOT}` 目标文档（先生成 dry-run 清单与本地备份快照，确认后分批提交）及外部 `handoffs/` 轻量指针。
- **防漂移天花板**：单批治理前必出 dry-run 统计表｜严禁改写 123 篇历史 `auto-*` ID｜严禁触碰 2 篇串口协议白名单文档｜严禁删旧源目录（M6）。
- **量化退出门禁**：外部 `handoffs/` 与 `70-Projects/` 零并行双写；48/48 云表快照完成权威/旧版分层与导航更新；脏摘要数 `232 → 0`；真字面量 `\n` 异常 `6 → 0` 且 2 篇串口协议文档 SHA-256 零变动；123 篇 `auto-*` ID 保留率 `100%`；`pcos doctor` 0 新增断链/解析错。
- **依赖与回滚**：建议在 `E1-B` 后执行；回滚通过 `${PALACE_ROOT}` Git 基线 `git revert`。

---

<a id="E2-C"></a>
### E2-C
**个人宫殿语义织网（孤点 `<10%`）、失效链/游离项清理与标签收敛**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 2 | ✅ Completed | `${PALACE_ROOT}` 实例治理 | 数据治理（零内核改码） | ≤ 35 | `实例已同步 (79b82dd)` |

- **交付范围与精准动作**：
  1. **语义织网降孤点**：通过补充主题 MOC 入链、跨卡 `links` 与正文语义双链，将活跃文档孤点率从 **`51.3%` 降至 `< 10%`**；
  2. **结构卫生清理**：清理全部失效附件双链、自环链（文档链接自身）、游离未登记技能与 `05-Inbox/` 待分诊积压卡片；
  3. **标签词表收敛**：规范化 **114 个大写标签**（统一小写 kebab-case 规范）并收敛/映射 **12 个中文标签**，同步产出标签词表规范卡入 `00-Atlas/`。
- **读写白名单**：
  - 启动读：`${PALACE_ROOT}` 图谱统计、标签统计、`00-Atlas/**`、`05-Inbox/**`、`80-Domains/**`、`90-Capabilities/**`。
  - 允许写：`${PALACE_ROOT}` 活跃 Markdown 文档 Frontmatter / MOC 入链 / 清理待分诊卡片。
- **防漂移天花板**：仅做语义织网与元数据清洗，不改动技术事实正文｜不修改 123 篇 `auto-*` ID｜不删除原件或历史归档。
- **量化退出门禁**：活跃孤点率 `< 10%`；自环链 `= 0`；失效内部文档双链 `= 0`；游离技能 `= 0`；待分诊 Inbox 积压 `= 0`；大写标签 `114 → 0`、非规范中文标签 `12 → 0`；`pcos doctor` 保持满分且 `pcos_search` 核心回归 100% 命中。
- **依赖与回滚**：依赖 `E2-B`；回滚通过 `${PALACE_ROOT}` Git 提交回退。

---

### Phase 3：原件库定型、图书编目加工台落地与微内核随行加固（`E3-A` ~ `E3-C`）

<a id="E3-A"></a>
### E3-A
**微内核随行加固：`asset_refs_json` 盘面存在性校验与 `pcos ingest` 中文 ID 修复**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 3 | ✅ Completed | `multi` (`curator`, `cli`) | `295+ / 61-`（含单测） | ≤ 25 | `00411c7` |

- **交付范围与精准动作**：
  1. 在 `packages/curator/src/link-index.ts` 扩展断链扫描，读取 `documents.asset_refs_json`，逐条校验 `local://${ASSETS_ROOT}/...`（及其他本地绑定 scheme）是否在磁盘真实存在，缺失项作为可定位断链输出至 `pcos doctor`（保持 `ro` 卷计分隔离规则不变）；
  2. 修复 `packages/cli/src/commands/ingest.ts:32-38` 纯中文/非 ASCII 文件名生成空 `id` 的 Bug（为无 ASCII 词干的文件提供稳定 `doc-<yyyyMMdd>-<short-sha>` 回退，并支持显式 `--id` 与 `--asset-ref` 参数以便加工台标准化串联）；
  3. 补齐 `packages/curator/tests/` 与 `packages/cli/tests/` 对应回归单测。
- **读写白名单**：
  - 启动读：`packages/curator/src/{link-index,audits}.ts`、`packages/index-engine/src/db.ts`、`packages/cli/src/commands/ingest.ts` 及对应单测。
  - 允许写：`packages/curator/{src,tests}/**`、`packages/cli/{src,tests}/**`。
- **防漂移天花板**：LOC ≤ 450｜不改变 11 包 DAG 邻接关系｜单文件 ≤ 600 行｜工具步数 ≤ 25 步。
- **量化退出门禁**：缺失 `local://${ASSETS_ROOT}/...` 的文档可被 `pcos doctor` 100% 精准检出；纯中文文件名 `pcos ingest` 100% 生成合法非空 Core 6 `id`；全仓 `build` / `typecheck` / `test` / `check:limits` / `check:guard` 全绿。
- **依赖与回滚**：无硬前置；回滚 `git revert`。

---

<a id="E3-B"></a>
### E3-B
**Phase 3A · 不可变档案原件库（`${ASSETS_ROOT}`）落地、冷资产迁入与断链清零**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 3A | ✅ Completed | `multi` (`palace`, `tooling`, `docs`) + `${ASSETS_ROOT}` & `${PALACE_ROOT}` 实例 | `451+ / 1-`（母仓） | ≤ 35 | `18b1b27`（实例已同步 `7957e8e`） |

- **交付范围与精准动作**：
  1. 在母仓 `assets-template/` 补齐可复用骨架配置（`.gitignore`、空白 `manifest.yaml` 契约与目录初始化说明，严格零真实原件）；
  2. 在本机与 `${PALACE_ROOT}` 兄弟并列位置实例化 `${ASSETS_ROOT}` 8 分区语义目录（`00-Intake/`、`10-Documents/`、`20-Datasheets/`、`30-Hardware-CAD/`、`40-Deliverables-Releases/`、`50-Lab-Waveforms/`、`60-Media/`、`90-Archive/`）并绑定至 `.pcos/local.yaml`；
  3. 盘点有效桌面冷资产（含实验室波形与交付材料，**明确排除编译器/IDE 安装包与临时缓存**），先输出 dry-run 迁移清单，经确认后以复制校验方式入库锁定并写入 `manifest.yaml`（记录 SHA-256、字节数、来源与入库时间）；
  4. 全面修复 `${PALACE_ROOT}` 全部失效 `local://` 断链与裸 `file:///` 引用，利用 `E3-A` 上线的 `asset_refs_json` 盘面存在性校验实现 0 断链闭环。
- **读写白名单**：
  - 启动读：`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`（§5）、`assets-template/README.md`、`${PALACE_ROOT}` 断链报告。
  - 允许写：`assets-template/**`（仅纯文本骨架）、`${ASSETS_ROOT}/**`、`${PALACE_ROOT}/.pcos/local.yaml`、`${PALACE_ROOT}` 含断链文档。
- **防漂移天花板**：母仓 `assets-template/` 保持 0 真实原件（经 `pre-push-guard` 强制阻断）｜桌面源目录迁入阶段采用先复制校验后核对，严禁未经确认删除源目录。
- **量化退出门禁**：`${ASSETS_ROOT}` 8 分区 + `manifest.yaml` SHA-256 全量校验通过；排除清单（安装包）0 误入；`pcos doctor` 在 `E3-A` 新校验加持下 `local://` 断链数 `= 0`、裸 `file:///` 引用数 `= 0`；母仓 `check:guard` 全绿。
- **依赖与回滚**：依赖 `E3-A`；`${PALACE_ROOT}` 引用可 Git 回滚，`${ASSETS_ROOT}` 迁移采用只复制不破坏源件策略保证 100% 可逆。

---

<a id="E3-C"></a>
### E3-C
**Phase 3B · 图书编目加工台落地（`integrations/cataloging-workbench/`）与开源依赖封装**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 3B | ✅ Completed | `multi` (`tooling`, `docs`) + `${PALACE_ROOT}` 旧脚本归档 | `1,673+ / 43-`（手写源码与测试，另含生成 `uv.lock` `4,021L / 615,714B`） | ≤ 35 | `675ae8a` |

- **交付范围与精准动作**：
  1. 在母仓 `integrations/cataloging-workbench/` 建立基于 **`uv` + `pyproject.toml` + `uv.lock`** 的标准 Python 工程（文档同步提供国内镜像环境变量与 `python -m venv + pip` 回退指引）；
  2. 实现 **L1 轻量默认提取层**（`MarkItDown` + `pymupdf` / `pdfplumber` + `openpyxl` / `xlrd` + 泛化 Altium 硬件文本解析器）与置信度检测（扫描件/复杂版面自动标记转交 **L2 AI 宿主原生多模态 `read_file` 兜底**），并在 `pyproject.toml` 预留 `heavy-ocr`（`Docling`/`MinerU`）作为开源仓 `Optional Profile`；
  3. 落地端到端流水线脚本（每文件 ≤ 600 行，无垃圾桶文件名）：`00-Intake/` 扫描 → L1 提取 / L2 路由 → 不可变落库写 `${ASSETS_ROOT}/manifest.yaml` SHA-256 → 生成 Core 6 草稿卡片 → 调用 `pcos ingest`（`E3-A`）输出 4 行编目单完成上架；
  4. 归档 `${PALACE_ROOT}` 中已被加工台替代的旧域内提取/同步脚本至 `99-Archive/`，仅按需保留私有云文档增量同步脚本。
- **读写白名单**：
  - 启动读：`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`（§4）、`integrations/cataloging-workbench/README.md`、`assets-template/README.md`、`packages/cli/src/commands/ingest.ts`。
  - 允许写：`integrations/cataloging-workbench/**`、`tests/tooling/**`、`${PALACE_ROOT}/90-Capabilities/**`（旧脚本归档迁移至 `99-Archive/`）。
- **防漂移天花板**：LOC ≤ 2,200｜每个 `.py`/`.mjs` 源码文件 ≤ 600 物理行｜严禁提交 `.venv/` / `__pycache__/`｜零触碰 `packages/*/src/**`。
- **量化退出门禁**：`uv sync` 与 `venv + pip` 双路径安装指南验证可执行；针对样本 PDF、XLSX、文本型硬件文件完成端到端编目演练（`00-Intake/` → `${ASSETS_ROOT}` 锁定 + `manifest.yaml` SHA-256 → `pcos ingest` 4 行编目单 → `pcos_search` 命中 + `pcos doctor` 0 断链）；加工台单元测试全绿；母仓 `check:limits`、`check:guard`、`test` 全绿。
- **依赖与回滚**：依赖 `E3-A` 与 `E3-B`；母仓可 `git revert`，宫殿旧脚本仅归档不删可随时恢复。

---

### Phase 4：开源推广前全仓脱敏清洗与公众版 `README.md` 焕新（`E4-A` ~ `E4-B`）

<a id="E4-A"></a>
### E4-A
**既有 33 份追踪文件脱敏清洗、`palace-template/` 泛化与守卫收紧**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 4 | ✅ Completed | `multi` (`docs`, `palace`, `tooling`, `kits`, `gatekeeper`) | `530+ / 355-` + `68+ / 10-`（`<= 963 LOC`, `3` 测试重命名） | ≤ 35 | `382d3d3`, `f153069` |

- **交付范围与精准动作**：
  1. 逐一审计并清洗母仓既有的 **33 份历史追踪文件**，彻底移除个人本机绝对路径、雇主名、旧知识库专有代号、具体机型/客户名与私有仓库名称（保持既有测试断言与技术事实语义不失真）；
  2. 彻底泛化 `palace-template/`（含 `palace.yaml` 示例挂载槽位与通用 Schema Adapter 命名，同时保持既有测试套件全量通过）；
  3. 收紧 `scripts/pre-push-guard.mjs` 将硬编码本机路径扫描覆盖扩展至全仓文档与模板（消除例外白名单），防止未来提交发生隐私回潮。
- **读写白名单**：
  - 启动读：全仓脱敏审计清单（33 份目标文件）、`palace-template/**`、`scripts/pre-push-guard.mjs`、`tests/**`。
  - 允许写：审计命中的 33 份追踪文件、`palace-template/**`、`scripts/pre-push-guard.mjs`、`tests/**`。
- **防漂移天花板**：LOC ≤ 1,500｜严禁削弱任何既有测试用例｜不改动微内核业务行为｜工具步数 ≤ 35 步。
- **量化退出门禁**：全仓敏感词与硬编码路径审计扫描结果 `= 0`；`build` / `typecheck` / `test` / `check:limits` / `check:guard` / `check:commits` 100% 通过。
- **依赖与回滚**：建议在 Phase 1–3 稳定后执行；回滚通过 `git revert`。

---

<a id="E4-B"></a>
### E4-B
**公众版 `README.md` 焕新、外部依赖复现指南与开源推广就绪验收**

| Phase | Status | Scope | Actual LOC | Tool Steps | Commit |
| :--- | :---: | :--- | :---: | :---: | :--- |
| Phase 4 | ✅ Completed | `multi` (`docs`, `tooling`) + 版本锁步 (`1.2.0`) | `226+ / 84-`（门面）+ `70+ / 31-`（守卫与锁步） | ≤ 25 | `fc22eb4`, `e029afa`, `92d3141` |

- **交付范围与精准动作**：
  1. 全面升级根目录 `README.md` 为面向开源社区的旗舰门面：展示四层生态全景架构图、5 分钟 Quickstart（`pcos init` + `integrations/obsidian/` + `assets-template/` + `integrations/cataloging-workbench/`）、外部依赖分层说明、CI 徽章与贡献指南入口；
  2. 在干净临时目录执行跨平台（Windows + Linux）全新克隆端到端冒烟验证（安装 → 构建 → 测试 → 初始化示例宫殿与原件库 → 加工台自检）；
  3. 核验开源许可证与仓库元数据，收口本计划书状态并签发推广里程碑 Annotated Tag（`v1.2.0`）。
- **读写白名单**：
  - 启动读：`README.md`、`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`、`integrations/**/README.md`、`assets-template/README.md`。
  - 允许写：`README.md`、`docs/README.md`、`docs/plans/0001-ecosystem-workbench-master-plan.md`、`docs/plans/README.md`（及必要的开源基础文件如 `LICENSE` / `CONTRIBUTING.md`）。
- **防漂移天花板**：LOC ≤ 800｜100% 通用脱敏｜所有文档链接与命令实测可跑｜工具步数 ≤ 25 步。
- **量化退出门禁**：全仓 Markdown 0 断链；双平台 CI 全绿；全新克隆冒烟 100% 通过；用户人工终审签字后放行公开推广。
- **依赖与回滚**：依赖 `E4-A`；回滚通过 `git revert`。

---

## 5. 执行日志与提交台账（Traceability Ledger）

| 阶段 / 卡片 | 动工时间（+08:00） | 完工时间（+08:00） | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :---: | :--- | :--- |
| **Phase 0 · `E0` (Part 1)** | `2026-12-08 20:26` | `2026-12-08 20:36` | `483bf11` | `feat(multi)` (`tooling`, `palace`, `docs`) · Tier 2 | 落盘 `integrations/`、`assets-template/`、同步 `palace-template/README.md` 与根 `README.md` 目录树、扩展双守卫与 `tests/tooling/ecosystem-guards.test.mjs`（`514+ / 20-`）；`build`/`typecheck` 0 错，`test` 131+38 PASS（0 fail），`check:limits`/`check:guard` PASS |
| **Phase 0 · `E0` (Part 2)** | `2026-12-08 20:36` | `2026-12-08 20:38` | `d567f6b` | `docs(docs)` · Tier 1 | 落盘 `docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`、本计划书并更新 `docs/README.md` 与 `docs/plans/README.md`（`555+ / 3-`）；GitHub Actions CI Run `48061916107` 双平台 5/5 全绿 |
| **Phase 0 · `E0` (Part 3 · Review Hardening)** | `2026-12-08 20:42` | `2026-12-08 20:52` | `ba7b7e0` + 本次文档修订 | `fix(tooling)` + `docs(multi)` | 独立复审堵住双守卫 13 项绕过向量（JSON 双反斜杠 Windows 路径、无尾斜杠 POSIX 路径、`uv.lock`/`.env`/`venv`/Python 缓存/`.pyc`、大小写绕过、`require()` 与反斜杠导入，`.gitignore` 同步），修正蓝图 11 包名遗漏与 `E1-A` PyYAML 同缩进列表防回归条件，全量单测与双平台 CI 复验全绿 |
| **Phase 1 · `E1-A`** | `2026-12-09 10:55` | `2026-12-09 11:04` | `4ec2a3e` | `fix(palace)` · Tier 1 | 修复 `packages/palace-fs/src/yaml.ts:278` Level-2 空键接同缩进兄弟键误报 `Map depth > 2` 崩溃并严格保留同缩进块序列兼容，补齐 5 类回归单测（`141+ / 1-`）；`build`/`typecheck` 0 错、`test` 136+38 PASS（0 fail，3 可选 live fixture 跳过）、`check:limits`/`check:guard`/`check:commits` 全绿 |
| **Phase 1 · `E1-B`** | `2026-12-09 11:08` | `2026-12-09 11:28` | `caeb842` | `feat(multi)` (`tooling`, `palace`, `docs`) · Tier 2 | 落地 `integrations/obsidian/` 预设、CSS Snippet、`.base`/`.canvas`、3 技能包 SHA 锁清单与幂等脚本，同步 `palace-template/.gitignore` 与 8 份核心模板并修复 `${PALACE_ROOT}` 12/12 模板与冲突核心插件（`1,120+ / 29-`）；12 项 Skills 实盘物理安装、`.obsidian/graph.json` 零噪音、`test` 140+38 PASS（0 fail）及全仓守卫全绿 |
| **Phase 2 · `E2-A`** | `2026-12-09 11:40` | `2026-12-09 12:06` | `b6a229b` | `feat(multi)` (`contracts`, `ast`, `curator`) · Tier 2 | 在 `@pcos/anchor-ast` 新增 `extract-csharp.ts`（251L）并补齐 `@"..."`/`$@"..."`/`"""..."""` 词法掩码、`where T : struct` 括号修复、`#if false` 屏蔽与多段 `.` 符号定位；在 `core-frontmatter.schema.json`、`@pcos/contracts`、`@pcos/anchor-ast`、`@pcos/curator` 落地可选 `code_anchors[].branch` 多分支感知并隔离健康度扣分（`839+ / 47-`）；全仓 `build`/`typecheck`/`test`（146+38 PASS，0 fail，3 可选 live fixture 跳过）/`check:limits`/`check:guard` 全绿 |
| **Phase 2 · `E2-B`** | `2026-12-09 14:17` | `2026-12-09 14:47` | `实例已同步 (74efc5b)` | `docs(docs)`（母仓台账）+ `${PALACE_ROOT}` 实例治理 | 零内核改码；6 份外部 `handoffs/` 降级为轻量只读指针（≤10L），5 份活跃 `70-Projects/<slug>/PROJECT_STATE.md` 收口（≤43L）并归档 5 份历史交接至 `99-Archive/legacy-handoffs/`；48/48 云表快照完成权威/旧版分层（46 `active` + 2 `superseded`）与 `supersedes` 串联及导航更新；123/123 `auto-*` ID 100% 保留；232+1 篇基线脏/极短摘要及 2 篇额外 `file:///` 摘要全清（0 残留）；6/6 真字面量 `\n`（19 处）修复且 2 篇串口协议白名单文档正文 SHA-256 与 `\n\r` 零变动；全宫 508/508 非模板笔记 Core 6 校验通过，`pcos doctor` `broken_links=0` / `duplicate_pairs=0` / `summary_over_120_count=0` |
| **Phase 2 · `E2-C`** | `2026-12-09 14:56` | `2026-12-09 15:18` | `实例已同步 (79b82dd)` | `docs(docs)`（母仓台账）+ `${PALACE_ROOT}` 实例治理 | 零内核改码；通过总控首页、宫区 README、领域总控与 6 份项目记忆 MOC 织网将活跃孤点从 `53.29%` 降至 `0%`（`0/449`）；清理 1 处自环链、8 条失效附件双链、1 处游离技能归位与 1 篇 `05-Inbox/` 待分诊积压（`0` 残留）；81 篇笔记 114 个大写标签与 12 个中文标签 100% 收敛为小写 kebab-case（含 1 处未加引号数字标签加引号），并落地 `00-Atlas/tag-taxonomy.md`；123/123 `auto-*` ID 与叶子正文 SHA-256 100% 零变动；515/515 非模板笔记 Core 6 校验全绿，`pcos doctor` `score=77`、`broken_links=0`、`inbox_backlog=0`、`pcos_search` 7/7 核心回归命中 |
| **Phase 3 · `E3-A`** | `2026-12-09 15:24` | `2026-12-09 15:53` | `00411c7` | `feat(multi)` (`curator`, `cli`) · Tier 2 | 闭合 `K-04` 与 `K-05`：`packages/curator/src/link-index.ts` 扩展读取 `documents.asset_refs_json` 并校验 `local://${ASSETS_ROOT}/...`、自定义绑定与 `file:///` 盘面存在性（跨 `edges`/`asset_refs` 去重、输出 `BrokenLinkDetail` 至 `pcos doctor` 且维持 `ro` 卷计分隔离）；`packages/cli/src/commands/ingest.ts` 修复纯中文/非 ASCII 及短/符号前缀文件名空 ID 问题并回退至 `doc-<yyyyMMdd>-<short-sha>`，新增 `--id` 与可重复 `--asset-ref` 参数；补齐 `@pcos/curator` 与 `@pcos/cli` 各 3 组回归单测（`295+ / 61-`，11 包 DAG 不变）；`build`/`typecheck`/`test`（190 pass, 0 fail, 3 optional live skipped）/`check:limits`/`check:guard` 全绿 |
| **Phase 3A · `E3-B`** | `2026-12-09 17:20` | `2026-12-09 17:35` | `18b1b27` + `实例已同步 (7957e8e)` | `feat(multi)` (`palace`, `tooling`) · Tier 2 + `docs(docs)` | 零内核改码（11 包 DAG 不变）；母仓落地 `assets-template/` 纯文本骨架（`.gitignore`、`manifest.yaml`、8 分区 `.gitkeep`、更新 `README.md`）、`scripts/init-assets-vault.mjs`（271L）与 `tests/tooling/assets-vault.test.mjs`（139L），共 `451+ / 1-`；兄弟位置实例化 `${ASSETS_ROOT}` 8 分区并只复制 SHA-256 校验迁入 293 份有效冷资产（排除编译器安装包、代码仓、工具与缓存，293/293 校验通过）；重绑 `${PALACE_ROOT}/.pcos/local.yaml` `ASSETS_ROOT` 并修复 63 篇笔记 + 1 份模板全部 `local://` 与裸 `file:///` 引用（保留 123/123 `auto-*` ID，515/515 Core 6 全绿，`pcos doctor` `broken_links=0` / `score=77`）；全量门禁全绿 |
| **Phase 3B · `E3-C`** | `2026-12-09 18:55` | `2026-12-09 19:28` | `675ae8a` + `${PALACE_ROOT}` 归档同步 | `feat(multi)` (`tooling`, `docs`) · Tier 2 + `docs(docs)` | 零内核改码（11 包 DAG 不变）；母仓落地 `integrations/cataloging-workbench/`（`pyproject.toml`、`uv.lock` 207 包 `4,021L / 615,714B`、`.env.example`、`README.md`、9 个 `src/` 模块每文件 `<=253L` 与 4 组动态单测，另加 `tests/tooling/cataloging-workbench.test.mjs`，手写净增 `1,673+ / 43-`）；`uv sync --frozen`（默认不装 L3 `docling`/`mineru`）与 `venv + pip install -e .` 双安装路径 `pytest` `7/7` 全绿；隔离临时目录 E2E 演练（4 真实样件 + 4 噪音跳过 -> SHA-256 锁定 + `manifest.yaml` 校验 `4/4` -> `pcos ingest` 4 行编目单与 `--auto` 上架 -> `pcos search` 全命中 + `pcos doctor` `broken_links=0`、`score=100`）；`${PALACE_ROOT}` 审计零依赖后将 3 个旧本地脚本仅归档至 `99-Archive/legacy-catalog-scripts/`，保留 2 个私有云同步脚本，`pcos doctor` `broken_links=0` / `score=77`；全量门禁全绿 |
| **Phase 4 · `E4-A`** | `2026-12-09 23:53` | `2026-12-10 00:08` | `382d3d3`, `f153069` | `refactor(multi)` + `fix(tooling)` | 40 份文件脱敏清洗、模板泛化与全仓守卫收紧（`530+ / 355-` + `68+ / 10-`，`<= 1,500` LOC）：完成 `README.md`（仅 4 行最小脱敏）、`docs/00~09`、`docs/README.md`、`docs/adr/README.md`、`kits/README.md`、`packages/*/README.md`、`schemas/README.md`、`scripts/README.md`、`tests/README.md`、`benchmarks/` 与 3 份重命名测试（`hydration-and-adapter.test.ts`、`search-and-adapter.test.ts`、`multi-mount-and-adapter.test.ts`）脱敏；泛化 `palace-template/palace.yaml`（`employer-kb-example` / `employer_kb_path` / `legacy-kb-v1`）与 `palace-template/80-Domains/README.md`；仅移除 `abstraction-scanner.ts:46` 私有词条；`scripts/pre-push-guard.mjs`（`396L`）取消目录白名单、新增防隐私回潮与敏感文件名检查并区分 `public-repo` 与外部 `private-palace` 失败关闭模式（`--self-test` `18/18`）；`build`/`typecheck`/`test`（`160/160` + `38/41` 0 fail, 3 optional live skipped）/`check:limits`（0 warnings）/`check:guard`（401 files OK）/`check:commits`（95 commits OK）/`bench --self-test`（7/7 PASS）/`pcos init` 冒烟（`score=100`, `broken_links=0`）全绿 |
| **Phase 4 · `E4-B`** | `2026-12-10 00:17` | `2026-12-10 01:18` | `fc22eb4`, `e029afa`, `92d3141` (`v1.2.0`) | `fix(tooling)` + `chore(multi)` + `docs(multi)` | 重写根 `README.md`（四层生态 Mermaid、5 分钟 Quickstart、Layer A/B/C 依赖表、CI 徽章与全仓文档导航），补齐 `LICENSE`（MIT）与 `CONTRIBUTING.md`，同步 `docs/README.md`；收窄 `pre-push-guard.mjs:56` 仅放行公开仓 `damonless/Personal-Cognitive-OS` URL 并补正反单测；执行 `[monorepo-version-lockstep]` 将根 `package.json`（含 OSS 元数据）、11 个 `packages/*/package.json`、`package-lock.json`、4 份 `kits/*/kit.yaml` 与 `mcp-server` 默认 `serverVersion` 同步升至 `1.2.0`；全仓 96 份 Markdown / 230 条相对链接 `0` 断链；隔离 `os.tmpdir()` 全新克隆冒烟（`npm ci`、`build`、`test` `160/160 + 38/41`、`pcos init`、`init-assets-vault --verify`、`doctor` `score=100`、`obsidian` `--dry-run`、`uv sync --frozen --extra dev`、`pytest 7/7`、`unittest 7/7`）与全量门禁全绿，签发 Annotated Milestone Tag `v1.2.0` |

---

## 6. 全量验证实证（Phase 0 Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 131/131 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `node --test tests/tooling/*.test.mjs`：**8/8 PASS**（含 `ecosystem-guards.test.mjs` 3 组场景与 30+ 正负边界及绕过回归向量）
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`--self-test` 14/14 PASS）**（覆盖 `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**`）
- `npm.cmd run check:guard`：**OK（346 files checked, 0 secrets, 0 hardcoded paths, 0 binary/runtime leaks；`--self-test` 10/10 PASS）**
- `npm.cmd run check:commits`：**OK（全历史 100% 符合 Agent-Native Commit 协议）**
- Core 6 Frontmatter 与脱敏校验：`docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`、本计划书、`docs/plans/README.md` 与 `palace-template/README.md` 均经 `@pcos/palace-fs` + `@pcos/contracts` 严格解析通过，纯 LF 无 BOM，0 敏感词泄露。
- 远端 CI（`ubuntu-latest` × `windows-latest` + `governance-gate` + `typecheck` + `benchmark-gate`）：基线落盘 Run `48061916107`（`d567f6b`）**5/5 全绿**；复审加固提交推送后于 GitHub Actions 复验全绿（最新 Run ID 同步记录于本地 `PROJECT_STATE.md`）。

### Phase 1 · `E1-A` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 136/136 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`yaml.ts` 372L / `parseLevel2Map` 38L）**
- `npm.cmd run check:guard`：**OK（346 files checked, 0 leaks）**
- `npm.cmd run check:commits`：**OK（79 commits checked）**

### Phase 1 · `E1-B` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 140/140 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`--self-test` 14/14 PASS）**
- `npm.cmd run check:guard`：**OK（346 tracked / 366 untracked-included OK, 0 leaks）**
- `npm.cmd run check:commits`：**OK（81 commits checked）**
- `${PALACE_ROOT}` 与外部 Skills 实证：12/12 模板中文标题渲染通过 Core 6 校验且无 Templater 残留；3/3 冲突核心插件关闭、`v1.15.1` 原生能力开启；`.obsidian/graph.json` 缩放后 `git status` 零噪音；12/12 外部 Obsidian Skills 按 SHA 锁定非符号链接安装通过。

### Phase 2 · `E2-A` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 146/146 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`packages/*/src/**` 全部 ≤399 物理行，11 包 DAG 冻结不变）**
- `npm.cmd run check:guard`：**OK（366 files checked, 0 secrets, 0 hardcoded paths, 0 leaks）**
- `git show --shortstat b6a229b`：**22 files changed, 839 insertions(+), 47 deletions(-)**（≤ 900 LOC 上限）

### Phase 2 · `E2-B` Verification Record
- **零内核改码**：母仓 `packages/`、`schemas/`、`scripts/`、`kits/`、`integrations/`、`assets-template/`、`palace-template/`、`tests/` 均零修改（`git status --short` 仅更新本计划书台账）。
- **SSOT 归口**：6/6 外部 `handoffs/` 降级为只读指针（9–10L），5/5 活跃 `70-Projects/<slug>/PROJECT_STATE.md` ≤43L，5/5 历史交接无损归档至 `99-Archive/legacy-handoffs/`（`status: archived`）。
- **云表分层与 ID 保护**：48/48 云表快照完成分层（46 `active` + 2 `superseded`）并更新导航与总控台；123/123 `auto-*` ID 100% 保留。
- **脏摘要清零与 `\n` 修复**：232+1 篇基线脏/极短摘要及 2 篇非白名单 `file:///` 摘要全清（0 残留）；6/6 真字面量 `\n`（19 处）修复；2/2 串口协议白名单文档正文 SHA-256 与 `\n\r` 转义零变动；6/6 既有机前业务文件 SHA-256 零变动。
- **全宫体检**：508/508 非模板笔记通过 Core 6 校验（0 错）；`pcos doctor --json` 返回 `ok: true`、`score: 78`、`broken_links: 0`、`duplicate_pairs: 0`、`summary_over_120_count: 0`、`db_isolated: true`（`74efc5b`，`253 files changed, 1655 insertions(+), 295 deletions(-)`）。

### Phase 2 · `E2-C` Verification Record
- **零内核改码**：母仓 `packages/`、`schemas/`、`scripts/`、`kits/`、`integrations/`、`assets-template/`、`palace-template/`、`tests/` 均零修改（`git status --short` 仅更新本计划书台账）。
- **语义织网与卫生清零**：活跃孤点率 `53.29% → 0%`（`0/449`）；自环链 `= 0`；失效内部文档/附件双链 `= 0`；游离技能 `= 0`；`05-Inbox/` 待分诊积压 `= 0`；123/123 `auto-*` ID 与叶子正文 SHA-256 100% 零变动。
- **标签词表收敛**：114 个大写标签 `→ 0`、12 个中文标签 `→ 0`（81 篇命中文件全部仅改 Frontmatter `tags:` 块，补齐 1 处数字标签加引号），并产出 `00-Atlas/tag-taxonomy.md`。
- **全宫体检与检索回归**：515/515 非模板笔记通过 Core 6 校验（0 错）；`pcos doctor --json` 返回 `ok: true`、`score: 77`、`broken_links: 0`、`inbox_backlog: 0`、`summary_over_120_count: 0`、`db_isolated: true`；`pcos_search` `L0` 及 6 组 `L1` 核心回归 7/7 精准命中（`${PALACE_ROOT}` 提交 `79b82dd`，`106 files changed, 833 insertions(+), 261 deletions(-)`）。

### Phase 3 · `E3-A` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 152/152 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped；含 `E3-A: asset_refs broken link verification` 3/3 与 `@pcos/cli ingest & doctor regressions` 3/3）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`--self-test` 14/14 PASS；11 包 DAG 冻结不变）**
- `npm.cmd run check:guard`：**OK（369 tracked / 371 untracked-included OK, 0 secrets, 0 hardcoded paths, 0 leaks）**
- `npm.cmd run check:commits`：**OK（全历史提交符合 Agent-Native Commit 协议）**
- `git show --shortstat 00411c7`：**8 files changed, 295 insertions(+), 61 deletions(-)**（`356 LOC <= 450` 上限）

### Phase 3A · `E3-B` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 156/156 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`--self-test` 14/14 PASS；11 包 DAG 冻结不变）**
- `npm.cmd run check:guard`：**OK（371 tracked / 383 untracked-included OK, 0 secrets, 0 hardcoded paths, 0 binary leaks in `assets-template/`；`--self-test` 10/10 PASS）**
- `node scripts/init-assets-vault.mjs --self-test`：**PASS（4/4 vectors）**
- `git show --shortstat 18b1b27`：**13 files changed, 451 insertions(+), 1 deletion(-)**（`<= 600` LOC 上限）
- `${ASSETS_ROOT}` 与 `${PALACE_ROOT}` 实盘验收：`init-assets-vault.mjs --verify --json` 返回 `ok: true`（`zones_checked: 8`、`total_entries: 293`、`verified_entries: 293`、`errors: []`）；`pcos doctor --json` 返回 `ok: true`、`score: 77`、`broken_links: 0`、`broken_link_details: []`、`inbox_backlog: 0`、`summary_over_120_count: 0`、`db_isolated: true`；515/515 非模板笔记 Core 6 全绿，123/123 `auto-*` ID 保留，裸 `file:///` 引用 `= 0`（`${PALACE_ROOT}` 提交 `7957e8e`，`65 files changed, 565 insertions(+), 566 deletions(-)`）。

### Phase 3B · `E3-C` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 158/158 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`integrations/cataloging-workbench/src/*.py` 全部 ≤253L；`--self-test` 14/14 PASS；11 包 DAG 冻结不变）**
- `npm.cmd run check:guard` & `--include-untracked`：**OK（401 files checked, 0 secrets, 0 hardcoded paths, 0 binary/runtime leaks；`--self-test` 10/10 PASS）**
- `uv lock --check`、`uv sync --frozen`（L3 `docling`/`mineru` 未默认安装）与 `python -m venv + pip install -e .` 回退路径：**`pytest` `7/7` 与 `unittest` `7/7` 均 100% PASS**
- 隔离临时目录 E2E 演练：`init-assets-vault.mjs --verify` `4/4` 通过；`pcos search` 命中全部样本卡片；`pcos doctor --json` 返回 `ok: true`、`score: 100`、`broken_links: 0`、`summary_over_120_count: 0`、`db_isolated: true`。
- `${PALACE_ROOT}` 与 `${ASSETS_ROOT}` 生产只读核验：`pcos doctor --json` 返回 `ok: true`、`score: 77`、`broken_links: 0`、`summary_over_120_count: 0`、`db_isolated: true`；`init-assets-vault.mjs --verify --json` 返回 `ok: true`、`293/293` 校验通过。
- `git show --shortstat 675ae8a`：**手写文件 `18 files, 1,673+ / 43-`（≤ 1,800 / 2,200 LOC）；另含 `uv.lock`（`4,021L / 615,714B` < 2 MB 限制）**。

### Phase 4 · `E4-A` Verification Record
- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- `npm.cmd test`：**PASS（Unit + Tooling 160/160 PASS + Integration/E2E 38/41 PASS, 0 fail, 3 optional live-fixture skipped）**
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks；`scripts/pre-push-guard.mjs` `396L`；`--self-test` 14/14 PASS；11 包 DAG 冻结不变）**
- `npm.cmd run check:guard` & `--include-untracked`：**OK（401 files checked, `mode=public-repo`, 0 secrets, 0 hardcoded paths, 0 privacy regressions；`--self-test` 18/18 PASS；外部 `private-palace` 599 files `OK`）**
- `npm.cmd run check:commits`：**OK（96 commits checked, 0 violations）**
- `node benchmarks/run-sla-benchmarks.mjs --self-test`：**PASS（7/7 SLAs met；`SLA-2 P95 = 2.53 ms`、`SLA-3 P95 = 4.89 ms`、`SLA-4 P95 = 4.454 ms`、`SLA-5 = 762t`）**
- 隔离临时目录 `pcos init` + `index` + `doctor` 冒烟：`palace.yaml` 含 `employer-kb-example` / `employer_kb_path` / `legacy-kb-v1`（0 历史私有代号），`indexed=13`、`score=100`、`broken_links=0`。
- 全仓 400 份非 `uv.lock` 追踪文件独立只读隐私扫描：**0 真实隐私/路径泄露**（仅余 `pre-push-guard.mjs`/`ecosystem-guards.test.mjs` 动态拼接自测向量与 `hydration-and-adapter.test.ts` 合成未映射盘符 `Z:/UnboundDrive` 样例）。
- `git show --shortstat 382d3d3` & `f153069`：**`530+ / 355-` + `68+ / 10-`（总计 963 LOC ≤ 1,500 上限）**。

### Phase 4 · `E4-B` Verification Record
- **全仓 Markdown 相对链接审计**：`96` 份 `.md` 文件、`230` 条相对链接，**`brokenCount = 0`**。
- **版本锁步核验（`[monorepo-version-lockstep]`）**：根 `package.json`（含 MIT `license` / `repository` / `homepage` / `bugs` / `keywords`）、11 个 `packages/*/package.json`、`package-lock.json`、4 份 `kits/*/kit.yaml` 与 `packages/mcp-server/src/context.ts` 默认 `serverVersion` 全部对齐 `1.2.0`（11 包 DAG 零改动）。
- **干净临时目录全新克隆端到端冒烟（`os.tmpdir()`，测完已递归清理）**：
  - `git clone` -> `npm.cmd ci` -> `npm.cmd run build` -> `npm.cmd test`：**PASS（`160/160` + `38/41`, `0 fail`, 3 optional live skipped）**；
  - `pcos init`（`indexed_docs: 13`）+ `init-assets-vault.mjs --verify`（`ok: true`, `zones_checked: 8`）+ `pcos doctor`（`ok: true`, `score: 100`, `broken_links: 0`, `db_isolated: true`）+ `apply-obsidian-preset.mjs --dry-run` + `install-obsidian-skills.mjs --dry-run`：**全部 PASS**；
  - `integrations/cataloging-workbench/`：`uv sync --frozen --extra dev`（L3 未默认安装）+ `uv run pytest`（**7/7 PASS**）+ `uv run python -m unittest discover -s tests`（**7/7 PASS**）。
- **全量本地门禁**：`npm.cmd run build`、`typecheck`、`test`（`160/160 + 38/41`, `0 fail`）、`check:limits`（`0 warnings, 0 blocks`）、`check:guard`（`mode=public-repo`, `401/403 files OK`）、`--self-test`（`18/18`）、`check:commits`（`100% PASS`）、`node benchmarks/run-sla-benchmarks.mjs --self-test`（**7/7 SLAs met**）。
- **提交与里程碑**：`fc22eb4`（`fix(tooling)`，`20+ / 1-`）、`e029afa`（`chore(multi)`，`50+ / 30-`）、`92d3141`（`docs(multi)`，`226+ / 84-`，远低于 800 LOC 天花板）及 Annotated Milestone Tag `v1.2.0`。

---

## 7. 回滚预案（Rollback Plan）

- **Phase 0 代码与文档回滚**：执行 `git revert 483bf11^..HEAD` 即可原子回退至基线 `e974984`，零影响既有 11 包微内核与 CI。
- **Phase 1–4 分段回滚**：每张执行卡均对应独立 Git 提交或私有宫殿提交，且不修改/删除 M6 历史只读源目录；任意阶段异常均可按卡片粒度单独 `git revert`，冷资产迁移坚持“先复制校验、后锁定写清单”保证零数据丢失风险。
