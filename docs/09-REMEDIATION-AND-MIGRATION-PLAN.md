---
id: pcos-doc-09-remediation-and-migration-plan
type: plan
title: Personal Cognitive OS（PCOS）v1.0.1 缺陷修复与存量资产迁移计划（R1 ~ R5 · M1 ~ M6）
status: active
updated: 2026-12-07
summary: 完整记录 v1.0.1 缺陷修复（D-01~D-13，D-10 DEFER）的根因、架构边界、最小方案、时间戳与提交台账，以及存量资产向私有 Ring 0 宫殿的迁移闭环。
tags:
  - plan
  - remediation
  - migration
  - pcos
  - traceability
  - v1.0.1
visibility: personal
editable: human-owned
---

# 09 — PCOS `v1.0.1` 缺陷修复与存量资产迁移计划（R1 ~ R5 · M1 ~ M6）

> **计划定位**：承接 [`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md)（S1–S18 `v1.0.0` 已闭环）与 [`08-RELEASE-V1-ACCEPTANCE.md`](08-RELEASE-V1-ACCEPTANCE.md)，并纳入 [`docs/plans/README.md`](plans/README.md) 长期内核变更计划书总索引。本计划仅修复 `v1.0.0` 暴露的真实缺陷并完成存量资产向私有主宫殿的全量迁移，**严守既有 11 包 DAG 架构与能力边界，不新增越界功能**。
> **时间轴（+08:00）**：立项 `2026-12-07` · 动工 `2026-12-07 22:10` · R1–R5 & M1–M5 完工 `2026-12-07 22:55` · 独立红队复审与加固（R6 · D-14~D-17 & 宫殿看板/模板/工具修复）`2026-12-07 23:01` → `2026-12-07 23:40` · **M6 旧目录删除门禁**：待用户在 Obsidian 与实盘会话核验确认后放行。
> **基线与落地**：引擎仓 `2e627bd` (`v1.0.0`) → `v1.0.1` + R6 加固（`538579d`..`80c93f1`） · 私有宫殿仓 `8e6a2bd` → `9603af4` → `2a42806`（已推送 `origin/main`）。

| Card | Phase | 核心交付范围 | 缺陷 / 轨道 | 状态 | 动工 → 完工（+08:00） | Commit / Tag |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| <a id="R1"></a>[`R1`](#R1) | R | 双平台 CI 解锁、POSIX Hook 权限、`bootstrap` 防覆写、基准自检 | D-11 · D-08b · D-12 | ✅ Completed | `22:20` → `22:23` | `dfc2428`, `5d4f946`, `4d44ebc` |
| <a id="R2"></a>[`R2`](#R2) | R | `repo_roots` 运行态注入、骨架 README 降噪、模板目录排除 | D-05 · D-06 · D-08a | ✅ Completed | `22:23` → `22:28` | `4d526f4`, `20776c1`, `a2f443f`, `7f27340`, `5b24057` |
| <a id="R3"></a>[`R3`](#R3) | R | `doctor` 断链与查重误报收敛、`ro` 卷计分隔离 | D-03 · D-04 | ✅ Completed | `22:28` → `22:33` | `8ef02b1`, `9d4b99c` |
| <a id="R4"></a>[`R4`](#R4) | R | `pcos migrate` 重写：旧格式隔离解析、递归收割、AST 验鲜分流 | D-01 · D-02 | ✅ Completed | `22:33` → `22:37` | `f2dec83`, `874d780` |
| <a id="R5"></a>[`R5`](#R5) | R | 版本对齐 `1.0.1`、YAML 标量引号修复、计划书体系与 `v1.0.1` 签发 | D-07 · D-09 · D-08c · D-13 | ✅ Completed | `22:37` → `22:55` | `980538c`, `1a317f6`, `2846e62` (`v1.0.1`) |
| <a id="R6"></a>[`R6`](#R6) | R | 冷态删档/同 Tick 写一致性修复、`migrate`/链接/查重/SLA 加固与宫殿看板模板工具修复 | D-14 · D-15 · D-16 · D-17 | ✅ Completed | `23:01` → `23:40` | `538579d`, `a58a887`, `a3f8298`, `80c93f1` · 宫殿 `2a42806` |
| <a id="M1"></a>[`M1`](#M1) | M | 9 个 `.evo` 源全量干跑分诊与本地对账账本 | 全轨预处理 | ✅ Completed | `22:39` → `22:41` | 本地 `.pcos/migration/ledger-9sources-dryrun.json` |
| <a id="M2"></a>[`M2`](#M2) | M | 规则（51→34 唯一）、技能（20→11 唯一）、工具（21→11 唯一）去重入库 | 第二轨 | ✅ Completed | `22:45` → `22:47` | 宫殿 `9603af4` |
| <a id="M3"></a>[`M3`](#M3) | M | 活跃项目记忆（100 篇，含 77 篇实盘 AST 重锚）与 EvoKernel 历史归档（50+2 篇） | 第三轨 | ✅ Completed | `22:45` → `22:47` | 宫殿 `9603af4` |
| <a id="M4"></a>[`M4`](#M4) | M | 旧外部知识库（267 `.md` + 配置/脚本）原生 Core 6 转换入 Ring 0 并解绑外挂 | 第一轨 | ✅ Completed | `22:42` → `22:45` | 宫殿 `9603af4` |
| <a id="M5"></a>[`M5`](#M5) | M | 宫殿激活、偏好落盘、6 组黄金回归、跨仓 AST 与沉淀/回忆实盘验证及远端同步 | 独立运行验收 | ✅ Completed | `22:47` → `22:50` | 宫殿 `9603af4`（`100/100`） |
| <a id="M6"></a>[`M6`](#M6) | M | 旧外部知识库、EvoKernel 与原 `.evo` 目录人工终审后移除 | 收尾清理 | ⏳ Pending Sign-Off | 待人工核验 | 原目录只读保留未删 |

---

## 1. 架构定位与用户拍板决策（Frozen Decisions）

| 锚点 | 问题 | 最终拍板结论（2026-12-07 用户明确确认） | 影响卡片 | 状态 |
| :---: | :--- | :--- | :--- | :---: |
| **A1** | 修复范围与能力边界 | 落地 D-01~D-09、D-11、D-12（并纳入迁移实盘暴露的因果链根因 D-13）；D-10（外置只读 UI）保持 `DEFER` 不越界开发。 | R1–R5 | ✅ 已拍板 |
| **A2** | 存量资产统一落点 | 全部可迁移资产（含原临时知识库 267 `.md` + 配置/脚本、以及 9 个 `.evo` 源全部记忆/规则/技能/工具）统一转为原生 PCOS Core 6 文档迁入用户**私有 Ring 0 宫殿**并同步私有远端；公开引擎仓保持 100% 脱敏零泄漏，不削弱 `confidentiality-gate` 内核不变量。 | M1–M5 | ✅ 已拍板 |
| **A3** | 旧资产删除安全门禁 | 原临时知识库、EvoKernel 与 9 个 `.evo` 目录在迁移与验证全程只读保留；仅在全部资产迁移完成、脱离旧库独立运行正常且用户人工抽检签字确认后，方可执行删除。 | R5 · M6 | ✅ 已拍板 |
| **A4** | 长期内核变更计划书规范 | `07-DEVELOPMENT-PLAN.md` 作为 `v1.0.0` 立项总纲归档不膨胀；后续所有内核变更统一按 [`docs/plans/0000-change-plan-template.md`](plans/0000-change-plan-template.md) 建档登记于 [`docs/plans/README.md`](plans/README.md) 并同步远端，同时沉淀为 `10-Self/` 显式用户偏好。 | R5 · 长期治理 | ✅ 已拍板 |

---

## 2. 缺陷根因、架构边界与最小修复方案台账（D-01 ~ D-13）

| 编号 | 级别 | 现象 | 根本原因（Root Cause） | 最小不破架构修复方案 | 落地 Commit |
| :---: | :---: | :--- | :--- | :--- | :--- |
| **D-01** | P0 | `pcos migrate` 遇旧 `.evo` 崩溃（退出码 2） | 直接调用严格 `PCOS-YAML-1.0` 解析器处理旧流式 JSON `ast_fingerprints: {...}` 且未映射旧字段 | 在 `packages/cli/src/commands/legacy-evo-parser.ts` 隔离实现只读旧格式解析与字段映射，**绝不放宽**内核 `PCOS-YAML-1.0` 约束 | `874d780` |
| **D-02** | P0 | `pcos migrate` 浅扫、硬编码密级、未验鲜分流 | 仅扫一级目录，遗漏 `rules/scoped/`、`skills/*/SKILL.md`、`tools/*/manifest.json`；未接 AST 验鲜与 `--slug`/`--repo`/`--target-mount`/`--visibility` | 在 `@pcos/curator` 暴露 `verifyCodeAnchors` 保持 11 包 DAG 零越层；新增 `migrate-route.ts` 递归扫描、按 AST 验鲜分流并保持 `source_bytes_written = 0` | `f2dec83`, `874d780` |
| **D-03** | P1 | `pcos doctor` 报 543 条断链且 `ro` 卷扣主分 | `findBrokenLinks` 仅查精确 `doc_key`/`rel_path`，未建 Obsidian 短名索引、未回退检查 `ASSETS_ROOT` 附件、未隔离 `ro` 卷计分 | 新增 `packages/curator/src/link-index.ts` 建立同挂载/全局短名与别名索引 + 附件盘面存在性回退；主分仅计可写卷，`ro` 卷单列 `readonly_mount_stats` | `8ef02b1` |
| **D-04** | P1 | 模板文档误报 23 对重复；`doctor` 漏打重复指标 | HTML/表格模板表头拉高 Jaccard 且未区分版本/客户/子模型限定词；`doctor.ts` 未输出 `duplicate_pairs` | 新增 `packages/curator/src/dedup-scoring.ts` 剥离 HTML/表格样板并识别区分性版本/限定词（禁用 CJK Bigram）；`doctor.ts` 补齐 `duplicate_pairs` 与 `--include-ro` | `8ef02b1`, `9d4b99c` |
| **D-05** | P0 | 跨仓 AST 验鲜运行态失效（`stale_anchors: 1`） | `LocalBinding` Schema 缺 `repo_roots`，`loadPalaceConfig` 与 `CuratorContext` 未注入本地仓路径映射 | 在 `schemas/palace-manifest.schema.json`、`@pcos/contracts`、`@pcos/palace-fs`、`@pcos/curator` 贯通可选 `repo_roots`（深度 2，兼容 `PCOS-YAML-1.0`），`pcos_inspect` 自动继承 | `4d526f4`, `20776c1`, `7f27340`, `5b24057` |
| **D-06** | P1 | 14 份骨架 README 占 L0 槽且计入 Inbox 积压 | `palace-template/**/README.md` 缺 Core 6 Frontmatter 水合为 `inbox`；`audits.ts` 将 `05-Inbox` 目录无差别计积压；L0 未过滤 README | 14 份模板 README 补齐 Core 6 (`status: active`)；`audits.ts` 收窄为 `status === 'inbox'`；`search.ts` L0 近期概览过滤 `readme.md` | `20776c1`, `a2f443f`, `7f27340` |
| **D-07** | P2 | 包 / Kit / MCP 默认版本仍为 `0.1.0` | `v1.0.0` 发布时未同步 `package.json`、`kit.yaml` 与 `serverVersion` | 全仓 12 份 `package.json`、`package-lock.json`、4 份 `kit.yaml`、`mcp-server` 默认版本统一为 `1.0.1` 并新增治理回归断言 | `980538c` |
| **D-08** | P1 | `95-Templates` 未排除；`bootstrap` 覆写 `PROFILE.md`；宫殿未激活 | `lazy-sync.ts` 漏排除 `95-Templates/`；`bootstrap.ts` 无条件覆写；实盘宫殿缺首页/模板/Kit 开关 | `lazy-sync.ts` 无条件排除 `95-Templates/`；`bootstrap.ts` 默认保护既有 `PROFILE.md`（加 `--force-profile`/`--no-hooks`）；实盘宫殿全量激活 | `5d4f946`, `a2f443f`, 宫殿 `9603af4` |
| **D-09** | P1 | 旧版清理排期早于数据迁移与独立运行闭环 | `08-RELEASE-V1-ACCEPTANCE.md` §5 仅按日历窗口定义清理条件 | 修订 §5 为“全量迁移独立验收闭环 + 观察窗/人工终审签字”双门禁 | `2846e62` |
| **D-10** | DEFER | 外置只读 WebUI（Q10-A） | 属既定能力边界外，Obsidian + CLI `--json` 已充分覆盖 | 明确 **DEFER**，不在 `v1.0.1` 越界立项 | — |
| **D-11** | P0 | `ubuntu-latest` CI 在 E2E Hook 测试失败并阻断 `benchmark-gate` | 测试临时 `commit-msg` 缺 `0o755`；`.githooks/*` Git 索引为 `100644`；`bootstrap` 未设 POSIX 权限与 `core.hooksPath` | 测试与 `bootstrap` 非 `win32` 赋 `0o755`；`git update-index --chmod=+x .githooks/*` + 100755 回归断言；`bootstrap` 对真实 Git 仓按需设置局部 `core.hooksPath` | `dfc2428`, `5d4f946` |
| **D-12** | P2 | `run-sla-benchmarks.mjs --self-test` 在 SLA-2 偶发/必现失败 | `docs=200` 触发 `<=25` 小挂载逐文件 `stat` 回退；`N=10` 时 `P95` 等价 `P100` 遇单次调度抖动即失败 | `--self-test` 调优为 `docs=300, warmup=3, iterations=20`（真实 P95，连续多轮 7/7 PASS） | `4d44ebc`, `80c93f1` |
| **D-13** | P1 | 迁移实盘暴露 `yaml-stringify` 写 `"-"` 导致往返解析失败（因果链新增） | `formatScalar` 未对以 `-` 或 `?` 开头的标量加引号，数组内 `-` 写成 `- -` 触发 `PCOS_ERR_YAML_UNSUPPORTED` | `packages/palace-fs/src/yaml-stringify.ts` 增加 `^[-?]` 引号规则并补往返单测 | `1a317f6` |
| **D-14** | P0 | `>25` 篇宫殿冷态删档/移档残留幽灵索引行，且同 Tick 覆写或删档漏同步（独立复审实锤） | `buildDirtyDiffPlan` 仅扫描现存文件未比对 `existingDocs` 缺项、未删移除目录的 `mount_dirs`；NTFS 同 15.6ms Tick 写删与原地修改不改目录 `mtime` | `lazy-sync.ts`/`sync-store.ts` 补齐脏目录缺项删除、`deletedDirs` 清理与 `dirtyHints` 强制校验；`curator` 全部写路径透传 `dirtyHints` | `538579d`, `a58a887` |
| **D-15** | P1 | `migrate` 遇多行块标量损坏、且过期记忆入 `05-Inbox` 保留坏锚点致 `doctor` 报错 | `legacy-evo-parser` 将 `\|`/`>-` 误解析为 `[]` 或字面量且未严格匹配独立 `---`；`migrate-route` 将过期记忆的 `code_anchors` 直接写入 `inbox` 卡；`migrate` 静默吞掉 `apply` 拒绝 | 支持 YAML 块标量与严格围栏；隔离态 `inbox` 卡片旧锚点改存 `ext.legacy_evo.legacy_anchors`；透传 `apply` 拒绝详情；`bootstrap` 补非 ASCII slug 回退 | `a3f8298` |
| **D-16** | P1 | 反斜杠与百分号编码相对链接误报断链；编号重复笔记被查重误放行 | `link-index.ts` 未在 `path.posix.join` 前统一斜杠或 `decodeURIComponent`，且遍历资产未跳过构建目录；`dedup-scoring.ts` 裸 `\d{2,4}` 跳过正文查重 | `link-index.ts` 归一化斜杠+安全解码+跳过构建产物目录；`dedup-scoring.ts` 移除裸 `\d{2,4}` 保留显式版本/型号匹配 | `a58a887` |
| **D-17** | P1 | 私有宫殿迁移后 4 份领域看板 Dataview 返回 0 行、48 条旧库链接未改写、4 份模板非 Core 6、3 个硬件/逻辑微工具缺独立索引路径 | 迁移仅改 `FROM` 未把查询字段改写为 `ext.*` 嵌套键；模板沿用旧 Frontmatter；微工具仅查旧 `.evo/index/` | 修正全部 7 段 Dataview 查询、改写 48 条站内双链、清零无效外链、4 份模板升级 Core 6、适配微工具至独立索引（10/10 活跃工具 `--self-test` 全绿）并归档旧内核专用审计脚本 | 宫殿 `2a42806` |

---

## 3. 执行与验证实证记录（Phase R & Phase M）

### 3.1 引擎仓验证（`Personal Cognitive OS` `v1.0.1`）

- `npm.cmd run build` & `npm.cmd run typecheck`：**PASS（0 errors）**
- 实盘全量测试 `npm.cmd test`（含 Live 回归夹具与 R6 新增回归）：**169/169 PASS**（Layer 1 + Tooling 128 + Layer 2/3 Integration & E2E 41，0 fail，0 skipped）
- `npm.cmd run check:limits`：**OK（0 warnings, 0 blocks）**（严守 600 物理行上限、400 行软目标与 11 包 5 层 29 边 DAG）
- `npm.cmd run check:guard`：**OK（0 secrets, 0 hardcoded paths, 0 binary leaks）**
- `npm.cmd run check:commits`：**OK（全部提交 100% 符合 Agent-Native Commit 协议）**
- `node benchmarks/run-sla-benchmarks.mjs --self-test`（`docs=300, warmup=3, N=20`）：连续 3 次 **PASS（7/7 SLAs met，SLA-2 P95 = 2.904~3.222 ms）**

### 3.2 私有 Ring 0 宫殿迁移对账与独立运行实证（`Ring-0-Palace` `9603af4` → `2a42806`）

> 以下仅记录脱敏量化对账统计，具体项目路径与详细逐条账本仅保存在本地 gitignored `.pcos/migration/` 目录中。

| 资产轨道 | 源基线数量 | 迁移落点与处置结论 | 验证结果 |
| :--- | :--- | :--- | :--- |
| **旧外部临时知识库** | 267 `.md` + 3 `.yaml` + 11 `.py` | 261 篇经 `legacy-kb-v1` Schema Adapter 转为原生 Ring 0 Core 6（保留 `ext` 元数据与 `local://${ASSETS_ROOT}` 冷资产映射）入 `80-Domains/`；4 份模板入 `95-Templates/`；2 `.md` + 3 `.yaml` + 11 `.py` 分类归档入 `90-Capabilities/` 与 `99-Archive/`；外部 `mounts` 已清空解绑 | 6 组黄金回归（`<3` 字短词、长子串、代码符号、客户查询微工具、L2 章节切片、冷资产定位）脱离旧库 100% 命中 |
| **9 个 `.evo` 源记忆** | 152 篇（个人/活跃项目 + 历史项目 + FW-1~FW-5） | 100 篇活跃记忆入对应 `70-Projects/<slug>/memories/` 与 `80-Domains/`（其中 **77 篇实盘 AST 重锚为 `fresh`**）；50 篇旧内核历史记忆 + 2 篇停用记忆归档入 `99-Archive/`，并提炼 1 篇常青工程复盘卡入 `80-Domains/` | 152/152 零丢失；跨仓 `pcos_inspect` 抽检多仓锚点 100% `fresh` |
| **9 个 `.evo` 源规则 / 技能 / 工具** | 51 规则 / 20 技能 / 21 工具 + 扩展索引脚本 | 去重后落地 **29 活跃 + 4 归档规则**（1 份自动生成摘要标为由 PCOS 替代）、**10 活跃 + 1 归档技能**、**11 唯一微工具**与扩展脚本（大 JSON 压缩至 `1,605 KB ≤ 2MB` 合规入 Git） | 100% 去重归档，零丢失 |
| **显式偏好与宫殿骨架** | 14 骨架 README + 首页 + 模板 + 新增计划书偏好 | 补齐 14 份 README Frontmatter、落地 `00-Atlas/Home.md` 四宫格与 4 套件全启用；新偏好经 `explicit_preference` 同步宿主并记录 1 秒撤销 ID | `pcos doctor --fix` 实测 **100/100**（`489` 篇索引、`0` 断链、`0` 过期锚点、`0` 重复、`0` 跳过错误）；实时 `pcos_propose`→`pcos_search`→`pcos_curate retire` 闭环通过；热探针 `1.866 ms < 5 ms`；`pre-push-guard` 570 文件 0 错并已推送 `origin/main`（`9603af4`） |

---

## 4. M6 旧目录清理门禁与回滚预案

### 4.1 M6 待人工终审项（当前原目录只读保留，未执行任何删除）

以下旧目录已与 PCOS 主宫殿彻底解绑，但遵循安全可逆原则**暂未删除**，待用户在 Obsidian 中浏览并确认日常对话沉淀与回忆正常后按需清理：
1. 原外部临时知识库目录（全部 267 `.md` + 配置/脚本已原生迁入私有宫殿并推送远端）；
2. `EvoKernel` 旧源码仓与 `${HOME}/.evo/global`；
3. 各项目代码仓下历史 `.evo/` 目录（`FW-1 ~ FW-5` 及 3 个个人仓）；
4. `${HOME}/.gemini/config/evo_antigravity_hook.mjs` 与 `.gemini/backups/`。

### 4.2 回滚预案

- **引擎仓回滚**：通过 `git checkout v1.0.0` 或 `git revert dfc2428^..HEAD` 原子回退至 `v1.0.0`（`2e627bd`）。
- **宫殿仓回滚**：私有宫殿 `origin/main` 保留迁移前基线 `8e6a2bd`，可随时 `git revert 9603af4..2a42806`；本地原目录全程只读未动，零数据丢失风险。
- **偏好 1 秒回滚**：`pcos undo-pref f7e45134-c011-4522-81ee-fc4fadd98f5b` 可在 1 秒内撤销本轮写入的 `pref-kernel-change-plan-traceability` 偏好卡片与宿主同步块。
