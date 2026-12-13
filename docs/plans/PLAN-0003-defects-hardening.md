---
id: pcos-plan-0003-defects-hardening
type: plan
title: PCOS 推进计划书 · PLAN-0003：核心引擎、PDF 零依赖提取与宿主同步缺陷加固
status: archived
updated: 2026-12-13
summary: 分三批修复 DEF-001~DEF-008（冷同步、PDF CMap/分页、project_slug、预算裁剪、锚点计分、并发同步、热发现与文档状态）。
tags:
  - plan
  - hardening
  - index-engine
  - pdf-parser
  - host-sync
  - curator
  - runtime-exec
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0003：核心引擎、PDF 零依赖提取与宿主同步缺陷加固（Target: `v1.2.2`）

> **计划编号**：`PLAN-0003` · **文件命名**：`docs/plans/PLAN-0003-defects-hardening.md` · **目标版本**：`v1.2.2` · **状态**：`closed`
> **基线 Commit**：`1b6fb67` · **立项时间**：`2026-12-13 14:15 +08:00` · **动工时间**：`2026-12-13 14:16 +08:00` · **完工时间**：`2026-12-13 14:36 +08:00`

---

## 1. 背景与问题清单（Why）

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | 挂载文档 `>25` 篇时，冷启动增量同步对原地修改的 `.md` 误报 `CLEAN` 漏同步，须手动 `--rebuild` | `packages/index-engine/src/lazy-sync.ts` 对 `>25` 篇冷挂载仅比对父目录 `mtimeMs`，NTFS/POSIX 原地改写文件不更新父目录时间戳 | `P1` | `@pcos/index-engine` |
| `I-02` | 零依赖 PDF 解析器提取中文 PDF 乱码、多字体互盖、缺 `beginbfrange` 数组语法、缺按页切片且默认输出过大 | `kits/research-learning/tools/pdf-parser.mjs` 对无 BOM 的 `ToUnicode` CMap 误退回 `latin1`、全字体共用单一 `Map`、`document-extractor.mjs` 默认 16K 字 / 44KB 上限过高 | `P1` | `kits/research-learning` |
| `I-03` | `pcos_propose`（`verified_code_memory`）无法在顶层指定 `project_slug`，目录名强制绑定 `code_anchors[0].repo_id` | `schemas/mcp-tools.schema.json` 未暴露 `project_slug` 且 `proposeSupersede` 漏传该参数 | `P1` | `@pcos/contracts`, `@pcos/curator` |
| `I-04` | 宿主偏好超预算裁剪按 `doc_key` 倒序从尾部压缩/丢弃，大块画像卡挤掉短操作偏好卡 | `packages/host-sync/src/marker-block.ts` 三级裁剪未按可释放体积权重排序 | `P2` | `@pcos/host-sync` |
| `I-05` | 同分支纯行号偏移（`overall_status: "moved"`, `has_drift: false`）仍被 `runHealthScore` 计入 `stale_anchors` 扣 `-5` 分 | `packages/curator/src/audits.ts` 仅豁免了 `branch_warnings > 0` 情况；`curate-dispatch.ts` 摘要未区分纯行移 | `P2` | `@pcos/curator` |
| `I-06` | 5 宿主并发/冷启 `undo-pref` 在 Windows CI 共享 Runner 上偶发超过 `1000ms` 断言假红 | `syncPreferencesToHosts` 串行写入 5 个宿主文件触发串行 Defender/I/O 抖动，且 CI 单次 E2E 未区分环境抖动 | `P2` | `@pcos/curator`, `tests/e2e` |
| `I-07` | 母仓门面文档留存过时状态（`integrations/README.md` 标 `Reserved`、`packages/README.md` 留 `Phase 1` 注释等） | 里程碑合入后活跃 README 未同步更新 | `P3` | `docs`, `integrations`, `packages`, `palace-template` |
| `I-08` | 运行期向 `90-Capabilities/tools/` 新增或修改微工具须重启 MCP 进程才可被 `pcos_run` 发现 | `packages/mcp-server/src/context.ts` 仅启动时一次性扫描，沙盒缺少未命中惰性刷新与单清单刷新机制 | `P3` | `@pcos/runtime-exec`, `@pcos/mcp-server` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边 DAG、单文件 ≤ 400 物理行软目标 / ≤ 600 行 CI 硬上限、核心包与内置套件零三方运行时依赖、`palace.db` / `telemetry.db` 物理分离、严格 5 工具 Meta-MCP（`tool_count: 5`）、`<5ms` / `≤50ms` / `≤100ms` / `≤1s` 万级 SLA、公开仓零隐私泄露红线。
- **Explicit Non-Goals（明确不做）**：
  - `I-02`（PDF 提取）：不引入第三方 npm 依赖，不自研 `/ObjStm` 对象流解压、外部大体积 Type0 CJK 码表、OCR 或复杂跨页表格版面还原；复杂/高乱码率 PDF 主动降级并提示分流至 `integrations/cataloging-workbench/` 或宿主原生多模态 `read_file`。
  - `I-01`：不在 `enableWatcher: false` 的进程内重复热调用中全盘 `stat` 万篇文件（防止击穿 `SLA-2` `<5ms`）。
  - `I-07`：不修改已冻结的历史文档 `docs/01-PRD.md` 与 `docs/07-DEVELOPMENT-PLAN.md`。

