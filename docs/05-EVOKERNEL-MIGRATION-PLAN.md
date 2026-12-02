---
id: pcos-doc-05-migration-plan
type: plan
title: Personal Cognitive OS（PCOS）EvoKernel 与存量资产融合迁移计划
status: active
updated: 2026-12-02
summary: 冻结 EvoKernel v0.5 60,474 行与 employer-kb-example 模块级拆解映射、S14 双跑对照规程、5 项一次性切换 SOP 及 60 秒回滚方案。
tags:
  - migration
  - evokernel
  - employer-kb-example
  - employer-kb
  - dual-run
  - cutover
  - s3-frozen
visibility: personal
editable: human-owned
---

# 05 — EvoKernel 与存量资产融合迁移计划

> **文档状态**：`Phase 1 已冻结（v1.0 · Frozen · 对齐 PRD v1.2 Q2/Q3/H7/H8/H12）`
> **上游基线**：[`01-PRD.md`](01-PRD.md)（§6 / §9）、[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)、[`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md)

---

## 1. 迁移总则与零破坏红线

1. **严禁原地修改既有生产目录**：迁移全过程只读引用 `<USER_HOME>\Desktop\Tools\EvoKernel`（v0.5.0，46 生产文件 **60,474 行**）、现网 `evo_antigravity_hook.mjs`（**2,105 行**）、`<EMPLOYER_KB_ROOT>`（**267 篇**）与 `im-agent-copilot`；任何时刻严禁向上述目录写入或重构文件。
2. **分阶段限额精读（防上下文污染）**：严格遵守 [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md) 各 Stage 启动读白名单（单会话精读旧码 `≤ 3,500` 行），禁止一次性拉取巨石文件重构。
3. **反巨石拆解铁律**：迁移进入 `packages/*/src/**` 的每个模块，必须按单一职责拆分为 `≤ 400` 行软目标、`≤ 600` 物理行硬上限的文件，禁止将旧版 2,000+ 行单文件直接改名搬运。

---

## 2. 模块级全量拆解映射表（EvoKernel + `employer-kb-example` → PCOS）

| 存量源资产与实盘规模 | 处置策略 | 目标归属（PCOS） | 排期 | 拆解改造硬要求 |
| :--- | :--- | :--- | :--- | :--- |
| `gatekeeper/{abstraction-gates(707L), security-patterns(635L), redos-guard(452L), workspace-snapshot(1318L)}` | **拆解复用** | `@pcos/gatekeeper` | `S9` | 保留 410 用例验证过的正则/规则内核，按 8 段中间件拆为独立 `≤400L` 文件；补充 `confidentiality`、`mount-authority` 与 `expected_sha256` 门禁 |
| `gatekeeper/evaluator.ts (2,930L)` | **永久废弃** | — | `S9` | 彻底废弃条件巨石，重写为可插拔 `GatePipeline` |
| `memory/{lexical-mask(925L), symbol-extractor(1989L), freshness-verifier(2705L), git-utils(580L)}` | **拆解复用** | `@pcos/anchor-ast` | `S7–S8` | 保留 C/C++（STM32/TI C2000 宏与续行）、TS/JS、Python、Rust 提取与验鲜精度；按语言拆独立文件，改为仅对含 `code_anchors` 卡片按需触发 |
| `core/lexicon.ts (707L)` + `<EMPLOYER_KB_ROOT>\_tools\{build_index.py(227L), mcp_server.py(730L)}` | **融合重构** | `@pcos/index-engine` | `S6` | 融合双语同义词/驼峰拆分与双 FTS5（`unicode61`+`trigram`）+ `<3` CJK 加权回退；彻底改写为 `<5ms` 惰性检测 + 单文件原子 UPSERT/DELETE |
| `core/sandbox.ts (755L)` + `core/hook-engine.ts (309L)` | **拆解复用** | `@pcos/runtime-exec` | `S10` | 复用 `--self-test`、5s/30s 超时、Windows/POSIX 进程树清理与双语纠偏信号识别，拆分为 `sandbox.ts` 与 `correction-detector.ts` |
| `profile-sync.ts (596L)`, `profile-import.ts (602L)`, `evo_antigravity_hook.mjs (2,105L)`, `Inverter/.../sync-plugins.mjs (403L)` | **抽象+分期** | `@pcos/host-sync` | `S11` / `S17` | **S11**：实现 `HostAdapter` + `AntigravityAdapter` + 4 模块化 `pcos-antigravity-hook`（`entry`/`lazy-probe`/`context-injector`/`signal-capture`，全 `≤600L`）+ Ring 3 实体镜像 `--check`；**S17**：扩展 Claude/Codex/Cursor/Windsurf |
| `mcp/handlers.ts:49-280` + `employer-kb-example` `kb_asset_locate` / `kb_lookup_customer` | **协议复用+分流** | `@pcos/mcp-server` / `@pcos/palace-fs` / `kits/` | `S5, S13, S16` | 废弃 `handlers.ts (4,081L)`，重写 5 工具薄路由；`kb_asset_locate` 入核 `AssetProvider`（`S5`）；`kb_lookup_customer` 入 `kits/embedded-power-firmware`（`S16`，H8-A） |
| `cli/{bootstrap(814L), audit(1938L), score(1350L)}` | **重写为薄命令** | `@pcos/cli` + `@pcos/curator` | `S12–S13` | 核心诊断/评分/建档下沉至 `@pcos/curator` 与 `@pcos/gatekeeper`，CLI 仅保留薄参数解析与 `--json` 渲染（每子命令 `≤250L`） |
| `storage.ts (2,651L)`, `telemetry.ts (2,917L)`, `cli/{index(4,580L), init(2,448L), harness(2,446L)}` | **推倒重来** | `contracts` / `palace-fs` / `telemetry` / `cli` | `S4–S13` | 按 Visible Layout、`PCOS-YAML-1.0`、Multi-Mount、Schema Adapter、物理分库（`palace.db` vs `telemetry.db`）重头编写 |
| `tools/deliverable.ts (2,096L)` | **剥离外置** | `kits/deliverable-qa` | `S16` | 彻底移出微内核，作为 Ring 1 套件通过 `pcos_run` 隔离执行 |
| `templates/ui/* (~9,100L)`, `cli/ui.ts (1,927L)`, `workbench-actions.ts (2,718L)`, `ide/vscode-extension.ts (680L)`, `mcp/proxy.ts (549L)`, `cli/virtualize.ts (905L)`, `cli/visualizer.ts (894L)` | **永久废弃** | — | — | 全面废弃（H12-A / Q10-A），人类工作台由 Obsidian 承接，永不回流微内核 |

---

## 3. 存量知识、记忆与偏好资产迁移路径

1. **Ring 0 个人主宫殿实例化（S14）**：使用 [`../palace-template/palace.yaml`](../palace-template/palace.yaml) 新建独立私有 Git 仓（零雇主密级）；将 [`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md) 作为 0 号种子写入 `10-Self/`。
2. **既有 `.evo/` 记忆与规则收割（只读源 → 分级入宫）**：
   - `memories/`：经 `@pcos/anchor-ast` 验鲜后迁移至个人宫殿 `70-Projects/<slug>/memories/`，严禁污染公司代码仓；
   - `rules/`、`skills/`、`tools/`：经 Gate 1.5 防伪抽象与 `--self-test` 扫描，先入 `05-Inbox/`（或人工确认后入 `90-Capabilities/`）。
3. **Ring 2 `<EMPLOYER_KB_ROOT>` 零改写挂载（Q2-A）**：在 Ring 0 `palace.yaml` 声明逻辑槽位 `employer-kb`（`mode: ro`、`schema_adapter_ref: legacy-kb-v1`），在 `.pcos/local.yaml` 绑定 `<EMPLOYER_KB_ROOT>`，**源文件改写字节数 = 0**。

---

## 4. Phase 2 S14 短期双跑对照验证规程（Dual-Run Shadow Protocol）

在 `S14` 执行一次性切换前，保持旧 `evo-kernel` / `employer-kb-example` 与新 `pcos`（挂载独立 `.pcos/`）短期并行只读对照，4 项指标全部达标后才允许进入第 5 节切换：

```mermaid
flowchart LR
    Q["同一黄金测试集（EmployerKB 6 组 + 门禁集 + AST 集）"] --> OLD["旧栈：evo-kernel + employer-kb-example"]
    Q --> NEW["新栈：PCOS 5 工具 + @pcos/*"]
    OLD --> CMP["对照评估器（召回重合率 / 拦截一致性 / 延迟 / 源文件变更=0）"]
    NEW --> CMP
    CMP -->|"4 项全绿"| CUT["批准执行 5 项一次性切换 SOP"]
    CMP -->|"任一项回退"| FIX["阻断切换，保留旧栈并修复差异"]
```

| 对照维度 | 验证样本集 | 强制放行阈值 |
| :--- | :--- | :--- |
| **1. EmployerKB 267 篇召回对齐** | `<EMPLOYER_KB_ROOT>\_tools\test_mcp_regression.py` 6 组查询 | Top-5 命中重合率 **≥ 95%**，`<EMPLOYER_KB_ROOT>` `git status` 变更 **= 0** |
| **2. Gatekeeper 拦截一致性** | 原 410 测试中门禁相关用例 + 新增密级/乐观锁/不变量用例 | 危险动作与伪抽象拦截率 **100%** 一致，零误放行 |
| **3. AST 验鲜一致性** | C/C++（STM32/C2000）、TS、Python、Rust 锚点回归样本 | `fresh` / `moved` / `stale` 判定与旧版 **100%** 对齐，纯文档检索 AST 开销 **= 0** |
| **4. 零守护与预算 SLA** | 实盘宫殿 + 模拟盘延迟与 Token 统计 | 惰性检测 **`< 5 ms`**，单文件更新 **`≤ 50 ms`**，`L0 + L1 ≤ 2,500 tokens` |

---

## 5. 五项一次性原子切换 SOP 与 60 秒应急回滚预案（Q3-A / H7-A / H8-A）

### 5.1 切换前备份
切换前在用户配置备份目录生成带时间戳的只读备份快照（`mcp_config.json.bak`、`hooks.json.bak`、`GEMINI.md.bak`、`im-agent-copilot` 白名单配置备份）。

### 5.2 五项一次性切换核查清单（5/5 全绿方可执行）

| 序号 | 切换对象 | 切换动作（从旧栈 → PCOS） | 验收命令与通过标准 |
| :---: | :--- | :--- | :--- |
| **1** | **全局 `mcp_config.json`** | 注册并启用 `pcos`（`@pcos/mcp-server` 5 工具），停用 `evo-kernel` 与 `employer-kb-example` | MCP `tools/list` 仅返回 `pcos_search/inspect/run/propose/curate` 5 个工具 |
| **2** | **全局 `hooks.json`** | 将 `evo_antigravity_hook.mjs` 替换为模块化 `pcos-antigravity-hook` 入口 | `PreInvocation` 延迟 `< 5 ms`，`check-file-limits.mjs` 对 Hook 模块 0 违规 |
| **3** | **全局 `GEMINI.md`** | 将 `evo_*` / `employer-kb-example` 工具指令切换为 `pcos_*` 协议并注入 `<!-- PCOS-MANAGED-BEGIN/END -->` | `pcos sync --check` 退出码 `0`，无残留 `evo_*` 调用指令 |
| **4** | **`im-agent-copilot` 白名单** | 将其只读 MCP 白名单中的 `evo_search`/`kb_search` 更新为 `pcos_search`、`pcos_inspect` | 飞书只读查询 E2E 测试通过，写工具仍保持隔离禁止 |
| **5** | **`employer-kb-example` 能力收口** | 确认 `kb_asset_locate` 由 `AssetProvider`（`pcos_search`/`pcos_inspect`）承接；`kb_lookup_customer` 登记入 `S16` `kits/embedded-power-firmware` 排期（Phase 2 过渡期由 `pcos_search` 过滤 `ext.embedded_power.customer` 覆盖） | Group 4（客户甲/Dev_Alpha）与 Group 6（MCU_G4_SAMPLE_A/MODEL-A3 PCB）检索全部命中 |

### 5.3 60 秒应急回滚预案与旧版退役
- **60 秒回滚**：若切换后 14 天内发生阻塞性异常，立即还原 5.1 节备份的 `mcp_config.json`、`hooks.json`、`GEMINI.md` 与白名单并重启 MCP 宿主即可恢复旧栈；因存储面为纯文本且 `<EMPLOYER_KB_ROOT>` 零改写，回滚过程 **零数据损失**。
- **彻底退役（S18）**：稳定运行满 14 天且 `S18` 全量 AC 验收通过后，封存旧 `EvoKernel` 服务入口并清理临时双跑配置。
