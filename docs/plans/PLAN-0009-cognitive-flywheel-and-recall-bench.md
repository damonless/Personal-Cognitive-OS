---
id: pcos-plan-0009-cognitive-flywheel-and-recall-bench
type: plan
title: "PCOS 推进计划书 · PLAN-0009：认知飞轮、召回质量基准与热路径演进"
status: active
updated: 2026-12-27
summary: 分三波跨会话落地防过拟合中英召回准确率基准、双脑异步反思飞轮与衰变去致盲、分层强前缀密钥/公开出口 PII 及 L1 热路径降延，目标发布 v1.5.0。
tags:
  - plan
  - index-engine
  - curator
  - telemetry
  - gatekeeper
  - benchmark
  - traceability
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0009：认知飞轮、召回质量基准与热路径演进（Target: `v1.5.0`）

> **计划编号**：`PLAN-0009` · **文件命名**：`docs/plans/PLAN-0009-cognitive-flywheel-and-recall-bench.md` · **目标版本**：`v1.5.0` · **状态**：`completed`（Wave 1–3 全闭环 · `v1.5.0` 正式发布 · CI `52112690021` 5/5 全绿）
> **基线 Commit**：`d8adc94`（`v1.4.1`） · **立项时间**：`2026-12-24 17:17 +08:00` · **动工时间**：`2026-12-24 17:18 +08:00` · **完工时间**：`2026-12-27 21:02 +08:00`

---

## 1. 背景与问题清单（Why）

`v1.4.1`（`d8adc94`）完成稳定性与出口密钥止血闭环后，围绕检索质量可观测性、跨环知识回织闭环、存量遥测变现与分层安全/热路径延迟，收敛出 5 项高杠杆原生演进项与 1 项沙盒体验微调（保持已完工的 [`PLAN-0001`](0001-ecosystem-workbench-master-plan.md)–[`PLAN-0008`](PLAN-0008-sync-and-gate-hardening.md) 冻结不变）：

| 编号 | 痛点现象与复现条件 | 代码级根本原因（Root Cause） | 优先级 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `EXT-003` | 现有压测仅断言 `SLA-4` 延迟 `<= 100 ms` 且 `results.length > 0`，缺乏对中英混排排序精度、词典外（OOV）泛化、无答案拒识及 `2,000t` 截断存活率的客观回归防线 | `benchmarks/lib/sla-runners.mjs:156-190` 仅抽样 9 条固定词面查询且未计算 `Hit@K`/`MRR`/`NDCG`/`Hit@Budget`，热路径或打分调整缺乏精度护栏 | `P1` | `benchmarks/`<br>`tests/` |
| `EXT-005` | `ring-3` 代码实证记忆沉淀后极少自动回织至 `ring-2` 领域原理卡，且系统缺乏零后台 API Key 的周期性跨环断层、无实证覆盖率与冲突替代议程汇总 | ① `packages/curator/src/propose-dispatch.ts:309-317` 对 `verified_code_memory` 跳过相似原理探测，未产出非阻塞 `ring-2` 挂接提示；② `pcos_curate` 缺乏 `< 1,500t` 紧凑反思简报动作与配套 Ring 1 周回顾工作流 | `P1` | `@pcos/contracts`<br>`@pcos/curator`<br>`@pcos/mcp-server`<br>`kits/research-learning` |
| `EXT-006` | `.pcos/telemetry.db` 已持续记录搜索、钻取与门禁事件却仅用于单卡计数；同时批量文档格式治理刷新 `updated_at` 后，`decay_audit` 无法识别长期零召回的沉睡卡片 | ① `@pcos/telemetry` 仅暴露单键 `getDocRecallStats`（`packages/telemetry/src/events.ts:94-103`），缺批量统计与零命中/低钻取盲区聚合；② `packages/curator/src/audits.ts:55-60` 固定采用 `Math.max(updatedMs, recalledMs)` 判定活跃度，被批量改稿时间戳致盲 | `P1` | `@pcos/telemetry`<br>`@pcos/curator` |
| `EXT-004` | 写入期密钥规则仅覆盖 7 类基础模式，而直接盲扩无前缀高熵或 PII 正则会在含哈希/协议帧的技术笔记中制造误报；公开仓出口亦缺专门 PII/内网地址校验 | `packages/gatekeeper/src/security-patterns.ts:20-58` 与 `scripts/pre-push-guard.mjs:35-43`（已达 `396L`）尚未按“全密级强前缀真密钥 vs 公开出口 PII”分层，且双端靠手工对齐易再生漂移 | `P2` | `@pcos/gatekeeper`<br>`scripts/` |
| `EXT-007` | 真实多挂载宫殿 `pcos_search(L1)` 存在同步扫盘开销与低相关性尾卡占用 Token 预算现象 | ① `packages/index-engine/src/tool-recommender.ts:20-50` 每次 L1 搜索同步执行 `readdirSync` 与多文件 `statSync`；② `packages/index-engine/src/search.ts:254-263,294-315` 短 CJK 子串扫表触发偏宽且缺高置信命中后的尾卡分数断崖截断 | `P2` | `@pcos/index-engine` |
| `SBX-P3` | 调用 `pcos_run` 传入拼写近似的未注册 `tool_id` 时，仅返回裸 `not registered` 错误，增加重试轮次 | `packages/runtime-exec/src/sandbox.ts:244-268` 在构造 `PCOS_ERR_NOT_FOUND` 时未附带已注册相近 `tool_id` 提示 | `P3` | `@pcos/runtime-exec` |