---

## 3. 分批修复与变更方案（What & How）

| 批次 | 涵盖项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :---: | :--- | :--- | :--- |
| **Batch 1** | `I-01`, `I-03`, `I-05`, `I-08` | `schemas/mcp-tools.schema.json`, `packages/contracts/src/types/mcp-tools.ts`, `packages/curator/src/{propose-dispatch,audits,curate-dispatch}.ts`, `packages/index-engine/src/{cold-sync,lazy-sync,index}.ts`, `packages/runtime-exec/src/{tool-registry,sandbox}.ts` | 暴露 `project_slug`；拆分 `cold-sync.ts` 实现进程首扫 `stat`-only 差量比对与 watcher 前置挂接；`stale_anchors` 仅统计 `has_drift !== false`；沙盒新增未命中惰性扫描与单工具清单刷新 | 低风险；保住 `SLA-2 <5ms` 与 Ring 1 优先级/containment/`--self-test` 硬门禁 |
| **Batch 2** | `I-02`, `I-04`, `I-06` | `packages/host-sync/src/marker-block.ts`, `packages/curator/src/preferences.ts`, `tests/e2e/multi-host-and-gdrive-federation.test.ts`, `kits/research-learning/tools/{pdf-cmap,pdf-parser,document-extractor}.mjs` | 按体量降序优先压缩/裁剪偏好卡；互异目标路径并发宿主同步 + CI E2E 抖动阈值；新增 `pdf-cmap.mjs` 修复无 BOM UTF-16BE、数组 `bfrange`、按字体隔离 CMap、分页切片与乱码降级 | 低风险；保留无 `/Pages` 树回退与 `huge.docx` `<64KB` 契约 |
| **Batch 3** | `I-07` + 全量门禁 | `integrations/README.md`, `packages/README.md`, `palace-template/README.md`, `docs/02-ARCHITECTURE.md`, `docs/plans/PLAN-0003-defects-hardening.md`, `docs/plans/README.md` | 刷新活跃 README 与架构文档；执行 12 项严苛验证门禁（含 10k 基准压测、提交规范检查、推送 `origin/main` 与远端 CI 全绿验收） | 零破坏；不触碰冻结历史文档 |

### 严苛验收门禁清单（12-Point Acceptance Gate）

- `AC-P3-01`: `npm.cmd run build` 退出码 `0`
- `AC-P3-02`: `npm.cmd run typecheck` 退出码 `0`
- `AC-P3-03`: `npm.cmd test` 全量 `0` 失败
- `AC-P3-04`: `node kits/research-learning/tools/document-extractor.mjs --self-test` 全向量通过
- `AC-P3-05`: `npm.cmd run check:limits` 严格 `0 warnings, 0 blocks`
- `AC-P3-06`: `npm.cmd run check:guard` 严格 `0 leaks, 0 blocks`
- `AC-P3-07`: `node benchmarks/run-sla-benchmarks.mjs --self-test` 全 `pass`
- `AC-P3-08`: `npm.cmd run bench`（10,000 篇全量压测 `SLA-1 ~ SLA-7`）全部 `pass`
- `AC-P3-09`: `docs/01-PRD.md`、`docs/07-DEVELOPMENT-PLAN.md` 零改动，且 `tool_count === 5`
- `AC-P3-10`: `PLAN-0003` 与 `docs/plans/README.md` 台账闭环
- `AC-P3-11`: `npm.cmd run check:commits` 零违规，`node scripts/git-context.mjs --brief` `<= 8000` 字符
- `AC-P3-12`: `git push origin main` 后远端 GitHub Actions CI（5/5 任务）全绿

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Batch 1 | `2026-12-13 14:16` | `2026-12-13 14:26` | `3119250` | `fix(multi)` (Tier 2) | `build`/`typecheck` 通过；`npm.cmd test` 164/164 + 39/42（3 env-gated skip, 0 fail）；`check:limits` 0 warnings / 0 blocks |
| Batch 2 | `2026-12-13 14:27` | `2026-12-13 14:33` | `ecd65eb` | `fix(multi)` (Tier 2) | `build`/`typecheck` 通过；`npm.cmd test` 166/166 + 39/42（3 env-gated skip, 0 fail）；`document-extractor --self-test` 11/11；`check:limits` 0 warnings / 0 blocks |
| Batch 3 | `2026-12-13 14:33` | `2026-12-13 14:36` | `115a6a0` | `docs(multi)` (Tier 2) | 门面文档与架构文档同步；12 项严苛门禁本地全绿（含 10,000 篇全量 SLA 压测 7/7 PASS） |

