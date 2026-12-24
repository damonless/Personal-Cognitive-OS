---
id: pcos-plan-0008-sync-and-gate-hardening
type: plan
title: "PCOS 推进计划书 · PLAN-0008：索引同步、门禁精度与出口密钥加固"
status: completed
updated: 2026-12-24
summary: 修复 watcher 非 Markdown 重命名 ENOTDIR 锁死、出口密钥正则漂移、空目标回填事务空转、redos-gate 误拦、computePeerGraph 全表扫描与行内反引号双链误提取，发布 v1.4.1。
tags:
  - plan
  - index-engine
  - gatekeeper
  - security
  - bugfix
  - traceability
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0008：索引同步、门禁精度与出口密钥加固（Target: `v1.4.1`）

> **计划编号**：`PLAN-0008` · **文件命名**：`docs/plans/PLAN-0008-sync-and-gate-hardening.md` · **目标版本**：`v1.4.1` · **状态**：`completed`（`v1.4.1` 已发布 · 远端 CI Run `51540000563` 5/5 全绿 · 见 [`RELEASE-v1.4.1.md`](../releases/RELEASE-v1.4.1.md)）
> **基线 Commit**：`f16548a`（`v1.4.0`） · **立项时间**：`2026-12-24 15:20 +08:00` · **动工时间**：`2026-12-24 15:22 +08:00` · **完工时间**：`2026-12-24 15:57 +08:00`

---

## 1. 背景与问题清单（Why）