---

## 2. 架构定位、跨会话治理纪律与 Non-Goals

- **严守架构不变量**：
  1. **微内核拓扑与双库隔离**：保持 11 包 5 层 29 边零三方运行时依赖 DAG 不变；`.pcos/palace.db` 与 `.pcos/telemetry.db` 物理分离且**零新增 SQLite 表**；Meta-MCP 严格维持 5 个正交工具（`[strict-5-tool-mcp]`）。
  2. **物理行与命名硬门禁**：`packages/*/src/**`、`scripts/**` 与 `kits/**` 严格控制 `<= 400` 物理行（`0` warnings，硬上限 `600L`），单函数 `<= 50L`；严禁使用 `utils` / `helpers` / `common` / `misc` / `shared` 垃圾桶文件名。
  3. **零契约破坏与顺序保护**：`ProposeOutput` 顶层 Schema 零破坏（`verified_code_memory` 挂接建议走非阻塞 `gate_verdict.warnings`）；**必须先合入 Wave 1（`EXT-003`）建立召回精度基准，方可在 Wave 3 实施 `EXT-007` 热路径与截断优化**。
  4. **3-Wave 跨会话执行与逐波独立红队复审纪律**：
     - 为杜绝跨 10+ 包连续改造引发的上下文膨胀与 diff 混杂，本计划强制按 **3 个独立会话对应 3 个 Wave** 推进；
     - **每个 Wave 完工后必须依次通过**：① 本地构建/类型/单测与对应基准门禁 → ② 独立只读 `turn-reviewer`（Mode A）对抗审查签字 `PASS` → ③ 独立原子 Git Commit（禁 `--no-verify`，禁未经授权自动 `git push`）→ ④ 执行 `/project-handoff` 保存单事实状态并切换新会话推进下一 Wave。