---

## 5. 全量验证实证（Verification Record）

- `AC-P3-01` `npm.cmd run build`: 通过（退出码 `0`）
- `AC-P3-02` `npm.cmd run typecheck`: 通过（退出码 `0`）
- `AC-P3-03` `npm.cmd test`: Batch 1 `166/166`（21 suites），Batch 2 `39/42`（4 suites，3 项 Live Legacy KB 因未设 `PCOS_LIVE_KB_ROOT` 按设计跳过），`0` 失败
- `AC-P3-04` `node kits/research-learning/tools/document-extractor.mjs --self-test`: 通过（`11/11` vectors）
- `AC-P3-05` `npm.cmd run check:limits`: `[check-file-limits] OK (0 warnings, 0 blocks)`
- `AC-P3-06` `npm.cmd run check:guard`: `[pre-push-guard] OK (407 files checked, mode=public-repo)`
- `AC-P3-07` `node benchmarks/run-sla-benchmarks.mjs --self-test`: `PASS (7/7 SLAs met)`（300 docs：`SLA-2` P95=`2.792 ms`、`SLA-3` P95=`4.767 ms`、`SLA-4` P95=`4.043 ms`、`SLA-7` CLI=`53.096 ms`）
- `AC-P3-08` `npm.cmd run bench`（10,000 docs, 42,250 edges）: **`PASS (7/7 SLAs met)`**
  - `SLA-1` Cold rebuild: `6565.502 ms`（`< 15,000 ms`）
  - `SLA-2` Lazy unchanged P95: `3.049 ms`（`watch=0.299`, `cold=3.049`, `hook=2.46`, `< 5 ms`）
  - `SLA-3` Single-file incremental upsert P95: `5.952 ms`（`<= 50 ms`）
  - `SLA-4` Dual FTS5 + `<3` CJK + bilingual search P95: `41.784 ms`（`<= 100 ms`）
  - `SLA-5` Zero-context-tax L0+L1: `767` tokens（`L0=483t + L1=284t`, `<= 2,500`）
  - `SLA-6` `git-context.mjs --brief`: `256.719 ms` / `7960 chars`（`<= 1,000 ms` & `<= 8,000 chars`）
  - `SLA-7` Preference undo + host sync: P95=`26.671 ms`, CLI=`392.988 ms`（`<= 1,000 ms`）
- `AC-P3-09` 冻结契约核查: `docs/01-PRD.md` 与 `docs/07-DEVELOPMENT-PLAN.md` `git diff` 为空；`schemas/mcp-tools.schema.json` 保持 `tool_count: 5`
- `AC-P3-12` 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: Run `49077488915`（`115a6a0`）**5/5 全绿**（`governance-gate`、`typecheck`、`test-matrix (windows-latest)`、`test-matrix (ubuntu-latest)`、`benchmark-gate`）

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：按 Batch 逆序 `git revert` 对应 Commit SHA，或整体回退至基线 `1b6fb67`。
- **数据/配置回滚**：本计划不改变 `.pcos/palace.db` / `.pcos/telemetry.db` 磁盘表结构（`.pcos/palace.db` 始终支持 `pcos index --rebuild` 无损重建）；新增 `project_slug` 与 `page_start`/`page_end`/`mode` 均为可选字段，完全向后兼容既有调用方。
