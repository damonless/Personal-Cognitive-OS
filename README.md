# Personal Cognitive OS (PCOS)

> **一套「开放纯文本记忆宫殿 × 可替换认知微内核 × 插件化领域套件」三层解耦的终身个人认知操作系统。**

---

## 1. 一句话定位与仓库边界

本仓库（`Personal Cognitive OS/`）是 **PCOS 的 OS 引擎源码、协议契约、内置领域套件（Ring 1 `kits/`）与标准记忆宫殿模板（`palace-template/`）仓库**。

- **双平面解耦**：
  - **存储面（Memory Palace Storage Plane）**：100% 纯文本 Markdown + YAML Frontmatter + Obsidian 原生可见布局（Visible Layout），作为穿越 10–30 年工具与 AI 模型更迭的唯一真源（SSOT）。
  - **执行与治理面（EvoKernel v2 Microkernel Plane）**：由 EvoKernel v0.5 拆解重构的轻量微内核（`@pcos/*`），负责多源挂载、双 FTS5 增量索引、Gatekeeper 防毒化门禁、AST 代码锚点验鲜、受控微工具沙盒与宿主同步（Phase 2 抽象 `HostAdapter` 深度支持 Antigravity 与 Ring 3 实体镜像，Phase 3 扩展多宿主）。
- **双仓隔离**：用户真实的终身记忆宫殿是独立私有数据仓（由 `palace-template/` 实例化），通过 `palace.yaml`（Git 跟踪）与 `.pcos/local.yaml`（本机忽略）挂载个人终身核心（Ring 0）与可热插拔的雇主/行业数据包（Ring 2，如 `${EMPLOYER_KB_ROOT}`），严禁将个人或雇主数据混入本 OS 源码仓。

```mermaid
flowchart TD
    subgraph Surfaces["交互壳（Surfaces — 零回流污染内核）"]
        OBS["Obsidian 原生生态（人类读写工作台）"]
        AI["AI 宿主（Meta-MCP pcos_* / CLI pcos）"]
    end

    subgraph Kernel["认知微内核面（Kernel Plane · @pcos/* · 11-Package DAG）"]
        API["packages/mcp-server 与 packages/cli（薄入口）"]
        CORE["index-engine(palace.db) · gatekeeper · anchor-ast · curator · runtime-exec · host-sync · telemetry(telemetry.db)"]
        FS["packages/palace-fs 与 packages/contracts（Visible Layout · Multi-Mount · Schema Adapter）"]
    end

    subgraph Palace["记忆宫殿存储面（Palace Plane · Ring 0 ~ Ring 3）"]
        R0["Ring 0 Personal Core（终身主宫殿 · 13 可见宫区）"]
        R1["Ring 1 Domain Kits（本仓 kits/ 通用套件）"]
        R2["Ring 2 Domain/Employer Packs（可插拔数据卷，如 employer-kb）"]
        R3["Ring 3 Workspace Live Instance（单仓 PROFILE / PROJECT_STATE / AST 锚点）"]
    end

    OBS --> R0
    AI --> API
    API --> CORE
    CORE --> FS
    FS --> R0
    FS --> R1
    FS --> R2
    FS --> R3
```

---

## 2. 当前所处阶段：Phase 1 已闭环（S1–S3 全部冻结 · 下一站 Phase 2 S4）

本项目严格执行 **「先文档定界、逐条评审拍板、再自上而下编码」** 的工程纪律，彻底杜绝历史项目“先堆功能后失控”的重演。全周期 18 阶段执行卡见 [`docs/07-DEVELOPMENT-PLAN.md`](docs/07-DEVELOPMENT-PLAN.md)。

| 阶段 | 文档 / 交付件 | 当前状态 | 职责边界 |
| :--- | :--- | :--- | :--- |
| **Step 0** | [`docs/00-USER-PROFILE-AND-PREFERENCES.md`](docs/00-USER-PROFILE-AND-PREFERENCES.md) | **已完成** | 沉淀用户画像、对话偏好、工程洁癖与红线（未来 `10-Self/` 0 号种子档案） |
| **Step 1** | [`docs/01-PRD.md`](docs/01-PRD.md) | **已冻结（v1.2）** | 旗舰产品需求文档：定位、场景与有环/Librarian 工作流、5 态演化、EvoKernel 融合策略与 Q1~Q10 / H1~H12 拍板结论 |
| **Step 2** | [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) | **已冻结（v1.0）** | 系统技术架构、11 包契约（含 H12-A 向下边）、物理分库与 Multi-Mount 详细设计（附 6 份 [`schemas/`](schemas/README.md)） |
| **Step 3** | [`docs/03-UX-INTERACTION.md`](docs/03-UX-INTERACTION.md) | **已冻结（v1.0）** | 人类（Obsidian/CLI）与 AI（MCP/对话/Librarian 4 行编目/偏好 1 秒撤销）交互协议与体验规范 |
| **Step 4** | [`docs/04-ENGINEERING-STANDARDS.md`](docs/04-ENGINEERING-STANDARDS.md) | **已冻结（v1.0）** | Commit Message 协议、15 个 Canonical Scopes、`tsconfig.base.json`、600 物理行/DAG 门禁与 CI 流水线 |
| **Step 5** | [`docs/05-EVOKERNEL-MIGRATION-PLAN.md`](docs/05-EVOKERNEL-MIGRATION-PLAN.md) | **已冻结（v1.0）** | EvoKernel v0.5 模块拆解迁移清单、S14 双跑对照验证与 5 项一次性切换验收路线 |
| **Step 6** | [`docs/06-TEST-AND-ACCEPTANCE.md`](docs/06-TEST-AND-ACCEPTANCE.md) | **已冻结（v1.0）** | 量化验收标准（`AC-01`~`AC-24`）、`employer-kb` 6 组黄金回归、万级基准与跨平台测试矩阵 |
| **Step 7** | [`docs/07-DEVELOPMENT-PLAN.md`](docs/07-DEVELOPMENT-PLAN.md) | **Phase 1 (3/3) 已闭环** | S1–S18 全周期开发总控盘、防漂移天花板、启动读白名单与退出门禁（下一激活：**S4**） |