- **Explicit Non-Goals（明确不做）**：
  - **不做默认 2 跳图扩展与 `updated_at` 时间过滤（`EXT-001` 维持 `Deferred`/`Declined`）**：高入度 `domain` 节点无向 2 跳会危及 `SLA-4 <= 100 ms` 与 `L1 <= 2,000t`，且 `updated_at` 代表文件维护时间而非事件发生时间。
  - **不做裸 `evidence_count` 计分权重与冷资产原句拷贝（`EXT-002` 原案 `Declined`）**：避免低连通期 Goodhart 刷数与撑爆 `L2 <= 1,500t` 预算，实证覆盖率审计已重塑并入 `EXT-005`。
  - **不做任何后台常驻进程或外部付费 LLM API 裁判/反思调用**：全部基准评分与 `reflect_brief` 均为本地确定性算法，右脑演化仅由宿主会话内 Agent 按需调用 `pcos_propose` 完成。
  - **不在非 `public` 宫殿写入期拦截普通邮箱、手机号、内网 IP 或无前缀高熵哈希串**：严防工程与固件排障笔记误报雪崩。

---

## 3. 分波次最小变更方案（What & How）

### Wave 1（会话 1）：`EXT-003` 防过拟合中英混排召回准确率基准

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `W1-1` | `benchmarks/lib/recall-accuracy-corpus.mjs`（新增，`<= 350L`）<br>`benchmarks/lib/recall-accuracy.mjs`（新增，`<= 350L`） | 在 `os.tmpdir()` 动态构建 100% 脱敏多环合成测试集（含 `ring-0`~`ring-3`、`active`/`superseded`、`peers.cases` 双链、高词面重叠硬负例与预算饱和压力簇），实现四桶评测（`in_lexicon`、`oov_holdout`、`unanswerable`、`dual_path_superseded`）及确定性指标（`Hit@1`、`Hit@5`、`MRR@5`、`NDCG@5`、`Hit@Budget`）与 `DEFAULT_LEXICON` 零重合校验器 | 纯基准新增，零生产包代码修改；`finally` 自动清理临时目录，守 `[zero-synthetic-corpus-in-git]` |
| `W1-2` | `benchmarks/lib/sla-runners.mjs`<br>`benchmarks/run-sla-benchmarks.mjs`<br>`benchmarks/README.md` | 支持 `--accuracy-only`（兼容 `--accuracy` 别名，仅跑 `< 2.5s` 召回准确率套件）及在 `--self-test` / 默认全量压测中联跑召回准确率门禁，失败时输出失败桶明细并以非 0 退出码退出，保持既有 `SLA-1`~`SLA-7` 阈值与 `results` 结构向后兼容 | `run-sla-benchmarks.mjs` 维持 `<= 160L`；既有 `npm.cmd run bench` 7/7 门禁零破坏 |
| `W1-3` | `tests/integration/recall-accuracy-bench.test.ts`（新增） | 在 CI 集成测试层锁定：① `OOV Holdout` 查询词与 `@pcos/index-engine` `DEFAULT_LEXICON`（`synonyms` + `canonicalMap`）**零词条重合硬断言**；② `handlePcosSearch`（默认仅 `active`）与 `executeSearch`（含 `superseded` 降权）双路径排序断言；③ 无答案查询零命中断言与四桶指标底线断言 | 自动纳入 `npm.cmd test` Batch 2 与 `npm.cmd run typecheck` |

