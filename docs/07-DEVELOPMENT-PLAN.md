---
id: pcos-doc-07-development-plan
type: plan
title: Personal Cognitive OS（PCOS）全周期开发总计划（S1 ~ S18）
status: active
updated: 2026-12-04
summary: 定义 PCOS S1–S18 分阶段执行卡、防漂移硬上限、启动读白名单、退出门禁与全局进度总控盘。
tags: [plan, roadmap, pcos, anti-drift]
visibility: personal
editable: human-owned
---
# 07 — PCOS 全周期开发总计划与防漂移执行总控盘（S1 ~ S18）
> **全局防漂移天花板**：单会话代码变更 **≤ 2,800 LOC**｜旧代码精读 **≤ 3,500 行**｜工具步数 **≤ 35 步**｜源码单文件 **≤ 600 物理行**（软目标 ≤ 400 / 单函数 ≤ 50，覆盖 `packages/*/src/**` & `scripts/**`）。
> **当前进度**：Phase 1 (`3/3 ✅ 已签字冻结`) · Phase 2 (`11/11 ✅ 已闭环`) · Phase 3 (`4/4 ✅ 已闭环`) · **S1–S18 ✅ 全部完成** · **已发布：`v1.0.0`**（后续内核修复与演进计划统一登记于 [`docs/plans/README.md`](plans/README.md)，首份见 [`09-REMEDIATION-AND-MIGRATION-PLAN.md`](09-REMEDIATION-AND-MIGRATION-PLAN.md)）。

