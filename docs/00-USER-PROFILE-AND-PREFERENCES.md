---
id: pcos-self-00-user-profile
type: preference
title: 用户画像、偏好契约与工程红线（10-Self 0 号种子档案）
status: active
updated: 2026-12-02
summary: 沉淀经本机全量实盘核验的用户技术画像、协作风格、Commit 协议、工程洁癖与反模式忌讳，作为 PCOS 10-Self 种子约束。
tags:
  - self
  - profile
  - preferences
  - engineering-standards
  - seed-archive
visibility: personal
editable: human-owned
---

# 00 — 用户画像、偏好契约与工程红线（`10-Self/` 0 号种子档案）

> **档案定位**：本文档既是 `Personal Cognitive OS` 设计的 0 号输入约束，也是未来个人终身记忆宫殿初始化时直接迁入 `10-Self/` 的 **0 号种子档案**。所有条目均基于本机项目实盘核验与用户本轮明示指令提取，零臆造。`[置信度: HIGH (≥80%)]`

---

## 1. 结构化画像契约（Machine-Readable Seed YAML）

```yaml
schema_version: 1
profile_id: pcos-self-00-user-profile
owner:
  primary_domain: "嵌入式电力电子固件（逆变器 3KU/6KU + UPS 1-3K/6-10K，STM32 ARM + TI C2000 DSP TMS320F2810 16-bit CHAR_BIT==16）"
  secondary_domains:
    - "AI Agent 工程基础设施与个人认知系统（MCP / CLI / SQLite / 自动化治理）"
    - "飞书生态协同自动化与轻量化 Windows 桌面工程工具"
  primary_os: "Windows (PowerShell)"
  human_knowledge_workbench: "Obsidian (Dataview / Obsidian Git / Omnisearch / Templater)"

runtime_preferences:
  nodejs: "Node >= 22.5 ESM + strict TypeScript + built-in node:sqlite & node:test; zero unnecessary runtime npm deps"
  python: "零重框架标准库优先（参考 eng-kb / pre_push_guard.py）"
  windows_desktop_tools: "极致轻量单文件原生（参考 C# 5.0 / .NET 4.5+ <1.2MB 单 .exe）"
  windows_pitfall_sensitivity:
    - "PowerShell ExecutionPolicy 阻断 npm.ps1（优先 node / npm.cmd）"
    - "Git hooks 必须严格锁定 LF（防止 CRLF 损坏脚本执行）"
    - "Windows commit 传参走 git commit -F <file>（防引号与换行损坏）"
    - "Antigravity language_server filterConfinedDiscoveredPaths 禁止跨根 symlink/Junction（必须使用确定性实体镜像 + --check）"
    - "文件锁竞争、Job Object 进程逃逸、UTF-8 编码完整性"

workflow_methodology:
  development_paradigm: "自上而下、慢对齐、先蓝图后落码（User Profile -> PRD -> Architecture -> UX -> Engineering Standards -> Code）"
  decision_style: "带编号决策锚点逐条评审拍板（偏好 /grill-me 结构化对齐与 /turn-audit 红队挑刺）"
  scope_discipline: "四步范围收敛 + 存量缺陷三级分流（因果链根因 / 阻塞性请示 / 非阻塞仅旁注）"
  commit_protocol: "Agent-Native Git SSOT（全英文精炼、Tier 1/2 分级、稳定 [kebab-key] Trailers、Annotated Milestone Tags、严禁 --no-verify）"
  safety_net: "一切破坏性操作必须可逆（30 天软删回收站 / 快照回滚 / pre-push 拦截大文件、二进制与密钥）"

communication_style:
  tone: "客观、平等、直言、零奉承、零套话免责声明"
  epistemology: "先切入反论证与边界条件；核心结论标注置信度；缺数据直接说“我不知道。”"
  writing_format: "STE-Lite（短句主动语态、术语唯一、高密 Markdown 表格、合法原生 Mermaid 图表）"
  anti_patterns_forbidden:
    - "先写代码后补文档，导致定位摇摆与单文件膨胀至 2,000–4,500+ 行"
    - "把知识写入 .evo/ 等点目录导致 Obsidian 不可见"
    - "把运行态遥测库与可重建知识索引混入同一个 SQLite 文件"
    - "构造无人使用的重型 Web 表单式偏好管理页（实证：~/.evo/global/.evo/preferences/ 为空）"
    - "在通用规则/抽象层混入具体产品型号、业务阈值或代码符号名（伪抽象）"
    - "在 Commit Message 中塞入 Model:/Assisted-by: 归因噪音或复述逐行 diff"
    - "未经授权顺手重构存量代码或跨越任务边界改码"
```

---

## 2. 本机实证资产版图与习惯溯源

下表记录本机已验证的 6 类真实资产及其暴露的习惯与痛点，作为 PCOS 架构与迁移设计的硬事实基线：