完整文档导航与阅读顺序见 [`docs/README.md`](docs/README.md)。

---

## 3. Monorepo 目录导览

```text
Personal Cognitive OS/
├── README.md                    # 项目总门面（本文档）
├── AGENTS.md                    # Agent-Native 冷启动与 Commit 协议入口
├── .gitmessage                  # 标准化 Commit Message 模板
├── .gitignore                   # 严格屏蔽运行态库、缓存、密钥与构建产物
├── .gitattributes               # 锁定 Hook 与脚本为纯 LF（防 Windows CRLF 破坏）
├── .githooks/                   # 本地 Git 钩子（Phase 2 S4 随 git init 落地）
├── .github/workflows/           # CI 门禁流水线规划（单测、600 物理行红线、DAG 检查）
├── docs/                        # 自顶向下文档套件（00~10 + plans/ 演进计划书 + adr/ 架构决策记录）
├── schemas/                     # 跨语言数据与协议契约（Core 6、Mount Registry、MCP）
├── packages/                    # 11 个单职责微内核源码包（严格有向无环图 DAG）
│   ├── contracts/               # @pcos/contracts     — 零依赖类型、Schema 与错误码底座
│   ├── palace-fs/               # @pcos/palace-fs     — Visible Layout、受限 YAML、Multi-Mount、AssetProvider
│   ├── telemetry/               # @pcos/telemetry     — 物理隔离 telemetry.db 与偏好 1 秒撤销日志
│   ├── index-engine/            # @pcos/index-engine  — 增量 palace.db、双 FTS5 + <3 字 CJK + <5ms 惰性同步
│   ├── anchor-ast/              # @pcos/anchor-ast    — 多语言 AST 词法指纹与防漂移（按需启用）
│   ├── gatekeeper/              # @pcos/gatekeeper    — 可插拔防毒化/安全/防伪抽象流水线与快照回滚
│   ├── runtime-exec/            # @pcos/runtime-exec  — 受控微工具沙盒（--self-test）与双语信号引擎
│   ├── host-sync/               # @pcos/host-sync     — 抽象 HostAdapter（P2 Antigravity+Hook+实体镜像 / P3 多宿主）
│   ├── curator/                 # @pcos/curator       — 双脑 Librarian 原语、5 态演化与抗熵增体检
│   ├── mcp-server/              # @pcos/mcp-server    — 薄 Meta-MCP 路由（pcos_* 5 工具 + 切片）
│   └── cli/                     # @pcos/cli           — 薄命令行入口（pcos 子命令）
├── kits/                        # 内置可组合领域套件（Ring 1，与内核解耦）
│   ├── software-engineering/    # 通用软件工程（Greenfield/Brownfield、ADR、Commit 协议）
│   ├── embedded-power-firmware/ # 电力电子固件套件与 employer-kb Pack 适配桥接
│   ├── research-learning/       # 模糊探索、深度调研与费曼学习协议套件
│   └── deliverable-qa/          # 独立交付件（.xlsx/.docx）质量校验套件
├── palace-template/             # 标准记忆宫殿可见骨架模板（13 宫区 + palace.yaml）
├── integrations/                # [预留] 内核外围生态集成与可复用配方（obsidian/ · cataloging-workbench/）
├── assets-template/             # [预留] 档案原件库标准 8 分区骨架与 manifest.yaml 契约（零真实原件）
├── tests/                       # 跨包集成测试（integration）、端到端测试（e2e）与夹具（fixtures）
├── benchmarks/                  # 万级文档增量索引、P95 检索与冷启动 Token 预算基准
└── scripts/                     # 零依赖工程脚本（Commit 校验、Git 上下文、600 行红线检查）
```

---

## 4. 下一步执行指引

1. **Phase 1（S1–S3）蓝图全部冻结**：`docs/00`–`07` 与 6 份 `schemas/*.schema.json` 已就绪，已于 `2026-12-02` 获用户签字冻结，正式放行 Phase 2。
2. **下一激活阶段（Phase 2 S4）**：新会话直接按 [`docs/07-DEVELOPMENT-PLAN.md#S4`](docs/07-DEVELOPMENT-PLAN.md#S4) 执行 `git init`、落地 `.githooks/`（纯 LF）、`tsconfig.base.json`、5 个工程门禁脚本及 `@pcos/contracts`（Layer 0）。
3. **后续阶段（S5–S18）**：严格沿 11 包 DAG 自底向上编码，经 `S14` 双跑对照与 5 项切换 SOP 完成主力切换，最终于 `S18` 达标万级 SLA 并发布 `v1.0.0`。