| Stage | Phase | 核心交付范围 | 状态 | 进度（LOC / 旧码行 / 步数） | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- |
| [`S1`](#S1) | Phase 1 | PRD v1.2 冻结、Q1–Q10/H1–H12 全仓同步、开发总计划与热交接 | ✅ Completed | docs only / 0 / ≤35 | pre-git (S4 init) |
| [`S2`](#S2) | Phase 1 | `02-ARCHITECTURE.md` 详设与 6 份 `schemas/*.schema.json` 冻结 | ✅ Completed | 1,655 / 65L / 26 | pre-git (S4 init) |
| [`S3`](#S3) | Phase 1 | `03-UX` / `04-Standards` / `05-Migration` / `06-Acceptance` 冻结 | ✅ Completed | 706 / 354L / 33 | pre-git (S4 init) |
| [`S4`](#S4) | Phase 2 | `git init`、Monorepo 脚手架、门禁脚本/Hooks 与 `@pcos/contracts` | ✅ Completed | 3,081 (incl. tests/CI) / 1,413L / 25 | `v0.1.0` |
| [`S5`](#S5) | Phase 2 | `@pcos/palace-fs`（受限 YAML/Multi-Mount/AssetProvider）与 `@pcos/telemetry` | ✅ Completed | 3,072 (incl. tests) / 65L / 18 | `a18086b`, `0448964` |
| [`S6`](#S6) | Phase 2 | `@pcos/index-engine`（增量 `palace.db`/双 FTS5/`<3` CJK/`<5ms` 惰性） | ✅ Completed | 2,174 (incl. tests) / 1,664L / 26 | `2d29612`, `32f7632` |
| [`S7`](#S7) | Phase 2 | `@pcos/anchor-ast` Part 1（词法掩码与多语言符号提取器） | ✅ Completed | 3,938 (incl. tests) / 2,914L / 22 | `a66eccb` |
| [`S8`](#S8) | Phase 2 | `@pcos/anchor-ast` Part 2（按需验鲜引擎与 Git 变更工具） | ✅ Completed | 2,013 (incl. tests) / 3,285L / 24 | `f5e4790` |
| [`S9`](#S9) | Phase 2 | `@pcos/gatekeeper`（中间件管线/Gate 1.5/安全/ReDoS/密级/快照） | ✅ Completed | 3,225 (incl. tests) / 3,112L / 22 | `ad904ca` |
| [`S10`](#S10) | Phase 2 | `@pcos/runtime-exec`（微工具沙盒 `--self-test` 与双语纠偏信号） | ✅ Completed | 1,771 (incl. tests) / 1,064L / 22 | `ee24217` |
| [`S11`](#S11) | Phase 2 | `@pcos/host-sync`（`HostAdapter`/Antigravity/`pcos-antigravity-hook`/镜像） | ✅ Completed | 2,446 (incl. tests) / 3,104L / 28 | `b5743e1` |
| [`S12`](#S12) | Phase 2 | `@pcos/curator`（双脑 Librarian/5 态演化/Inbox/180d 衰变/偏好三选一） | ✅ Completed | 4,504 (incl. tests) / 0L / ≤35 | `5718bba` |
| [`S13`](#S13) | Phase 2 | `@pcos/mcp-server`（5 工具 Meta-MCP）与 `@pcos/cli`（薄子命令集） | ✅ Completed | 3,347 (incl. tests) / 232L / ≤35 | `11a0621`, `9e6037c` |
| [`S14`](#S14) | Phase 2 | 集成/Windows E2E、Ring 0 主宫殿实例化、双跑对照与 5 项一次性切换 | ✅ Completed | 1,361 (incl. tests) / ≤300L / ≤35 | `4701912`, `f7ec2d6`, `c7f560f`, `v0.2.0` |
| [`S15`](#S15) | Phase 3 | Ring 1 套件：`software-engineering`、`research-learning` 与提取器 | ✅ Completed | 2,320 (incl. tests) / 0L / ≤35 | `6ccda28`, `5c3e1bf`, `5123397`, `d678a2d` |
| [`S16`](#S16) | Phase 3 | Ring 1 套件：`embedded-power-firmware`（含 `kb_lookup_customer`）与 `deliverable-qa` | ✅ Completed | 2,240 (incl. tests) / 2,272L / ≤35 | `836ddb7`, `b317d73` |
| [`S17`](#S17) | Phase 3 | `HostAdapter` 多宿主扩展（Claude/Codex/Cursor/Windsurf）与 `gdrive://` 联邦 | ✅ Completed | 2,525 (incl. tests) / 1,198L / ≤35 | `f92b780`, `cce073d`, `8d93c7f` |
| [`S18`](#S18) | Phase 3 | 万级文档性能压测、全量 AC 验收、旧版清理与 `v1.0.0` 发布 | ✅ Completed | 1,568 (incl. bench/e2e/docs) / 0L / ≤35 | `cd87be1`, `b1bf1cf`, `e5ad42a`, `6159b2c`, `80c6fc3`, `6ec7f50`, `v1.0.0` |

---

## 执行纪律（所有阶段通用）

1. **单卡单会话**：每张执行卡独立开新会话执行，严格禁止顺手跨卡提前编码或顺手重构无关文件。
2. **完工必更双锚**：每完成一张卡，必须同步更新本文件顶部总控盘与对应卡片进度行，并更新热交接单 `${HOME}/.gemini/handoffs/Personal-Cognitive-OS/PROJECT_STATE.md`（≤ 120 行）指向下一张卡。
3. **禁触现有目录红线**：全阶段严禁改动 `${WORKSPACE_ROOT}/legacy-docs`、`${WORKSPACE_ROOT}/staging`、`${WORKSPACE_ROOT}/EvoKernel`、`${EMPLOYER_KB_ROOT}`、`${WORKSPACE_ROOT}/firmware-repos`（S14 仅在用户显式核准后切换本机 `${HOME}/.gemini` 与 `chat-copilot` 配置文件，上述 5 个既有目录全程零触碰）。

---

## Phase 1：自顶向下蓝图与契约冻结（S1 ~ S3）

<a id="S1"></a>
### S1
**PRD v1.2 冻结、全仓契约对齐与计划建档**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 1 | ✅ Completed | `docs` | docs only | 0 | ≤35 | pre-git (H10-A) |

- **范围与交付**：冻结 [`01-PRD.md`](01-PRD.md) 为 v1.2（Q1–Q10 拍板勾选、H1–H12 冻结表、双脑 Librarian 6 步 SOP + Mermaid、5 态演化、多后端 `AssetProvider`、§6.1 实盘核验行数与 EvoKernel 残余模块定性）；同步 Q6（600 物理行，11 文件）、Q8（Phase 2 Antigravity-only，8 文件）、H12-A DAG（[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)）、`palace-template/palace.yaml` 及全仓包/契约/模板/基准 README；创建本文件并注册至 [`docs/README.md`](README.md) 与 [`README.md`](../README.md)；落盘热交接单 `PROJECT_STATE.md`。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（本阶段 0 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/01-PRD.md`、`docs/02-ARCHITECTURE.md`、`docs/04-ENGINEERING-STANDARDS.md`、`palace-template/palace.yaml`、`schemas/README.md`、`README.md`、`docs/README.md`、`AGENTS.md`。
- **退出门禁**：全仓 0 断链；0 处旧单文件行数阈值残留（统一 600 物理行）；全部 7 份 Mermaid 经真实引擎渲染通过；`palace.yaml` 与全部 Frontmatter 经 YAML 解析通过；未执行 `git init`；零触碰外部既有目录。

---

<a id="S2"></a>
### S2
**详细技术架构（`02-ARCHITECTURE.md`）与 6 份 `schemas/*.schema.json` 冻结**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 1 | ✅ Completed | `docs`, `contracts` | 1,655 | 65L (legacy-kb schema.yaml) | 26 | pre-git (H10-A) |

- **范围与交付**：将 [`02-ARCHITECTURE.md`](02-ARCHITECTURE.md) 展开为可编码定稿（受限 YAML 文法、Multi-Mount + `ro`/`gated-rw`、`AssetProvider` URI、`palace.db`/`telemetry.db` DDL、`<5ms` 惰性增量机、AST 按需接口、Gatekeeper 中间件、双脑 Librarian 原语、5 态动态演化、`HostAdapter` + `pcos-antigravity-hook`、Meta-MCP 5 工具契约）；落地 6 份正式 JSON Schema 至 `schemas/*.schema.json`（`core-frontmatter`、`palace-manifest`、`schema-adapter`、`kit-manifest`、`mcp-tools`、`git-commit-policy`）；**必须显式收敛 `palace-template/palace.yaml` 现有深度 3~5 嵌套（`asset_roots.ASSETS_ROOT.*` 与 `mounts[].schema_adapter.value_maps.editable.*`）与 H6-A 受限 YAML 2 层嵌套 Map 规则的兼容性**。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（仅按需只读 `${EMPLOYER_KB_ROOT}/_config/schema.yaml` 65L）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S2`）、`docs/01-PRD.md`（§3/§4/§6/§9）、`docs/02-ARCHITECTURE.md`、`schemas/README.md`、`palace-template/palace.yaml`。
- **退出门禁**：`02-ARCHITECTURE.md` 零 `[待展开]` 残留；6 份 `schemas/*.schema.json` 均通过 `JSON.parse` 与 Draft 2020-12 结构校验；`palace.yaml` 嵌套深度与 H6-A 文法达成零冲突收敛；11 包 DAG 严格无环且与 H12-A 一致；用户签字冻结。

---

<a id="S3"></a>
### S3
**交互规范（`03`）、工程标准（`04`）、迁移计划（`05`）与验收矩阵（`06`）冻结**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 1 | ✅ Completed | `docs` | 706 | 354L | 33 | pre-git (S4 init) |

- **范围与交付**：展开冻结 [`03-UX-INTERACTION.md`](03-UX-INTERACTION.md)（Obsidian 视图、4 行编目单、1 行偏好回执 + 1 秒撤销、偏好冲突三选一、5 态演化、CLI 表格/`--json` 契约）；补齐冻结 [`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md)（`tsconfig.base.json` 严格选项、CI 流水线、600 行与 DAG 规则）；立项冻结 `docs/05-EVOKERNEL-MIGRATION-PLAN.md`（模块级迁移映射、双跑与 5 项一次性切换 SOP）与 `docs/06-TEST-AND-ACCEPTANCE.md`（AC 清单、万级 SLA、Win/POSIX 测试矩阵）。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（仅只读 `${EMPLOYER_KB_ROOT}` AC 文档摘要或目录清单 ≤ 500 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S3`）、`docs/01-PRD.md`（§5/§6/§7/§8）、`docs/02-ARCHITECTURE.md`（目录）、`docs/03-UX-INTERACTION.md`、`docs/04-ENGINEERING-STANDARDS.md`、`benchmarks/README.md`。
- **退出门禁**：`03`/`04` 零 `[待展开]`；`05`/`06` 落地并在 `docs/README.md` 与 `README.md` 转为已冻结状态；全仓 0 断链；Phase 1 蓝图门禁闭环。

---

## Phase 2：工程基建、11 包微内核 MVP 与核心切换（S4 ~ S14）

<a id="S4"></a>
### S4
**`git init`、Monorepo 脚手架、工程门禁脚本与 `@pcos/contracts`（Layer 0）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `tooling`, `contracts` | 3,081 (incl. tests/CI) | 1,413L | 25 | `v0.1.0` |

- **范围与交付**：执行 `git init`（H10-A）与 `.githooks/{commit-msg,pre-push}`（纯 LF）；配置根 `package.json` workspaces、`tsconfig.base.json`、`.github/workflows/ci.yml`；实现 5 个零依赖脚本（`validate-commit-msg.mjs`、`git-context.mjs`、`setup-git-hooks.mjs`、`check-file-limits.mjs` [600 物理行 + 11 包 DAG]、`pre-push-guard.mjs`）；编码 **Pkg Layer 0** `packages/contracts` 全部 TS 类型、错误码与 Schema 校验接口 + 单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（限定 `chat-copilot/scripts/{validate-commit-msg.mjs 547L, git-context.mjs 731L}` + `${EMPLOYER_KB_ROOT}/_tools/pre_push_guard.py 135L` = **1,413L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S4`）、`docs/04-ENGINEERING-STANDARDS.md`、`schemas/*.schema.json`、`scripts/README.md`、`packages/contracts/README.md`。
- **退出门禁**：`tsc --noEmit` 0 错；`node --test packages/contracts/tests/*.test.ts` 全过；`check-file-limits.mjs` 与 `validate-commit-msg.mjs` 自测全过；首笔合规提交落地。

---

<a id="S5"></a>
### S5
**`@pcos/palace-fs` 与 `@pcos/telemetry`（Pkg Layer 1）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `palace`, `telemetry` | 3,072 (incl. tests) | 65L (legacy-kb schema.yaml) | 18 | `a18086b`, `0448964` |

- **范围与交付**：实现 `packages/palace-fs`（严格受限 YAML 子集解析器 [H6-A]、Core 6 Auto-Hydration、Multi-Mount Registry 含 Ring 2 `ro`/`gated-rw`、Read-Time Schema Adapter 兼容 `legacy-kb` 7 字段、多后端 `AssetProvider` URI 吸收 `kb_asset_locate` [H3-A/H8-A]、Windows 原子写 + `expected_sha256` 乐观锁、30 天 `.pcos/trash/`）；实现 `packages/telemetry`（独立 `.pcos/telemetry.db`：召回、门禁审计、写前快照与偏好 1 秒撤销链表）+ 双包单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（仅读 `${EMPLOYER_KB_ROOT}/_config/schema.yaml` **65L**；不读旧 `storage.ts`/`telemetry.ts` 巨石）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S5`）、`docs/02-ARCHITECTURE.md`（§3.1/§3.2）、`schemas/{core-frontmatter,palace-manifest,schema-adapter}.schema.json`、`palace-template/palace.yaml`、`packages/contracts/src/**`。
- **退出门禁**：双包 `node:test` 全绿（含 `legacy-kb` 7 字段零改写投影、`employer` 禁 `gdrive://`、`expected_sha256` 冲突拦截、30 天回收站与偏好撤销回放）；`check-file-limits.mjs` 0 违规。

---

<a id="S6"></a>
### S6
**`@pcos/index-engine` 增量双 FTS5 检索引擎（Pkg Layer 2A）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `index` | 2,174 (incl. tests) | 1,664L | 26 | `2d29612`, `32f7632` |

- **范围与交付**：实现 `packages/index-engine`（独立可重建 `.pcos/palace.db`、`<5ms` 惰性 `mtime/size` + SHA-256 单文件增量 UPSERT/DELETE [H11-A]、双 FTS5 `unicode61`+`trigram`、`<3` 字 CJK 加权回退、双语词典与驼峰拆分、图谱边表 `links`/`caused_by`/`supersedes`、`L0 ≤ 500` / `L1 ≤ 2,000` Token 预算裁切）+ 单测与 `legacy-kb` 只读召回对齐夹具测试。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（限定 `EvoKernel/src/core/lexicon.ts` 707L + `${EMPLOYER_KB_ROOT}/_tools/{build_index.py 227L, mcp_server.py 730L}` = **1,664L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S6`）、`docs/02-ARCHITECTURE.md`（§3.2）、`packages/contracts/src/**`、`packages/palace-fs/src/index.ts`。
- **退出门禁**：单测全过；单文件增量更新 ≤ 50ms；无变更惰性检测 `< 5ms`；`employer-kb` 267 篇只读挂测 0 源文件修改且核心查询 Top-5 对齐 ≥ 95%；`check-file-limits.mjs` 0 违规。

---

<a id="S7"></a>
### S7
**`@pcos/anchor-ast` Part 1：词法掩码与多语言符号提取（Pkg Layer 2B-1）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `ast` | 3,938 (incl. tests) | 2,914L | 22 | `a66eccb` |

- **范围与交付**：拆解迁移 EvoKernel 词法掩码与符号提取，按语言拆分为独立 ≤ 600 物理行模块（`lexical-mask.ts`、`extract-c-cpp.ts` [含 ARM MCU / 16-bit DSP 宏与续行注释]、`extract-ts-js.ts`、`extract-python.ts`、`extract-rust.ts`、`symbol-registry.ts`）+ 多语言回归单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（严格限定 `EvoKernel/src/core/memory/lexical-mask.ts` 925L + `symbol-extractor.ts` 1,989L = **2,914L**；禁止读 `freshness-verifier.ts`）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S7`）、`docs/02-ARCHITECTURE.md`（§3.3）、`packages/anchor-ast/README.md`、`packages/contracts/src/**`。
- **退出门禁**：C/C++/TS/JS/Py/Rust 符号提取与注释续行边界单测 100% 通过；所有源文件 ≤ 600 物理行；仅依赖 `@pcos/contracts`。

---

<a id="S8"></a>
### S8
**`@pcos/anchor-ast` Part 2：按需验鲜引擎与 Git 变更溯源（Pkg Layer 2B-2）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `ast` | 2,013 (incl. tests) | 3,285L | 24 | `f5e4790` |

- **范围与交付**：拆解迁移 EvoKernel 验鲜引擎与 Git 变更工具（拆分为 `freshness-verifier.ts`、`signature-diff.ts`、`git-diff-utils.ts`、`freshness-cache.ts`），实现仅对含 `code_anchors` 卡片按需触发（无锚点零开销直通）与 `stale` 漂移报告生成 + 单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（严格限定 `EvoKernel/src/core/memory/freshness-verifier.ts` 2,705L + `git-utils.ts` 580L = **3,285L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S8`）、`docs/02-ARCHITECTURE.md`（§3.3）、`packages/anchor-ast/src/**`。
- **退出门禁**：签名变更检出 `stale`、注释修改不误报、跨仓相对路径解析及非代码卡零开销跳过全部单测通过；`check-file-limits.mjs` 0 违规。

---

<a id="S9"></a>
### S9
**`@pcos/gatekeeper` 可插拔防毒化与安全门禁管线（Pkg Layer 2C）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `gatekeeper` | 3,225 (incl. tests) | 3,112L | 22 | `ad904ca` |

- **范围与交付**：废弃 2,930L `evaluator.ts`，重写为可插拔中间件管线 `GatePipeline`，拆解迁移并补齐：① Gate 1.5 防伪抽象；② 密钥/危险命令扫描；③ ReDoS 静态检测；④ `visibility` 保密隔离（雇主资产禁 `gdrive://` 与禁入 `10-Self/`）；⑤ `policy_level: hard-invariant` 跨环保护（保留 Ring 0 所有者修改/退役权）、三级 `editable` 与 Ring 2 `mode: gated-rw` 白名单校验；⑥ 工作区写前快照与回滚原语 + 全量对抗单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（严格限定 `abstraction-gates.ts` 707L + `security-patterns.ts` 635L + `redos-guard.ts` 452L + `workspace-snapshot.ts` 1,318L = **3,112L**；禁读 `evaluator.ts`）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S9`）、`docs/02-ARCHITECTURE.md`（§3.4）、`packages/contracts/src/**`、`packages/palace-fs/src/index.ts`。
- **退出门禁**：防伪抽象、密钥/ReDoS、保密越界、`gated-rw` 白名单、`hard-invariant` 低环覆盖拦截与 Ring 0 所有者合法退役、快照回滚单测 100% 通过；`check-file-limits.mjs` 0 违规。

---

<a id="S10"></a>
### S10
**`@pcos/runtime-exec` 受控微工具沙盒与双语纠偏信号（Pkg Layer 2D）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `exec` | 1,771 (incl. tests) | 1,064L | 22 | `ee24217` |

- **范围与交付**：拆解迁移 `sandbox.ts` 与 `hook-engine.ts`，实现受控微工具执行器（白名单注册、强制 `--self-test` 退出码 0、5s 超时截断、环境变量净化、Windows 进程树与 POSIX 进程组防逃逸清理、stdout 体积上限截断）与中英文用户纠偏/偏好信号识别器 + Windows 实测单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（严格限定 `EvoKernel/src/core/sandbox.ts` 755L + `hook-engine.ts` 309L = **1,064L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S10`）、`docs/02-ARCHITECTURE.md`（§3.4）、`packages/runtime-exec/README.md`、`packages/contracts/src/**`。
- **退出门禁**：超时强杀无孤儿进程、`--self-test` 失败阻断、未注册命令拒绝、敏感环境变量剥离、双语纠偏信号识别单测 100% 通过；`check-file-limits.mjs` 0 违规。

---

<a id="S11"></a>
### S11
**`@pcos/host-sync` 抽象宿主适配、Antigravity Hook 与实体镜像（Pkg Layer 2E）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `host-sync` | 2,446 (incl. tests) | 3,104L | 28 | `b5743e1` |

- **范围与交付**：定义抽象 `HostAdapter` 接口（Q8-B / H10-A）；Phase 2 深度实现 **Antigravity Adapter**（标记块精准 upsert/clean/rollback）、**模块化 `pcos-antigravity-hook`**（按职责拆分 ≤ 600 物理行/文件，彻底替代现网 2,105L `evo_antigravity_hook.mjs` [H7-A]，含 `<5ms` 惰性 `05-Inbox/incoming/` 与增量索引触发 [H1-A/H11-A]）以及 **Ring 3 确定性实体镜像 + `--check` 漂移检测**（严禁跨根 symlink/Junction）+ 单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（限定 `profile-sync.ts` 596L + `${WORKSPACE_ROOT}/firmware-repos/.shared-agents/sync-plugins.mjs` 403L + `${HOME}/.gemini/config/evo_antigravity_hook.mjs` 2,105L = **3,104L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S11`）、`docs/02-ARCHITECTURE.md`（§3.5）、`packages/host-sync/README.md`、`packages/contracts/src/**`。
- **退出门禁**：Antigravity 标记块往返幂等、Hook `< 5ms` 惰性扫描 `05-Inbox/incoming/`、Ring 3 实体镜像 `--sync`/`--check` 零软链检测单测全过；单文件 ≤ 600 物理行。

---

<a id="S12"></a>
### S12
**`@pcos/curator` 双脑图书管理员原语与 5 态演化引擎（Pkg Layer 3）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `curator` | 4,504 (incl. tests) | 0L | ≤35 | `5718bba` |

- **范围与交付**：全新实现 Executor/Curator 引擎（遵循 H12-A 向下依赖边含 `@pcos/host-sync`）：① 双脑 Librarian 确定性内核原语（去重探针、4 行编目单结构化渲染、按来源 H2-A 路由人类投喂 vs AI 提炼）；② 全生命周期 **5 态动态演化**（`create`/`update`/`supersede`/`move` [含断链自动修复]/`retire`）+ `expected_sha256` 乐观锁 + 写前原子回滚快照 + Ring 2 `mode: gated-rw` 受控回写；③ 明确偏好即时落 `10-Self/` + 宿主同步 + 1 秒撤销、偏好冲突三选一裁决、Ring 0 所有者编辑/退役 `hard-invariant` 流程；④ `05-Inbox/` 批量审阅晋升、180 天衰变审计、重复归并与健康度诊断 + 单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（全新架构，≤ 500 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S12`）、`docs/01-PRD.md`（§4.4/§5.4/§5.5）、`docs/02-ARCHITECTURE.md`（§3.5）、`packages/{palace-fs,index-engine,gatekeeper,host-sync}/src/index.ts`。
- **退出门禁**：5 态演化、并发 `expected_sha256` 冲突与快照回滚、Ring 2 `gated-rw`、偏好 1 秒撤销与三选一冲突、180 天衰变检测、`move` 自动修链、Librarian 权限分流单测 100% 通过；`check-file-limits.mjs` 0 违规。

---

<a id="S13"></a>
### S13
**`@pcos/mcp-server`（5 工具 Meta-MCP）与 `@pcos/cli`（薄子命令）（Pkg Layer 4）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `mcp`, `cli` | 3,347 (incl. tests) | 232L | ≤35 | `11a0621`, `9e6037c` |

- **范围与交付**：实现薄 `packages/mcp-server`（stdio JSON-RPC 暴露 5 正交工具 `pcos_search`/`pcos_inspect` [含 `section/line` 切片、返回 `sha256`、按需 AST 验鲜与 `AssetProvider` 定位]/`pcos_run`/`pcos_propose`/`pcos_curate`，遵循 H12-A 向下边依赖 `anchor-ast` 与 `host-sync`）；实现薄 `packages/cli`（每子命令独立小文件：`init`/`mount`/`unmount`/`index`/`ingest`/`bootstrap`/`doctor`/`stats`/`curate`/`sync-hosts`/`undo-pref`/`migrate`，重写原 `bootstrap`/`audit`/`score` [H12-A]，支持表格与 `--json`）+ 协议/CLI 单测。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（仅参考 `EvoKernel/src/mcp/handlers.ts:49-280` 232L 协议签名；禁读其余巨石）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S13`）、`docs/02-ARCHITECTURE.md`（§3.6）、`schemas/mcp-tools.schema.json`、`docs/03-UX-INTERACTION.md`（CLI 节）、`packages/{curator,anchor-ast,host-sync,runtime-exec}/src/index.ts`。
- **退出门禁**：5 MCP 工具契约校验 100% 通过（严格无第 6 工具）；全部 CLI 子命令 `--json` 与退出码单测通过；11 包全量 `tsc --noEmit` + `check-file-limits.mjs` 0 违规。

---

<a id="S14"></a>
### S14
**跨包集成/Windows E2E、主宫殿实例化与 5 项一次性切换（Phase 2 闭环）**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 2 | ✅ Completed | `multi` | 1,361 (incl. tests) | ≤300L | ≤35 | `4701912`, `f7ec2d6`, `c7f560f`, `v0.2.0` |

- **范围与交付**：编写 `tests/integration/`（Multi-Mount、`employer-kb` 267 篇只读零改写、5 态演化、Gatekeeper、Meta-MCP Token 预算）与 `tests/e2e/`（Windows PowerShell、Hooks、实体镜像 `--check`、30 天回收站与偏好 1 秒撤销）；用 `pcos init` 实例化用户独立 Ring 0 个人私有宫殿并迁入 `10-Self/` 0 号种子；执行短期双跑对照验证；达标后按 Q3-A / H7-A 5 项切换清单一次性切换（`mcp_config.json`、`hooks.json` -> `pcos-antigravity-hook`、`GEMINI.md`、`chat-copilot` 白名单、停用旧 `evo-kernel`/`legacy-kb-mcp`）；打 Phase 2 Annotated Milestone Tag。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（仅核查 `mcp_config.json`/`hooks.json`/`GEMINI.md`/`chat-copilot` 白名单处 ≤ 300 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S14`）、`docs/05-EVOKERNEL-MIGRATION-PLAN.md`、`docs/06-TEST-AND-ACCEPTANCE.md`、`tests/README.md`。
- **退出门禁**：全部单测/集成/Windows E2E 100% 通过；`employer-kb` Top-5 召回重合 ≥ 95% 且 0 源文件修改；Ring 2 `unmount` 后 Ring 0 残余引用 = 0；5 项切换清单实测全绿。

---

## Phase 3：领域套件、多宿主与云盘联邦、万级压测（S15 ~ S18）

<a id="S15"></a>
### S15
**Ring 1 核心套件：`software-engineering`、`research-learning` 与文档提取器**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 3 | ✅ Completed | `kits` | 2,320 (incl. tests) | 0L | ≤35 | `6ccda28`, `5c3e1bf`, `5123397`, `d678a2d` |

- **范围与交付**：落地 `kits/software-engineering`（`kit.yaml`、Greenfield PRD / Brownfield Delta Spec 模板、PRD⇄ADR `caused_by` 反向回流检查器、新仓 `pcos bootstrap` 模板）；落地 `kits/research-learning`（模糊探索追问协议、深度调研置信度模板、费曼学习卡模板、Ring 1 PDF/Office 文档 Extractor 受控微工具，带 `--self-test`，严守微内核零三方依赖 [H5-A]）+ 套件测试。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（≤ 300 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S15`）、`schemas/kit-manifest.schema.json`、`kits/{software-engineering,research-learning}/README.md`、`docs/01-PRD.md`（§5）。
- **退出门禁**：两套件均通过 `kit-manifest.schema.json` 校验；全部微工具通过 `@pcos/runtime-exec` `--self-test`（退出码 0）；`packages/*` 仍 0 三方运行时依赖。

---

<a id="S16"></a>
### S16
**Ring 1 专业套件：`embedded-power-firmware` 与 `deliverable-qa`**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 3 | ✅ Completed | `kits` | 2,240 (incl. tests) | 2,272L | ≤35 | `836ddb7`, `b317d73` |

- **范围与交付**：落地 `kits/embedded-power-firmware`（`kit.yaml`、`legacy-kb` Read-Time Schema Adapter 预设、新机型 `.agents/PROFILE.md` Bootstrap 模板、**`kb_lookup_customer` 受控 `pcos_run` 微工具 [H8-A]**，零硬编码雇主密级）；将原 EvoKernel `tools/deliverable.ts` 拆解剥离落地至 `kits/deliverable-qa`（独立 `.xlsx/.docx` 交付件校验微工具，带 `--self-test`）+ 套件回归测试。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（限定 `EvoKernel/src/tools/deliverable.ts` 2,096L + `legacy-kb-mcp` `kb_lookup_customer` 片段 ~150L = **~2,246L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S16`）、`kits/{embedded-power-firmware,deliverable-qa}/README.md`、`schemas/kit-manifest.schema.json`。
- **退出门禁**：`kb_lookup_customer` 与交付件校验器均通过 `--self-test` 沙盒实测；Gate 1.5 验证套件内 0 雇主密级与 0 具体产品型号硬编码；单文件 ≤ 600 物理行。

---

<a id="S17"></a>
### S17
**多宿主 `HostAdapter` 扩展与个人 `gdrive://` 二级联邦检索**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 3 | ✅ Completed | `host-sync`, `index` | 2,525 (incl. tests) | 1,198L | ≤35 | `f92b780`, `cce073d`, `8d93c7f` |

- **范围与交付**：基于 Phase 2 抽象 `HostAdapter` 实现 Claude Code、Codex、Cursor、Windsurf（含 Windsurf 6,000 字符上限守卫与 Token 预算裁剪，Q8-B）适配器及 E2E 测试；实现个人非密级 `gdrive://` 资产经 `gwscli` / `drivemcp` `fullText` 接口的按需二级联邦搜索（仅以 L1 摘要融合展示，不污染主索引 `palace.db`，且严格隔离 `visibility: employer` 资产，H3-A）。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（限定 `EvoKernel/src/core/profile-import.ts` 602L + `profile-sync.ts` 596L = **1,198L**）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S17`）、`packages/host-sync/src/**`、`packages/palace-fs/src/asset-provider*`、`packages/index-engine/src/index.ts`。
- **退出门禁**：4 扩展宿主标记块同步与 Windsurf 6,000 字符裁剪测试全绿；`gdrive://` 联邦搜索在雇主密级下 100% 拒绝且大二进制零穿 MCP；`check-file-limits.mjs` 0 违规。

---

<a id="S18"></a>
### S18
**万级文档压测、全量 AC 验收、旧版清理与 `v1.0.0` 发布**
| Phase | Status | Scope | Actual LOC | Old-Code Read | Tool Steps | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 3 | ✅ Completed | `tooling`, `docs` | 1,568 (incl. bench/e2e/docs) | 0L | ≤35 | `cd87be1`, `b1bf1cf`, `e5ad42a`, `6159b2c`, `80c6fc3`, `6ec7f50`, `v1.0.0` |

- **范围与交付**：实现 `benchmarks/` 10,000 篇合成宫殿生成与全套 North Star SLA 自动化压测（单文件增量 P95 ≤ 50ms、零守护惰性检测 `< 5ms`、双 FTS5+CJK P95 ≤ 100ms、冷启动全量重建 `< 15s`、`L0+L1 ≤ 2,500 tokens`、`git-context --brief ≤ 1,000ms & ≤ 8,000 chars`）；逐条核验 `docs/06-TEST-AND-ACCEPTANCE.md` 全量 AC；完成 1 个真实项目全周期端到端闭环演练；评估是否立项 Phase 3+ 独立只读外部 UI（Q10-A）；打 `v1.0.0` Annotated Milestone Tag。
- **防漂移天花板**：LOC ≤ 2,800｜旧代码精读 ≤ 3,500 行（≤ 300 行）｜工具步数 ≤ 35 步。
- **启动读白名单**：`docs/07-DEVELOPMENT-PLAN.md`（L1–40 + `#S18`）、`docs/06-TEST-AND-ACCEPTANCE.md`、`benchmarks/README.md`、`docs/01-PRD.md`（§8.2）。
- **退出门禁**：全部 North Star SLA 与 AC 实测 100% 达标；`git-context --lint-history` 0 违规；`check-file-limits.mjs` 0 违规；`v1.0.0` Annotated Tag 签发并更新最终 `PROJECT_STATE.md`。