| 资产路径 | 实盘现状与技术特征 | 提炼的用户习惯与系统设计约束 |
| :--- | :--- | :--- |
| `C:\Users\Administrator\Desktop\Tools\EvoKernel` | v0.5.0；TS ESM + Node `>=22.5` + `node:sqlite`；46 生产文件 **60,474 行**（12 个文件 >2,000 行，最大 `cli/index.ts` 4,580L、`handlers.ts` 4,081L）、18 测试套件 **31,256 行 / 410 用例** | 强需求：自演进治理、Gatekeeper、AST 防漂移、Meta-MCP。<br>硬教训：必须 Monorepo 分包 + 600 物理行硬门禁 + Visible Layout + 物理分库 + 剥离内嵌 WebUI。 |
| `D:\KnowledgeBase` | 工程私仓 `damonOoooh/Jowi`；**267 篇 `.md`**；12 个可见数字目录（`00-Index`~`90-Templates`）；Python stdio MCP `eng-kb`（双 FTS5 + `<3` 字 CJK 回退）+ 24 条验收标准（AC-01~AC-24）+ `pre_push_guard.py` | 强习惯：Obsidian 可见数字分区、量化 AC 门禁、Git 推送前密钥/大文件拦截、读时零破坏兼容。<br>系统要求：作为 Ring 2 雇主 Pack 通过 Read-Time Schema Adapter 零改写挂载。 |
| `C:\Users\Administrator\Desktop\Projects\feishu-agy-copilot` | Node `>=22` ESM + `node:sqlite` + `@larksuiteoapi/node-sdk`（215 单测 + 14/14 smoke）；`AGENTS.md` + `.gitmessage` + `.githooks/commit-msg` + `scripts/git-context.mjs` | 标杆规范：全套 **Agent-Native Commit & Git Context Protocol**（6 轮 `/grill-me` 拍板成果），直接作为 PCOS 原生工程规范。 |
| `C:\Users\Administrator\Desktop\Inverter\*` | 5 个电力电子固件仓；`.shared-agents/plugins/embedded-power-firmware-kit` (v2.0.0) 为 SSOT，经 `sync-plugins.mjs --sync/--check` 实体镜像至各仓 `.agents/plugins/`，配各仓 `.agents/PROFILE.md` | 核心架构范式：**通用规约集中维护 + 单仓实例下沉 + 实体镜像绕过 Windows 跨根软链禁令**，直接升格为 PCOS Ring 1 Kit + Ring 3 Workspace 同步标准。 |
| `C:\Users\Administrator\Desktop\Tools\Antigravity_Companion` & `BMS_Protocol_Simulator` | C# 5.0 / .NET 4.5+ 单文件 `.exe`（`<1.2MB`）；30 天统一回收站、`.bak` 自动历史、双级校验回滚与防误触置灰 | 工程美学：零冗余依赖、破坏性操作强可逆、防误触状态设计。 |
| `C:\Users\Administrator\.gemini\` & `C:\Users\Administrator\.evo\global\.evo\` | `GEMINI.md`（34L）、`mcp_config.json`（`evo-kernel` + `eng-kb`）、插件套件、4 份 `handoffs/*/PROJECT_STATE.md`；**`~/.evo/global/.evo/preferences/` 当前为空** | 关键实证：重度依赖 `GEMINI.md` + 活态 `PROJECT_STATE.md` + 知识库，**不用**表单式 Profile Studio。偏好必须走「对话自然捕获 + 即时生效 + 1 秒撤销」。 |

---

## 3. 本轮明确提出的新顶层诉求（直接转化为一等约束）

用户在启动 Personal Cognitive OS 时明确提出以下要求，必须贯穿全部文档与研发阶段：

1. **先定大框架与 PRD，从上至下慢对齐**：开发前必须定好 PRD、技术架构文档、用户交互文档与工程规范，逐条审阅对齐后再写源码。
2. **往“终身”与“极致可扩展”去规划**：
   - 不绑定单一工具/AI 模型/雇主，纯文本开放格式穿越 10–30 年；
   - 支持宏观与微观跨尺度工作流并列为一级入口（模糊方向探索、产品设计 [新项目 vs 旧项目新需求 ↔ 技术选型反向回流]、深度调研、系统学习、新机型/新代码仓一键接入 SOP）；
   - 万级知识规模下维持低延迟与零上下文税（`L0 → L1 → L2` 渐进披露）。
3. **源码级与工程级极致洁癖**：
   - 提前规划 Commit Message 规范（继承《【feishu】Commit Message》拍板方案）、目录分层、每个源码文件的单一职责与行数上限、函数与变量命名规范以及自动化测试金字塔。
4. **正面清算 EvoKernel 历史包袱**：明确 EvoKernel 在 PCOS 中的角色定位（微内核引擎而非全能平台），给出经过 410 测试锤炼模块的「拆解复用 / 重构重写 / 彻底剥离」清晰边界。

---

## 4. 偏好演化与 1 秒撤销协议（面向运行态 `10-Self/`）

当本档案在 Phase 2 迁入用户记忆宫殿 `10-Self/` 后，遵循以下演化规则：

- **自然捕获**：AI 在日常对话中识别到明确偏好纠偏（如格式、命名、工具取舍）时，提议结构化增量写入，**不弹出重型表单**。
- **即时生效 + 1 秒撤销**：明确偏好写入 `10-Self/` 后立即经抽象 `HostAdapter` 同步至 AI 宿主标记块（`packages/host-sync`，Phase 2 深度支持 Antigravity，Phase 3 扩展多宿主），并在 `.pcos/telemetry.db` 记录可逆快照，支持 `pcos undo-pref` 或对话一句话 1 秒回滚（模糊推测先询问后写）。
- **隐私硬边界**：`10-Self/` 永远留在 `Ring 0 Personal Core`（`visibility: personal`），禁止写入任何雇主产品细节、客户代码片段或机密凭证。