### Wave 2（会话 2）：`EXT-005` 双脑反思飞轮 + `EXT-006` 遥测聚合与衰变去致盲

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `W2-1` | `schemas/mcp-tools.schema.json`<br>`packages/contracts/src/types/mcp-tools.ts`<br>`packages/mcp-server/src/tool-manifest.ts` | `CurateInput.action` 新增 `"reflect_brief"`；新增可选字段 `target_mount`、`decay_mode`（`"activity" \| "recall_only"`，默认 `"activity"`）、`grace_days`（`0..365`，默认 `14`）；`ProposeOutput` 保持零结构变更 | 严守 5 工具 Meta-MCP；所有新增参数均为可选，既有调用 100% 兼容 |
| `W2-2` | `packages/telemetry/src/recall-analytics.ts`（新增，`<= 200L`）<br>`packages/telemetry/src/index.ts` | 零新增表结构，基于既有 `recall_events`/`recall_hits`/`gate_events`/`write_snapshots` 提供批量 `getBatchDocRecallStats`（含首次快照时间）、零命中与高曝光零钻取查询聚合、门禁拦截/告警汇总 | `packages/telemetry/src/db.ts` **0 行 DDL 变更**；消除逐卡 N+1 查询 |
| `W2-3` | `packages/curator/src/audits.ts`<br>`packages/curator/src/types.ts` | `runDecayAudit` 支持 `decay_mode: 'activity' \| 'recall_only'` 与 `grace_days`（默认 `14` 天新卡观察宽限期，优先取首次 `write_snapshots.ts` 回退 `updated_at`） | `audits.ts` 控制在 `<= 395L`；默认 `activity` 模式与旧版结果逐位一致 |
| `W2-4` | `packages/curator/src/ring2-suggester.ts`（新增，`<= 120L`）<br>`packages/curator/src/propose-dispatch.ts` | 当 `verified_code_memory` 创建未显式双链 `ring-2` 卡时，在同可见性允许范围内检索 Top-2 `ring-2` 原理候选并写入 `gate_verdict.warnings`（`ring2_weave_hint: ...`）；`propose-dispatch.ts` 仅增 `<= 4L` 调用 | `propose-dispatch.ts` 守住 `<= 400L`；非阻塞提示，不改变 `status: 'applied'` |
| `W2-5` | `packages/curator/src/reflect-brief.ts`（新增，`<= 260L`）<br>`packages/curator/src/curate-dispatch.ts` | 实现只读 `reflect_brief`：汇总未回织 `ring-3` 聚类、`ring-2` 实证分桶覆盖率（`cases`/`asset_refs`/`code_anchors`/`ungrounded`）、漂移/重叠 `supersede` 候选与遥测盲区；硬锁输出 `< 1,500t`；跨密级宫殿在子挂载视角下对无 `doc_key` 归属的零命中查询仅报计数防词条越权泄露 | 只读零副作用，严格遵循挂载与可见性边界 |
| `W2-6` | `kits/research-learning/kit.yaml`<br>`kits/research-learning/workflows/weekly-reflect-and-weave.md`<br>`kits/research-learning/templates/weekly-reflection-agenda.md` | 在默认启用的 `research-learning` 套件中补齐周回顾编排工作流与议程模板（Core 6 合规并通过 Gate 1.5），指导会话内右脑消费 `reflect_brief` 并经 `pcos_propose` 原子回织或 `supersede` | 免改存量 `palace.yaml`，保持 4 个内置套件与 18 处版本锁步拓扑不变 |