`v1.4.0`（`f16548a`）完成双仓推送与远端 CI 5/5 全绿后，实盘运行与独立白盒审计共收敛 6 项确定性内核与治理脚本缺陷（2 项 `P1`、4 项 `P2`）。本计划作为聚焦稳定性与安全止血的补丁窗口（`v1.4.1`），保持已完工的 [`PLAN-0001`](0001-ecosystem-workbench-master-plan.md)–[`PLAN-0007`](PLAN-0007-incremental-edge-resolution-sla.md) 冻结不变，并与下一阶段功能演进（`PLAN-0009` / `v1.5.0`）严格解耦：

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `DEF-035` | 挂载目录内任意非 `.md` 文件触发 `rename`（如字节码缓存创建或原子替换 `.json`）后，MCP 读写持续抛 `ENOTDIR: not a directory, scandir ...` 并永久锁死直至重载 | `packages/index-engine/src/lazy-sync.ts:70-74` 将非 `.md` `rename` 路径无条件推入 `state.dirtyDirs`；随后 `cold-sync.ts:173-187`（`buildDirtyDiffPlan` 首发崩溃点）与 `cold-sync.ts:54-63`（`walkMount`）未校验 `st.isDirectory()` 直接调用 `fs.readdirSync`，异常中断 `runLazySync` 使 `lazy-sync.ts:256` 永远无法清除该脏项 | `P1` | `@pcos/index-engine` |
| `DEF-037` | Git Push 出口密钥门禁漏检 `ghp_`/`ghu_`/`ghs_`/`ghr_` GitHub Token 与 `sk-proj-`/`sk-ant-`/`sk-svcacct-`（及含下划线/连字符）API 密钥，出口防线弱于写入门禁 | `scripts/pre-push-guard.mjs:35-37` 仅匹配 `gho_[A-Za-z0-9]{20,}` 与 `\bsk-[A-Za-z0-9]{24,}\b`，与 `packages/gatekeeper/src/security-patterns.ts:29-34` 存在规则漂移 | `P1` | `scripts/` |
| `DEF-034` | 当索引库存在非空但 `normalizeTargetRef` 归一化为空的 `target_ref`（如 `#heading`、`\|alias` 或空白双链）时，每次增量同步重复触发 2 次空转写事务且永不收敛 | `packages/index-engine/src/edge-resolver.ts:140-165` 在 `alias_index_ready === '1'` 时仍探测 `target_key = '' AND target_ref != ''`，而 `backfillEdgeTargetKeys` 仅对非空归一化结果执行 `UPDATE` | `P2` | `@pcos/index-engine` |
| `DEF-036` | 普通 Markdown 技术文档含除法公式（`(a / b) + (c / d)`）、C/JS 块注释（`/* ... */`）、斜杠短语或同行的多反引号跨度时，经 `pcos_propose` 更新触发 `PCOS_ERR_REDOS_REJECTED` 误拦截 | ① `packages/gatekeeper/src/gates/redos-gate.ts:9-20` 对启发式 `source === 'literal'` 的 `new RegExp` 语法错误直接硬拦截；② `redos-guard.ts:336-365` 未按围栏语言限制 JS 字面量扫描、放行标识符+空格后的除法 `/`、且第 361 行裸反引号正则在多反引号跨度下错位吞噬普通正文 | `P2` | `@pcos/gatekeeper` |
| `DEF-038` (Part ①) | 每次调用 `pcos_inspect` 计算 1 跳邻域图时均全表扫描 `documents` 并构建全库 `Map`，万级宫殿存在显著读放大 | `packages/index-engine/src/edge-resolver.ts:323-325` 在 `computePeerGraph` 中无条件执行 `SELECT ... FROM documents`，未限定为 `outRows`/`inRows` 邻域集合 | `P2` | `@pcos/index-engine` |
| `WIKI-01` | Markdown 行内反引号代码跨度中的示例双链（如 `` `[[example]]` ``）被误提取为图谱边，在 `pcos doctor` 中制造误报断链 | `packages/index-engine/src/markdown-extract.ts:87-102` 的 `collectWikiLinks` 仅跳过围栏代码块，未在匹配 `WIKI_LINK_RE` 前剥离行内代码跨度 | `P2` | `@pcos/index-engine` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边零三方依赖 DAG；`packages/*/src/**` 与 `scripts/**` 物理行目标 `<= 400L`（CI 硬上限 `600L`）；单函数 `<= 50L`；`palace.db` / `telemetry.db` 物理分离；Meta-MCP 严格 5 工具；公开仓 100% 隐私脱敏；增量边解析与 `resolveAllEdges` 逐位等价（`[incremental-edge-sla3-parity]`）；18 处版本锁步（`[monorepo-version-lockstep]`）。
- **Explicit Non-Goals（明确不做）**：
  - **明确否决 `DEF-038` Part ②（在 `isHubDoc` 中按入度阈值屏蔽 `domain` 节点）**：`computePeerGraph` 为 1 跳邻域视图且已有 `outbound/inbound <= 8`、`cases <= 6` 硬截断；若按入度屏蔽高引用 `domain` 原理卡，会导致 `ring-3` 案例卡在 `pcos_inspect` 中丢失其核心 `ring-2` 原理锚点，并破坏 `propose-guards.ts` 的 Ring 2 非枢纽双链校验。高入度抑制归属未来多跳图遍历策略，不在本计划改动。
  - 不在本补丁窗口引入功能拓展（召回准确率基准、反思简报、遥测聚合、15–20 类密钥扩充与 L1 热路径调优统一归口后续 `PLAN-0009` / `v1.5.0`）。
  - 不变更 MCP 工具输入/输出 Schema、CLI 参数或 `palace.yaml` Schema；不放松 10,000 篇 SLA 阈值。

---

## 3. 最小修复与变更方案（What & How）

