---
id: pcos-doc-04-engineering-standards
type: standard
title: Personal Cognitive OS（PCOS）工程治理、源码规范与 CI 门禁标准
status: active
updated: 2026-12-30
summary: 冻结 Agent-Native Commit 协议、15 个 Scopes、tsconfig 严格编译、600 物理行（含 kits/integrations/assets-template）、11 包 DAG 与双端 18+4 密钥/PII 门禁。
tags:
  - standards
  - commit-protocol
  - tsconfig
  - ci
  - dag
  - anti-monolith
  - s3-frozen
visibility: personal
editable: human-owned
---

# 04 — 工程治理、源码规范与 CI 门禁标准

> **文档状态**：`Phase 1 已冻结（v1.0 · Frozen · 对齐 PRD v1.4 & 02-ARCHITECTURE v1.2）`
> **上游基线**：[`01-PRD.md`](01-PRD.md)（v1.4 Frozen）、[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)、[`../schemas/git-commit-policy.schema.json`](../schemas/git-commit-policy.schema.json)

---

## 1. Agent-Native Commit Message 规范（Git SSOT 三层协议）

本节直接继承并冻结 **Git SSOT 三层协议**（参考 [`../AGENTS.md`](../AGENTS.md) 与 [`../.gitmessage`](../.gitmessage)）。

### 1.1 语言、风格与 Header 契约
- **语言**：全英文、精炼技术风格。严禁添加 `Model:`、`Assisted-by:`、`Co-authored-by: AI` 等归因噪音。
- **Header 格式**（`≤ 72` 字符、祈使句、小写开头、无尾句号）：
  ```text
  <type>(<scope>)[!]: <subject>
  ```
- **提交分级**：
  - **Tier 2（架构/功能/跨边界）**：`feat`、`refactor`、`perf`（以及任意携带 `!` 破坏性标记或 `multi` scope 的提交）。
  - **Tier 1（常规/轻量）**：`fix`、`docs`、`test`、`chore`、`build`、`ci`、`revert`。

### 1.2 15 个无重叠 Canonical Scopes（1:1 映射 Monorepo 物理目录）