### Wave 3（会话 3）：`EXT-004` 分层密钥/出口 PII + `EXT-007` 热路径降延 + `SBX-P3` + `v1.5.0` 封版

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `W3-1` | `packages/gatekeeper/src/secret-pii-rules.ts`（新增，`<= 180L`）<br>`packages/gatekeeper/src/security-patterns.ts`<br>`packages/gatekeeper/src/gates/confidentiality-gate.ts`<br>`scripts/guard-patterns.mjs`（新增，`<= 160L`）<br>`scripts/pre-push-guard.mjs` | ① 写入期与出口共享 ~18 类强前缀零误报密钥（全量通过 `hasUnsafeRegex()`）；② 邮箱、手机号、RFC1918 内网 IP 等 PII 规则仅在 `visibility === 'public'` 写入门禁及 `pre-push-guard.mjs` `public-repo` 模式启用；③ 抽离纯 Node ESM `scripts/guard-patterns.mjs` 使 `pre-push-guard.mjs` 降至 `~315L <= 400L`，并在 `governance-scripts.test.mjs` 建立双端 1:1 规则 ID 与测试向量等价断言 | 零构建直接 `node` 运行；`personal`/`employer` 笔记零 PII 误拦；两主文件均远低于 `400L` |
| `W3-2` | `packages/index-engine/src/tool-recommender.ts`<br>`packages/index-engine/src/search-cutoff.ts`（新增，`123L`）<br>`packages/index-engine/src/search.ts`<br>`packages/index-engine/src/search-scoring.ts`<br>`packages/index-engine/src/lexicon.ts` | ① `tool-recommender.ts` 引入 256 项有界目录 `mtimeMs` + 短 TTL + 文件签名缓存与 >64 KB 限长前缀读；② `search-cutoff.ts`/`search.ts` 收紧 2 字 CJK 全表扫触发并对高置信命中实施基于 `base` 的分数断崖截断（保留跨语言强同义词与 `superseded`/`ring-3`）；③ 同步闭环 `DEF-039`（单复合标识词边界多子词共现 + 单字符前后缀精确门控） | **硬门禁**：100% 通过 Wave 1 `EXT-003` 四桶精度基准（零退化）与 10,000 篇 `SLA-1..7`（`SLA-4 P95=6.405 ms`） |
| `W3-3` | `packages/runtime-exec/src/tool-suggestions.ts`（新增，`120L`）<br>`packages/runtime-exec/src/sandbox.ts`（`357L`） | `PCOS_ERR_NOT_FOUND` 错误消息附带最多 3 个裸名 Damerau-Levenshtein 与严格分层前缀/子串最相近已注册 `tool_id` 提示 | `sandbox.ts` 保持 `<= 380L`；错误码严格保持 `PCOS_ERR_NOT_FOUND` 不变 |
| `W3-4` | 18 处版本锁步文件、`docs/releases/RELEASE-v1.5.0.md`、`README.md`、`docs/plans/README.md` | 执行 `[monorepo-version-lockstep]` 统一升至 `1.5.0`，产出 100% 脱敏 `RELEASE-v1.5.0.md` 并收口计划台账 | 严守公开仓脱敏与提交消息禁哈希规范 |

---

## 4. 执行阶段、跨会话切分与提交台账（Execution & Traceability Ledger）

| 会话 / 阶段 | 负责范围 | 退出门禁（含逐波独立复审） | 动工 → 完工时间（+08:00） | Commit SHA |
| :---: | :--- | :--- | :---: | :---: |
| **Session 1 · `GATE-0`** | `PLAN-0009` 立项建档与 `docs/plans/README.md` 索引注册 | 100% 脱敏，通过 `check:guard` | `2026-12-24 17:17 → 17:39` | 随本计划提交 |
| **Session 1 · `GATE-1` (Wave 1)** | `EXT-003` 防过拟合中英召回准确率基准（仅 `benchmarks/` + `tests/`，零生产源码改动） | `build` + `typecheck` + 全量 `test`（`290/293 pass, 0 fail`）+ `bench --self-test`（`7/7` SLAs + `4/4` 桶）+ `OOV` 零重合断言 + `check:limits/guard` + **独立 `turn-reviewer` (Mode A) 两轮复审 `PASS`** → 独立提交 + 保存 `/project-handoff` 停下 | `2026-12-24 17:18 → 17:39` | `dd1b514` |
| **Session 2 · `GATE-2` (Wave 2)** | `EXT-005`（`reflect_brief` + `ring-2` 挂接提示 + 周回顾工作流/模板）+ `EXT-006`（遥测盲区聚合 + `decay_audit` 去致盲） | 全量单测/集成（`309/312 pass, 0 fail`）+ `< 1,500t` 与跨密级隔离断言 + 全文件 `<= 400L`（`0/0`）+ **独立 `turn-reviewer` (Mode A) 两轮复审 `PASS`** → 独立提交 + 保存 `/project-handoff` 停下 | `2026-12-24 17:50 → 18:55` | `1e6f92d` |
| **Session 3 · `GATE-3/4` (Wave 3 & Release)** | `EXT-004` + `EXT-007` + `DEF-039` + `SBX-P3` + `pcos curate` CLI 参数对齐与 `tool-recommender` 物理路径去重 + 18 处 `1.5.0` 版本锁步 + 26 份活态文档同步 + `RELEASE-v1.5.0.md` | `EXT-003` **零精度回退** + 双端密钥/PII 1:1 等价 + **10,000 篇 `npm.cmd run bench` 7/7 `PASS`** + 全量单测（`327/330 pass, 0 fail`）+ 全文件 `<= 400L`（`0/0`）+ **独立 `turn-reviewer` (Mode A) 二轮复审 `PASS`** + 远端 CI `52112690021` `5/5 PASS` | `2026-12-25 09:44 → 2026-12-27 21:08` | `23cdaf8`, `f7a6f4f`, `ab7f804`, `698046b`, `53ecb6c` |