| 编号 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `DEF-035` | `packages/index-engine/src/lazy-sync.ts`<br>`packages/index-engine/src/cold-sync.ts` | ① `attachMountWatcher` 对非 `.md` `rename` 先 `statSync`，仅目录（或 `ENOENT` 已删除路径）加入 `dirtyDirs`，直接过滤在盘普通文件；② `buildDirtyDiffPlan` 与 `walkMount` 均先校验 `st.isDirectory()`，对 `readdirSync` 捕获 `ENOTDIR`/`ENOENT` 安全跳过；③ `deletedDirSet` 仅在 `existingDirs` 未传入或命中已追踪目录/前缀时记录，避免临时文件删除触发无效写事务 | 零接口变更，保持 `DEF-010` 异常不提前清脏队列不变量；文件行数维持 `<= 400L` |
| `DEF-034` | `packages/index-engine/src/edge-resolver.ts` | 在 `ensureAliasIndexReady` 中当 `alias_index_ready === '1'` 时直接返回（移除 `hasBlankKey` 重复探测）；`sync-store.ts`、`kit-projector.ts`、`db.ts`（空库置位）与 `!ready` 单次全量回填已完整覆盖全部写入口，彻底收敛且减少热路径查表开销 | 向后兼容旧库升级；全量/增量路径仍保留 `edge.target_key \|\| normalizeTargetRef(...)` 兜底 |
| `DEF-038` (Part ①) | `packages/index-engine/src/edge-resolver.ts` | 重构 `computePeerGraph`：先按索引查询 `outRows` 与 `inRows`，收集去重后的邻域 `doc_key` 集合，复用 `queryRowsByChunkedIn` 按 `WHERE doc_key IN (...)` 点查 `PeerDocMeta`（零邻居时直接短路跳过 `documents` 查询） | 输出结果与排序逻辑 100% 逐位一致；复杂度由 $O(N)$ 降至 $O(\text{deg}(v))$ |
| `WIKI-01` | `packages/index-engine/src/markdown-extract.ts` | 新增线性 $O(n)$ `stripInlineCodeSpans(line)` 辅助函数（按 CommonMark 规则匹配单/多反引号跨度，未闭合反引号原样保留防吞真实双链），在 `collectWikiLinks` 匹配 `WIKI_LINK_RE` 前剥离行内代码 | 无回溯 ReDoS 风险；仅影响行内反引号内伪双链，真实双链 100% 保留 |
| `DEF-036` | `packages/gatekeeper/src/gates/redos-gate.ts`<br>`packages/gatekeeper/src/redos-guard.ts` | ① `redos-gate.ts` 仅对显式来源（`ctx.regex_patterns`/`ext.*`/`new RegExp`/`re.compile`）因 `SyntaxError` 拦截，启发式 `literal` 编译失败视为非正则直接跳过，仅有效编译且 `hasUnsafeRegex` 为真时拦截；② `redos-guard.ts` 按围栏语言仅对 JS/TS/regex/无标签代码块运行 `litRe`（`new RegExp`/`re.compile` 仍全语言扫描），收紧 `litRe` 前置边界排除 `/*` 注释与标识符后的除法 `/`；③ 行内代码改在 `proseWithoutFences` 上用线性 CommonMark 反引号扫描器提取，根除多反引号错位吞噬正文 | 保持所有真实 ReDoS 向量拦截能力零退化；`redos-guard.ts` 维持 `<= 400L` |
| `DEF-037` | `scripts/pre-push-guard.mjs`<br>`tests/tooling/governance-scripts.test.mjs` | 将 `SECRET_PATTERNS` 中的 GitHub Token 与 OpenAI/API `sk-` 正则对齐 `security-patterns.ts`（覆盖 `gh[pousr]_[A-Za-z0-9_]{20,}` 与 `\bsk-(?:proj-\|ant-\|svcacct-)?[A-Za-z0-9_-]{20,}`），并在 `governance-scripts.test.mjs` 扩充动态向量回归用例（同步微调 `tests/e2e/multi-host-and-gdrive-federation.test.ts:229` 模拟串防误报） | `pre-push-guard.mjs` 维持 `396L <= 400L` 与零三方依赖；动态拼串避免脚本自匹配 |
| 回归测试 | `packages/index-engine/tests/*`<br>`packages/gatekeeper/tests/security-and-redos.test.ts`<br>`scripts/pre-push-guard.mjs` | 补齐 6 项缺陷的定向正/反例单测，验证 `ENOTDIR` 免疫、零空转写事务、`computePeerGraph` 邻域等价性、行内多反引号双链过滤、`redos-gate` 零误拦且零逃逸，以及 `pre-push-guard` 密钥检出 | 仅新增测试断言 |
| 版本与发布 | 18 处版本锁步文件、`docs/releases/RELEASE-v1.4.1.md`、`README.md`、`docs/plans/README.md` | 按 `[monorepo-version-lockstep]` 统一升至 `1.4.1`，发布 100% 脱敏 `RELEASE-v1.4.1.md` 并更新计划索引 | 严守公开仓零隐私与提交消息禁哈希规范 |

---

## 4. 执行阶段与提交台账（Execution & Traceability Ledger）