| Scope | 独占映射路径 | 说明 |
| :--- | :--- | :--- |
| `contracts` | `packages/contracts/**`, `schemas/**` | 零依赖类型、JSON Schema 与协议契约 |
| `palace` | `packages/palace-fs/**`, `palace-template/**` | 可见布局读写、Multi-Mount、Schema Adapter 与模板 |
| `index` | `packages/index-engine/**` | `palace.db` 增量索引、双 FTS5、CJK 回退与词典 |
| `ast` | `packages/anchor-ast/**` | 多语言词法掩码、符号提取与 AST 防漂移 |
| `gatekeeper` | `packages/gatekeeper/**` | 可插拔质量/安全门禁流水线与工作区快照回滚 |
| `telemetry` | `packages/telemetry/**` | 独立 `telemetry.db`、审计指标与偏好 1 秒撤销 |
| `exec` | `packages/runtime-exec/**` | 受控微工具沙盒（`--self-test`）与双语纠偏信号 |
| `curator` | `packages/curator/**` | 双脑 Librarian 原语、5 态演化、Inbox 晋升、归并、`Supersedes` 折叠与衰变审计 |
| `host-sync` | `packages/host-sync/**` | 抽象 `HostAdapter`（Phase 2 Antigravity + `pcos-antigravity-hook` + 实体镜像；Phase 3 多宿主） |
| `mcp` | `packages/mcp-server/**` | 薄 Meta-MCP 协议路由（`pcos_*` 5 工具） |
| `cli` | `packages/cli/**` | 薄 CLI 命令入口（`pcos` 子命令） |
| `kits` | `kits/**` | Ring 1 内置可组合领域套件 |
| `docs` | `docs/**`, `README.md`, `README.zh-CN.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `packages/README.md` | 全套设计文档、ADR、计划书、公开路线图、根门面文档与静态展示页（`docs/site/**`） |
| `tooling` | `scripts/**`, `.githooks/**`, `.github/**`, `tests/**`, `benchmarks/**`, `AGENTS.md`, `.gitmessage`, `.gitignore`, `.gitattributes`, 根配置文件 | 工程脚本、钩子、CI、跨包测试与性能基准 |
| `multi` | 单次逻辑变更跨 `≥ 2` 个 Scope | 必须附带 `Scopes:` Trailer 显式列举受影响域 |

### 1.3 Body 与原生 Git Trailers 契约
- **Body（Header 后空 1 行）**：必须以 `Why: <motivation or root cause>` 开头，说明意图、根因或约束，**严禁逐行复述 diff**；可选 `- <contract/behavior delta>` 列表。
- **Trailers（Body 后空 1 行）**：
  - **Tier 1 必填**：`Header` + `Why:` + `Verify: <command + observed result, or n/a (<reason>)>`。
  - **Tier 2 必填**：Tier 1 全部要求 + 至少 1 条带稳定 `[kebab-key]` 的架构 Trailer（`Decision:` / `Rejected:` / `Invariant:` / `Supersedes:`）；`multi` 必带 `Scopes:`，`!` 必带 `Breaking:`；`Refs:` 可选。

### 1.4 千次提交 O(1) 冷启动与硬门禁
- **粒度**：1 逻辑变更 = 1 Commit；合入主干前必须压缩 `wip` / `fix typo` 噪音提交。
- **零依赖工具链**：Phase 2 S4 随 `git init` 落地 `scripts/validate-commit-msg.mjs`、`scripts/git-context.mjs`、`scripts/setup-git-hooks.mjs` 与 `.githooks/commit-msg`（通过 `.gitattributes` 锁死 LF，H10-A）。
- **铁律**：**严禁使用 `git commit --no-verify`**；Windows 下统一使用 `git commit -F <msg-file>`。

---

## 2. 反巨石化硬门禁与源码组织规范（Q6-C / H9-A）

| 治理维度 | EvoKernel v0.5 历史反例（实盘） | PCOS 强制门禁标准 |
| :--- | :--- | :--- |
| **单文件行数上限** | 12 个文件 >2,000 行（`cli/index.ts` 4,580L、`handlers.ts` 4,081L） | 物理总行数（`wc -l` / `ReadAllLines`）软目标 **≤ 400 行**，CI **硬上限 600 物理行**（覆盖 `packages/*/src/**` 与 `scripts/**`；`tests/**` 豁免但按场景拆分） |
| **单函数复杂度** | 单函数数百行、多层嵌套分支 | 单函数 **≤ 50 行**，圈复杂度 **≤ 10**，最大嵌套深度 **≤ 3** |
| **模块边界** | 平铺 `src/`、核心与 UI/交付件强耦合 | 11 个独立包严格遵循 DAG，禁止循环依赖与跨层内部文件直引 |
| **禁设垃圾桶文件** | 职责模糊的巨型聚合文件 | **严禁**新建 `utils.ts`、`helpers.ts`、`common.ts`、`misc.ts`、`shared.ts` |
| **运行时依赖** | 零三方运行时依赖（优良基因，**保留**） | Node `>= 22.5` ESM + strict TypeScript + `node:sqlite` + `node:test`，微内核 `packages/*` 零三方运行时 npm 依赖 |

---

## 3. 源码文件、类型、函数与变量命名规范

| 对象 | 命名风格 | 语义规则与反例约束 |
| :--- | :--- | :--- |
| **源码文件 / 目录** | `kebab-case.ts` | 体现唯一职责（如 `incremental-indexer.ts`、`schema-adapter.ts`）；宫殿可见目录统一 `NN-PascalCase` |
| **类型 / 接口 / 类** | `PascalCase` | 接口**禁止** `I` 前缀（用 `MountRegistry` 而非 `IMountRegistry`）；错误类统一 `*Error` 后缀并携带 `PCOS_ERR_*` |
| **函数 / 方法** | `camelCase` | **读写语义分离**：纯查询/解析用 `parse*` / `resolve*` / `find*` / `query*` / `compute*`；写操作用 `write*` / `upsert*` / `apply*` / `mirror*` / `delete*` |
| **布尔变量 / 谓词** | `is*` / `has*` / `can*` / `should*` | 严禁双重否定命名（如 `isNotDisabled`） |
| **常量 / 环境变量** | `UPPER_SNAKE_CASE` | 环境变量统一 `PCOS_*` 前缀（冷资产根占位符为 `${ASSETS_ROOT}`） |
| **MCP 工具 / SQL 表** | `snake_case` | MCP 工具统一 `pcos_<verb>`；SQLite 列名统一 `snake_case` |
| **测试文件** | `*.test.ts` / `*.test.mjs` | 单元测试放 `packages/<pkg>/tests/`，跨包集成与 E2E 放根目录 `tests/` |

---

## 4. TypeScript 工具链与 `tsconfig.base.json` 严格编译标准

- **运行时基线**：Node `>= 22.5.0` ESM（所有 `package.json` 声明 `"type": "module"`、`engines.node: ">=22.5.0"`），使用内置 `node:sqlite` 与 `node:test`；所有 `packages/*/package.json` 的 `dependencies` 必须为空或仅引用 `@pcos/*` workspace 包。
- **工程引用拓扑**：根目录 `tsconfig.json` 组织 11 个包的 `references`（Project References），每个子包 `tsconfig.json` 继承 `tsconfig.base.json` 并配置 `rootDir: "src"`、`outDir: "dist"`。

```json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2023"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "useUnknownInCatchVariables": true,
    "forceConsistentCasingInFileNames": true,
    "isolatedModules": true,
    "composite": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "skipLibCheck": false
  }
}
```

---

## 5. 600 物理行红线与 11 包 DAG 静态门禁规格

S4 落地的零依赖脚本 `scripts/check-file-limits.mjs` 执行以下 4 项确定性检查，任一 `BLOCK` 项失败即返回非零退出码：

### 5.1 物理行、命名与豁免规则
1. **物理行口径（H9-A）**：按 `\r?\n` 切分文件全量物理行（含注释与空行，与 `wc -l` / `ReadAllLines` 一致）。
   - `packages/*/src/**/*.ts`、`scripts/**/*.{mjs,ts}`、`kits/**/*.{mjs,ts,py}`、`integrations/**` 与 `assets-template/**`（跳过 `.venv` 等构建/环境目录）：`> 400` 行输出 `[WARN]`；**`> 600` 行直接 `[BLOCK]`**。
   - `integrations/**` 与 `assets-template/**` 同时执行反向导入校验，严禁相对导入 `packages/*` 微内核内部路径。
2. **垃圾桶文件名禁令**：命中 `utils.ts`、`helpers.ts`、`common.ts`、`misc.ts`、`shared.ts` 直接 `[BLOCK]`。
3. **测试与数据表豁免**：
   - `packages/*/tests/**` 与 `tests/**` 豁免 600 行硬上限，但要求按功能场景拆文件；
   - 静态词典或常量映射表确需超过 600 行时，必须在文件首行声明 `// pcos-limit-exempt: docs/adr/<NNNN>-<slug>.md — <reason>`，且脚本校验该 ADR 文件真实存在。

### 5.2 11 包 5 层 29 边 DAG 合法邻接矩阵（对齐 `02-ARCHITECTURE.md` §2）

脚本同时扫描每个包的 `package.json` 与 `src/**/*.ts` 静态 `import` 语句，强制校验：
- **禁止深层越界导入**：严禁 `import ... from "@pcos/<pkg>/src/..."` 或跨包相对路径 `../../<other-pkg>/src/...`，只允许通过公共包根 `@pcos/<pkg>` 导入。
- **严格依赖邻接表（仅允许下表所列直接依赖，0 环）**：

| 层级 | 包名 | 唯一允许的直接 `@pcos/*` 依赖 |
| :--- | :--- | :--- |
| **Layer 0** | `@pcos/contracts` | （无） |
| **Layer 1** | `@pcos/palace-fs` | `contracts` |
| **Layer 1** | `@pcos/telemetry` | `contracts` |
| **Layer 2** | `@pcos/index-engine` | `contracts`, `palace-fs` |
| **Layer 2** | `@pcos/anchor-ast` | `contracts` |
| **Layer 2** | `@pcos/gatekeeper` | `contracts`, `palace-fs`, `telemetry` |
| **Layer 2** | `@pcos/runtime-exec` | `contracts`, `telemetry` |
| **Layer 2** | `@pcos/host-sync` | `contracts`, `palace-fs`, `telemetry` |
| **Layer 3** | `@pcos/curator` | `contracts`, `palace-fs`, `telemetry`, `index-engine`, `anchor-ast`, `gatekeeper`, `host-sync` |
| **Layer 4** | `@pcos/mcp-server` | `contracts`, `palace-fs`, `telemetry`, `index-engine`, `anchor-ast`, `runtime-exec`, `host-sync`, `curator`（禁接 `cli`） |
| **Layer 4** | `@pcos/cli` | `contracts`, `palace-fs`, `telemetry`, `index-engine`, `gatekeeper`, `host-sync`, `curator`（禁接 `mcp-server`） |

---

## 6. 四层自动化测试金字塔规范

| 层级 | 目录位置 | 运行器与环境约束 | 核心覆盖范围 |
| :--- | :--- | :--- | :--- |
| **Test Layer 1（包内单测）** | `packages/*/tests/*.test.ts` | `node --test`，零网络、零外部盘依赖、内存/临时目录隔离 | `PCOS-YAML-1.0` 解析、Auto-Hydration、双库 DDL、词法掩码、各 Gate 中间件、沙盒超时 |
| **Test Layer 2（跨包集成）** | `tests/integration/*.test.ts` | `node --test`，挂载受控夹具与只读 `${EMPLOYER_KB_ROOT}`（可选环境开关） | Multi-Mount 冲突裁决、`legacy-kb` Schema Adapter 零改写投影、双 FTS5 + `<3` CJK、Meta-MCP 5 工具切片 |
| **Test Layer 3（E2E 与平台）** | `tests/e2e/*.test.ts` | 真实子进程调用 `pcos` CLI 与 Git Hooks（Win + POSIX 双跑） | PowerShell `--json`、`.githooks/commit-msg` 拦截、`pre-push` 守卫、Ring 3 实体镜像 `--check`、1 秒偏好回滚 |
| **Test Layer 4（万级基准）** | `benchmarks/*.mjs` | 固定种子生成 10,000 篇模拟宫殿（P95 统计） | 增量更新 `≤50ms`、惰性检测 `<5ms`、双 FTS5 `≤100ms`、冷重建 `<15s`、`L0+L1 ≤2,500 tokens` |

---

## 7. CI 流水线与本地 Git Hooks 门禁

### 7.1 本地 Git Hooks（`.githooks/`，`.gitattributes` 锁死 LF）
- **`.githooks/commit-msg`**：调用 `node scripts/validate-commit-msg.mjs "$1"`，阻断不合规 Header/Scope/`Why:`/`Verify:` 及 Tier 2 缺失 `[kebab-key]` Trailers。
- **`.githooks/pre-push`**：调用 `node scripts/pre-push-guard.mjs`（正则真源 `scripts/guard-patterns.mjs`，维护 **18 类强前缀密钥**与 **4 类 `public` PII**，与 `@pcos/gatekeeper` `secret-pii-rules.ts` 保持 1:1 等价校验），阻断 `> 2MB` 文件、非文本二进制垃圾、强前缀密钥、公开 PII、本机路径硬编码，并执行 `node scripts/check-file-limits.mjs`（注：`Target: v1.6.0 · PLAN-0011` 已立项将 `pre-push` 扩展为 `--include-untracked` 并将 `docs/site/**/*.js` 纳入 600 行守卫，待实施）。

### 7.2 GitHub Actions CI 流水线（`.github/workflows/ci.yml`）

三平台矩阵 **`ubuntu-latest` × `windows-latest` × `macos-latest`**（Node `22.x`），4 阶段门禁：
1. **`governance-gate`**：运行 `node scripts/check-file-limits.mjs`（600 行 + 11 包 DAG + 零三方运行时依赖检查）、`node scripts/pre-push-guard.mjs` 与 `node scripts/git-context.mjs --lint-history`（历史提交协议校验）。
2. **`typecheck`**：运行 `npm run typecheck`（`tsc -b` 严格类型校验）。
3. **`test-matrix`**：在 Linux、Windows 与 macOS 上运行 Layer 1–3 全量 `node --test` 与 `palacekernel` 单包隔离冒烟测试，显式验证零跨根软链与 CRLF/LF 边界。
4. **`benchmark-gate`**：运行 `benchmarks/` 10,000 篇 `SLA-1`~`SLA-7` 性能回归基线与 `EXT-003` 防过拟合双语召回准确率基准，超阈值即标红阻断。
- **规划扩展（Target: `v1.6.0` · [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)，已立项待实施）**：新增 `tests/tooling/docs-claims.test.mjs` 文档即测试套件，以及仅监听 `docs/site/**` 的路径隔离工作流 `.github/workflows/pages.yml`。

---

## 8. 范围收敛代码评审清单与 Milestone Tag SOP

### 8.1 范围收敛代码评审清单（Scope-Bounded Review）
1. **需求边界**：每行改动是否严格落于当前 Stage 卡片或 Delta Spec 声明的影响半径内？
2. **存量缺陷三级分流**：因果链上游根因（纳入且精确收窄条件）/ 阻塞性存量缺陷（先暂停请示再动）/ 非阻塞存量缺陷（**严禁顺手改写**，仅附 ≤2 行旁注）。
3. **文件与函数健康**：新增或修改文件是否保持 `≤ 400` 软目标（严禁 `> 600`）、单函数 `≤ 50` 行、无 `utils.ts` 类垃圾桶文件？
4. **测试与可逆性**：写操作是否保留写前快照与 `expected_sha256`？变更是否附带对应 Layer 单测或集成测试实证？
5. **可追溯变更计划书**：内核缺陷修复、架构演进或资产迁移是否在 [`docs/plans/`](plans/README.md)（或编号计划书）落盘根因、方案、时间戳、Commit SHA 与验证实证并同步远端？

### 8.2 语义化版本与 Annotated Milestone Tag SOP
- **版本节奏**：`v0.1.0`（S4 工程基建与 `contracts`）→ `v0.5.0`（S14 Phase 2 微内核 MVP 与 5 项切换闭环）→ `v1.0.0`（S18 GA）→ `v1.2.0`（四层生态与开源就绪）→ `v1.3.0`（单仓多环与业务胶囊）→ `v1.4.0`–`v1.4.1`（正交四环、精炼融合与索引/门禁加固）→ **`v1.5.0`**（认知飞轮、`EXT-003` 双语召回基准、分层 18+4 密钥/PII 与 L1 热路径演进）。
- **Milestone Tag 规范**（每 ~25–30 提交或阶段闭环打 Annotated Tag，`≤ 20` 行，供 `scripts/git-context.mjs --brief` 消费）：
  ```text
  PCOS Milestone v0.5.0 — Phase 2 Microkernel MVP & Cutover
  Architecture: 11-package DAG complete; dual SQLite (palace.db + telemetry.db)
  Key-Shifts: [cutover-5-items] switched global MCP/Hooks/GEMINI.md to pcos_*
  Active-Invariants: [600-line-ceiling], [zero-cross-root-symlink], [ro-employer-mount]
  ```

### 8.3 `1 → 2 → 3` 缺陷升格棘轮（Defect-to-Gate Ratchet）与文档即测试纪律

为确保高密度 AI 辅助开发下质量水位线单向抬升、杜绝同类工程失误重复消耗人工审查精力，全仓自 `2026-12-30` 起执行以下刚性演进棘轮：

1. **重大缺陷第 1 次发生（RCA & Traceable Plan）**：造成数据失真、门禁漏检、跨平台崩溃、隐私暴露风险或 SLA 退化的缺陷，必须建档 `PLAN-NNNN` 记录代码级 5-Why 根本原因与最小修复边界；严禁仅凭“编译通过/服务启动”关闭问题，必须附带可复现的数据层或端到端验证实证。
2. **同类缺陷模式第 2 次出现（Targeted Regression Test）**：同一模块或同一反模式第二次出现缺陷时，除修复点位外，必须在 `packages/*/tests/` 或 `tests/` 补充覆盖该模式的正负向量自动化回归单测。
3. **同类缺陷模式第 3 次出现（Mandatory Static CI / Hook Gate）**：任何依靠口头提示或 Markdown 约定仍发生第 3 次的错误类别（如死链、口径漂移、未跟踪脏文件、跨层越界引用），必须升级固化进 `scripts/*.mjs`、`.githooks/*` 或 `tests/tooling/*.test.mjs` 静态门禁，从物理上彻底消除再次合入的可能。
4. **文档即测试与诚实边界（Executable Documentation & Honest Boundaries）**：根 [`AGENTS.md`](../AGENTS.md) 物理总行数硬锁 **`≤ 45` 行**防注意力稀释；公开功能状态严格按 [`ROADMAP.md`](../ROADMAP.md) 四态标签（`Available` / `Optional` / `Experimental` / `Planned`）标注，严禁将未落地规划项混写为现役默认能力，可选集成必须在首屏直白声明不覆盖边界。