---

## 5. 全量验证实证（Verification Record）

- **Wave 1（`EXT-003` · Session 1 · `dd1b514`）**：
  - `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors, 11 packages + all test tsconfigs)`
  - `npm.cmd test`: `PASS (Batch 1 216/216, Batch 2 74/77 = 290/293 pass, 0 fail, 3 env skips)`
  - `node benchmarks/run-sla-benchmarks.mjs --self-test`: `PASS (7/7 SLAs + Recall Accuracy 4/4 buckets met: in_lexicon Hit@1=0.90 / Hit@5=1.0 / MRR@5=0.95 / NDCG@5=0.9659 / Hit@Budget=1.0 [trim=1/1, maxT=1939]; oov_holdout OOV=0 overlap, Hit@1=1.0 / Hit@5=1.0 / MRR@5=1.0 / NDCG@5=1.0 / Hit@Budget=1.0 [trim=1/1, maxT=1986]; unanswerable FPR=0 [0/8]; dual_path_superseded pass_rate=1.0 [5/5])`
  - `npm.cmd run check:limits` & `check:guard` & `check:commits`: `limits OK (0 warnings, 0 blocks); pre-push-guard OK (454 files checked, mode=public-repo); check:commits PASS`
  - 独立只读 `turn-reviewer` (Mode A) 终审: **`PASS`**（首轮检出 1 项 `[MEDIUM]` 反作弊 `snake_case`/`patternExpansions`/单字 CJK 盲区与 2 项 `[LOW]` `MRR@5`/预算下界及 CLI 参数明细对齐，二轮复审 3/3 闭环签字 `PASS`）
- **Wave 2（`EXT-005` + `EXT-006` · Session 2 · `1e6f92d`）**：
  - `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors, 11 packages + all test tsconfigs)`
  - `npm.cmd test`: `PASS (Batch 1 234/234, Batch 2 75/78 = 309/312 pass, 0 fail, 3 env skips)`
  - `node benchmarks/run-sla-benchmarks.mjs --self-test`: `PASS (7/7 SLAs + Recall Accuracy 4/4 buckets zero regression: in_lexicon H1=0.90/H5=1/MRR=0.95/NDCG=0.9659/HB=1; oov_holdout OOV=0 & 1/1/1/1/1; unanswerable FPR=0; dual_path_superseded 5/5)`
  - `npm.cmd run check:limits` & `check:guard` & `check:commits`: `limits OK (0 warnings, 0 blocks; recall-analytics.ts 196L, ring2-suggester.ts 118L, reflect-brief.ts 253L, audits.ts 375L, propose-dispatch.ts 396L); pre-push-guard OK (464 files checked, mode=public-repo); check:commits PASS (136 commits)`
  - 独立只读 `turn-reviewer` (Mode A) 终审: **`PASS`**（首轮检出 `mount_ids` 零命中词脱敏与 `since_ts` 钻取窗口同步、存量卡首次非 `create` 快照防致盲与 `runHealthScore` 透传、`reflect_brief` 跨密级实证覆盖率/未回织可见性校验与 `ro` 盲区收口、预览 `docKey` 与跨密级同 `doc_id` 裸双链防遮蔽共 4 项，补齐反例回归单测后二轮复审 4/4 闭环签字 `PASS`）