| 阶段 | 负责轨道 | 目标与门禁 | 动工 → 完工时间 | Commit SHA |
| :---: | :--- | :--- | :---: | :---: |
| Stage 1A | `@pcos/index-engine` | 落地 `DEF-035`、`DEF-034`、`DEF-038 (Part ①)`、`WIKI-01` 及定向单测（含转义反引号修复） | `2026-12-24 15:22 → 15:45` | `019f1a2` |
| Stage 1B | `@pcos/gatekeeper` + `scripts/` | 落地 `DEF-036`（含 `litRe`/`inlineRe` 回溯消除与 `d` 标志）、`DEF-037` 及动态向量回归测试 | `2026-12-24 15:22 → 15:46` | `019f1a2` |
| Stage 2 | `multi` + `docs` | 18 处 `[monorepo-version-lockstep]` 升至 `1.4.1`，产出 `RELEASE-v1.4.1.md` 与文档索引 | `2026-12-24 15:27 → 15:48` | `3d509ae` |
| Stage 3 | QA 全量门禁 | `build`、`typecheck`、全量 `test`（`287/290`，`0` fail）、**10,000 篇 `bench`（7/7 SLA）**、`check:limits`、`check:guard`、`check:commits` | `2026-12-24 15:28 → 15:47` | `019f1a2` / `3d509ae` |
| Stage 4 | 独立红队审查 | 独立只读 `turn-reviewer`（Mode A）两轮复核并闭环 3 项检出后签字 **`PASS`**（7/7 项全绿） | `2026-12-24 15:35 → 15:45` | `019f1a2` |
| Stage 5 | 放行交付 | 推送 `origin/main` 获远端 CI Run `51540000563` `5/5 PASS`、打并推送 Annotated Tag `v1.4.1`、发布 GitHub Web Release（`v1.4.0` + `v1.4.1`） | `2026-12-24 15:52 → 15:57` | `47b6063` (`v1.4.1`) |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: `PASS (0 errors, 11 workspace packages + all test tsconfigs)`
- `npm.cmd test`: `PASS (Batch 1 216/216, Batch 2 71/74 = 287/290 pass, 0 fail, 3 env skips)`
- `npm.cmd run bench`（10,000 篇全量 North Star SLA）: `PASS (7/7 SLAs met: SLA-1 11690.126 ms, SLA-2 P95=4.254 ms, SLA-3 P50=5.277 ms / P95=15.108 ms / Max=16.201 ms, SLA-4 P50=5.496 ms / P95=53.75 ms, SLA-5 647t, SLA-6 P95=357.606 ms / 7960 chars, SLA-7 P95=42.982 ms / CLI=714.882 ms)`
- `npm.cmd run check:limits` / `check:guard` / `check:commits` / `node scripts/pre-push-guard.mjs --self-test`: `limits OK (0 warnings, 0 blocks); pre-push-guard OK (450 files checked, mode=public-repo; 18/18 self-test vectors); check:commits PASS (132 commits checked)`
- 独立 `turn-reviewer` Mode A 终审: **`PASS`**（首轮检出 `litRe` 字符类回溯与 `markdown-extract` 转义反引号 2 项 P1，二轮检出 `inlineRe` 最大游程边界 1 项 P1，全部修复复测并补齐 `evilTicks` 前缀微调后终审 7/7 `PASS`）
- 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: **`5/5 PASS`**（Run `51540000563`：`governance-gate`, `typecheck`, `test-matrix (ubuntu-latest)`, `test-matrix (windows-latest)`, `benchmark-gate`；10,000 篇 `SLA-1 5261.423 ms`, `SLA-2 P95=0.311 ms`, `SLA-3 P50=1.204 ms / P95=1.613 ms`, `SLA-4 P95=39.275 ms`, `SLA-5 645t`, `SLA-6 P95=52.316 ms / 7960 chars`, `SLA-7 P95=8.184 ms / CLI=39.292 ms`）

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：`git revert <first_sha>^..<last_sha>` 或回退至不可变基线 Tag `v1.4.0`（`f16548a`）。
- **索引与配置回滚**：本计划不修改 SQLite Schema 与 `palace.yaml` 契约；`.pcos/palace.db` 随时可通过 `pcos index --rebuild` 无损重建。