- **Wave 3 & Release（`EXT-004` + `EXT-007` + `DEF-039` + `SBX-P3` + `v1.5.0` · Session 3 · `23cdaf8` / `f7a6f4f` / `ab7f804` / `698046b`）**：
  - `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors, 11 packages + all test tsconfigs @ 1.5.0)`
  - `npm.cmd test`: `PASS (Batch 1 246/246, Batch 2 81/84 = 327/330 pass, 0 fail, 3 env skips)`
  - `npm.cmd run bench`（10,000 篇 / 44,950 边全量压测）: `PASS (7/7 SLAs + 4/4 Recall Accuracy met: SLA-1 11837.5 ms; SLA-2 P95=3.822 ms [watch=0.078, cold=3.822, hook=3.236]; SLA-3 P50=5.251 ms / P95=12.353 ms / Max=22.001 ms; SLA-4 P50=4.269 ms / P95=6.405 ms / Max=7.994 ms; SLA-5 L0=488t+L1=159t=647t; SLA-6 P95=325.85 ms / 7960 chars; SLA-7 P50=30.344 ms / P95=47.765 ms [CLI=583.924 ms]; EXT-003 in_lexicon H1=0.90/H5=1/MRR=0.95/NDCG=0.9659/HB=1, oov_holdout 1/1/1/1/1 [OOV checked=12], unanswerable FPR=0, dual_path_superseded 5/5)`
  - `npm.cmd run check:limits` & `check:guard` & `check:commits`: `limits OK (0 warnings, 0 blocks; secret-pii-rules.ts 108L, guard-patterns.mjs 85L, pre-push-guard.mjs 297L, tool-recommender.ts 282L, search-cutoff.ts 123L, search.ts 377L, search-scoring.ts 386L, sandbox.ts 357L, tool-suggestions.ts 120L, curate.ts 146L); pre-push-guard --self-test passed (48 vectors) & 473 files OK; 114 Markdown files / 362 links & anchors 0 broken; check:commits PASS`
  - 独立只读 `turn-reviewer` (Mode A) 终审与发布前全景体检: **`PASS`**（首轮检出 9 项均已闭环并通过二轮复审；推送前 CEO 三路全景体检额外发现并闭环 `pcos curate` CLI `reflect_brief`/`decay_mode`/`grace_days`/`target_mount` 参数透传与 `tool-recommender` 同物理 `rootDir` 限定名/裸别名去重，同步刷新 26 份活态架构与包/套件文档）
- **远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate` · Run `52112690021`）**：**`5/5 PASS`**（`governance-gate 12s`、`typecheck 45s`、`test-matrix windows-latest 1m46s`、`test-matrix ubuntu-latest 40s`、`benchmark-gate 26s`；远端 10,000 篇 / 44,950 边压测：`SLA-1 5217.47 ms`、`SLA-2 P95=0.331 ms`、`SLA-3 P50=1.101 ms / P95=1.404 ms`、**`SLA-4 P50=1.18 ms / P95=2.186 ms / Max=3.027 ms`**［较远端 `v1.4.1` `39.275 ms` 提速 **18.0x**］、`SLA-5 649t`、`SLA-6 P95=48.331 ms / 7960 chars`、`SLA-7 P95=7.313 ms / CLI=19.739 ms`、`EXT-003` `4/4 PASS`）

---

## 6. 回滚预案（Rollback Plan）

- **单波次或整计划代码回滚**：3 个 Wave 均保持独立原子 Commit，可随时对任一 Wave 执行 `git revert <wave_sha>`，或整体回退至不可变基线 Tag `v1.4.1`（`d8adc94`）。
- **数据库与配置回滚**：本计划对 `.pcos/palace.db` 与 `.pcos/telemetry.db` 均**零新增表/零破坏性 Schema 迁移**，对 `palace.yaml` **零强制字段变更**；回滚代码后无需迁移脚本，`.pcos/palace.db` 可随时通过 `pcos index --rebuild` 无损重建。
