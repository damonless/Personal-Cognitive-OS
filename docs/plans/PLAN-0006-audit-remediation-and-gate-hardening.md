---
id: pcos-plan-0006-audit-remediation-and-gate-hardening
type: plan
title: "PCOS 推进计划书 · PLAN-0006：正交四环与融合管道红队审计缺陷加固"
status: completed
updated: 2026-12-22
summary: 针对 PLAN-0005 落地后的红队审计结果，分 Wave B1/B2 修复 DEF-015~DEF-030 共 16 项安全、门禁、检索、宿主同步与契约缺陷，并完成 v1.4.0 锁步。
tags:
  - plan
  - security
  - gatekeeper
  - search
  - host-sync
  - traceability
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0006：正交四环与融合管道红队审计缺陷加固（Target: `v1.4.0`）

> **计划编号**：`PLAN-0006` · **文件命名**：`docs/plans/PLAN-0006-audit-remediation-and-gate-hardening.md` · **目标版本**：`v1.4.0` · **状态**：`completed`（`v1.4.0` 已发布 · 见 [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)）
> **基线 Commit**：`fb07cd3` · **立项时间**：`2026-12-21 15:16 +08:00` · **动工时间**：`2026-12-21` · **完工时间**：`2026-12-21 17:25 +08:00`

---

## 1. 背景与问题清单（Why）

针对 [`PLAN-0005`](PLAN-0005-essence-palace-and-orthogonal-rings.md) 落地后开展的正交四环与融合管道红队审计，收敛出 16 项需加固缺陷（`DEF-015` ~ `DEF-030`，已 100% 脱敏），按优先级拆分为 Wave B1（6 项 `P0`）与 Wave B2（10 项 `P1` + `v1.4.0` 锁步）。

### 1.1 Wave B1：P0 安全、门禁与批量事务加固（6 项）

| 编号 | 级别 | 模块锚点 | 现象与复现条件 | 根本原因（Root Cause） |
| :---: | :---: | :--- | :--- | :--- |
| `DEF-015` | `P0` | `@pcos/palace-fs`<br>`adapter-passthrough.ts:43-71`<br>`hydrator.ts:358-380` | 启用读时适配器后，`employer` 挂载文档可通过 `raw['visibility']` 降级为低密级；`raw['asset_refs']` 可绕过 `gdrive://` 机密拦截与 URI 归一化；`CodeAnchor` 与原生字段回退缺少严格校验 | `adapter-passthrough.ts` 未对 `employer` 挂载钳制 `visibility` 下限，未将 `raw['asset_refs']` 路由至 `projectAssetUri`；`hydrator.ts` 对适配器回退的 `CodeAnchor` 与原生字段结构校验不足 |
| `DEF-016` | `P0` | `@pcos/curator`<br>`propose-dispatch.ts:109,148,172` | 非 `ai_distilled` 渠道在未设置 `auto_confirm === true` 时跳过预览直接写入 `update`/`supersede`；`ai_distilled` 渠道可在无人工确认下就地降级或替代活跃正式卡片 | `propose-dispatch.ts` 中 `humanConfirmed` 布尔逻辑反转（应仅在 `auto_confirm === true` 时跳过预览），且未拦截 `ai_distilled` 对活跃正式卡的原地降级与替代 |
| `DEF-017` | `P0` | `@pcos/curator`<br>`propose-batch.ts:129-136,189,208-245` | 跨挂载 `supersede` 可突破 `supersededTarget` 机密上限；变更旧目标前跳过 `action: 'supersede'` Gatekeeper 与 `snapshot-guard`；`ai_distilled` 批量变更绕过预览确认；批内回滚残留脏索引行与新建空目录；dry-gate 放行重复 `docKey`/`absPath` | `propose-batch.ts` 缺失 `employer-mount-confidentiality-ceiling` 校验、旧目标 `hard-invariant` `owner_override` 与写前快照守卫、`ai_distilled` 预览门控、回滚重同步/空目录清理及批内唯一键校验 |
| `DEF-018` | `P0` | `@pcos/gatekeeper`<br>`fidelity-gate.ts:21-63,74-125` | 省略 `fact_ledger` 时可绕过 `>=2` 非枢纽互链防孤岛门禁；自链或重复词干/路径引用可凑数；数值比较符反转校验仅依赖裸子串 `includes()`，漏检 `<`/`<=` 与 `>`/`>=`/`!=` 反转 | `fidelity-gate.ts` 将互链门禁耦合于 `fact_ledger` 存在性，未基于 `palace.db` 活跃文档与同批新文档 ID 校验去重（排除自链与重复引用），且比较符校验缺乏数值+单位词界匹配 |
| `DEF-019` | `P0` | `integrations/cataloging-workbench`<br>`stage_probe.py:50-80` | 编目暂存探针绕过 CLI 直连 `.pcos/palace.db`（违反 `[cataloging-zero-microkernel-coupling]`），且未做 `mount_id`/`visibility` 隔离，导致 `employer` 卡片/工具泄漏至 `personal` 暂存探针 | `stage_probe.py` 直接执行 `sqlite3.connect(.pcos/palace.db)` 查库且未按挂载和可见性边界过滤，需改为调用挂载作用域的 `pcos search --json` CLI 输出 |
| `DEF-020` | `P0` | `@pcos/index-engine` + `@pcos/mcp-server`<br>`search.ts`, `search-scoring.ts:98-104`, `handle-search.ts:84-94,115` | 缺省 `repo_id` 全局检索未落实 `ADR-0002 D3` 的 `peers.cases` 折叠，出现 `ring-3` 案例排序压过 `ring-1/2` 原理卡或未显式锁定 `repo_id` 时被静默跨仓屏蔽 | `search.ts`、`search-scoring.ts` 与 `handle-search.ts` 尚未实现缺省 `repo_id` 下将关联 `ring-3` 折叠至 `ring-1/2` `peers.cases` 的分组与降权策略 |

### 1.2 Wave B2：P1 环级、套件、检索、宿主同步、编目台与契约修复（10 项）

| 编号 | 级别 | 模块锚点 | 现象与复现条件 | 根本原因（Root Cause） |
| :---: | :---: | :--- | :--- | :--- |
| `DEF-021` | `P1` | `@pcos/palace-fs` + `@pcos/gatekeeper`<br>`ring-deriver.ts:39,51-75`, `abstraction-gate.ts:18-40` | 非 `10-kits/` 或 `personal` 的非 owner `20-Packs/*` 挂载未触发 `clampPackRing`；owner `90-Capabilities/tools` 丢失 Stage A `model-only` 豁免且 `inbox` 丢失草稿豁免；root/atlas/inbox 计入领域卡数量 | `ring-deriver.ts` 错误收窄了 `clampPackRing` 适用范围；`abstraction-gate.ts` 的 `isKit` 判定与领域卡计数过滤边界有误 |
| `DEF-022` | `P1` | `@pcos/index-engine` + `@pcos/cli`<br>`kit-projector.ts:83-95`, `cli/src/commands/index.ts:17,67,118` | CLI `pcos inspect`、`pcos index` 与 `pcos search --rebuild` 未覆盖虚拟 `kit-*` 文档；禁用套件后虚拟 `kit-*` 索引行未在同步时立即清除 | `cli/src/commands/index.ts` 缺少虚拟 `kit-*` 投影处理；`kit-projector.ts` 在同步阶段未及时清理已禁用的虚拟 `kit-*` 行 |
| `DEF-023` | `P1` | `@pcos/index-engine`<br>`search-scoring.ts:89-92`, `cjk-tokenizer.ts:27,49,53-57`, `search.ts:145-147,208` | 单词库扩展命中绕过查询覆盖率阈值；跨词伪二元组惩罚多词 CJK 查询；过滤在 `LIMIT` 与 BM25 最大值归一化后执行；`ring-0` 等连字符数字词元被拆断 | `search-scoring.ts`、`cjk-tokenizer.ts` 与 `search.ts` 在覆盖率门限、CJK 词界二元组、过滤/归一化顺序及连字符数字词元切分上存在缺陷 |
| `DEF-024` | `P1` | `@pcos/index-engine`<br>`edge-resolver.ts:53-140`, `markdown-extract.ts:120-124`, `sync-store.ts:277-298` | 词干双链解析与 `peers` 输出未优先选择 `status = 'active'` 且排序不稳定；Frontmatter 中的 `[[target|alias]]` 未解析；`purgeMount` 后未重解析关联边 | `edge-resolver.ts` 缺乏 `active` 优先与确定性排序；`markdown-extract.ts` 漏解析 Frontmatter 别名双链；`sync-store.ts` 清理挂载后未重算边 |
| `DEF-025` | `P1` | `@pcos/curator`<br>`preferences.ts:53-93`, `context.ts:199-201` | 宿主全局偏好同步混入挂载级 `ring0` `principle` 文档而非严格限定 `10-Self/` `preference` 文档；工作区同步未正确接入活跃挂载策略优先级 | `preferences.ts` 过滤条件未锁定 `effective_ring === 'ring-0'`（`10-Self/` `preference`）；`context.ts` 活跃挂载策略优先级接线不完整 |
| `DEF-026` | `P1` | `@pcos/host-sync`<br>`antigravity.ts`, `marker-host-adapter.ts`, `marker-block.ts` | `maxTokens` 压缩偏好正文时静默行中截断 `hard-invariant` 条款，且无仅摘要标识与截断告警输出 | `antigravity.ts`、`marker-host-adapter.ts` 与 `marker-block.ts` 缺少显式内联仅摘要标识及截断告警，未保护 `hard-invariant` 条款边界 |
| `DEF-027` | `P1` | `@pcos/index-engine`<br>`sync-store.ts:364-382`, `cold-sync.ts:38`, `lazy-sync.ts:209,266` | `1..20` `dirtyDirs` 与 `>200` `dirtyFiles` 并存时残留幽灵行；嵌套 `**/templates/**` 未被排除；`overflow` 在事务提交前重置 | `sync-store.ts` 与 `lazy-sync.ts` 在混合脏集分支漏清旧行且过早重置 `overflow`；`cold-sync.ts` 未匹配嵌套 `**/templates/**` |
| `DEF-028` | `P1` | `@pcos/host-sync`<br>`hook/entry.ts:150-195`, `signal-capture.ts:66,307-319` | 含空格附件路径无法识别；附件/收尾精炼提醒在同轮重复刷屏且 `lastClearedStep` 前进后未跨轮清理；只读子代理误收 `Inbox incoming` 提示 | `signal-capture.ts` 路径匹配不支持空格且清理状态未随 `lastClearedStep` 跨轮推进；`hook/entry.ts` 未对只读子代理抑制 `Inbox incoming` 提示 |
| `DEF-029` | `P1` | `integrations/cataloging-workbench` + `@pcos/cli`<br>`cli.py`, `extractors.py`, `vault_locker.py:82-89`, `ir_extractor.py:73-80`, `fact_ledger.py:8`, `ingest.ts:82` | `vault_locker.py` 解析挂载 YAML 跨条目串行；`fact_ledger.py` 漏抓 `-40C` 等负号数值阈值；`ir_extractor.py` 未按受界 `ws.iter_rows` 迭代；旧 `catalog` 命令调用 `pcos ingest` 未透传 `--mount` | `vault_locker.py` 块解析未限定单 `- id:` 条目边界；`fact_ledger.py` 正则缺少可选负号；`ir_extractor.py` 缺少受界行列迭代；`cli.py` 与 `ingest.ts` 未透传 `--mount` |
| `DEF-030` | `P1` | `schemas` + `docs` + `multi` | `mcp-tools.schema.json` 传 `operations[]` 时仍要求顶层 `op` 且 `ProposeOperation` 缺 `allOf` 锁约束；`01-PRD.md` 与 `10-SYSTEM-CONCEPT-AND-BLUEPRINT.md` 图表/表格存在口径冲突；需执行 `v1.4.0` 锁步 | Schema 未按批量模式放宽顶层 `op` 并补齐 `allOf` 约束（需同步宿主 MCP JSON）；PRD 与架构蓝图尚未同步最新语义；待执行 `[monorepo-version-lockstep]` 至 `1.4.0` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：11 包 5 层 29 边零三方依赖 DAG；单文件 `<= 400` 物理行软目标（CI `600` 行硬上限）；单函数 `<= 50` 行；`palace.db` / `telemetry.db` 物理分离；Meta-MCP 严格锁定 5 工具总数；`integrations/` 零导入 `packages/*/src/`；公开仓 100% 隐私脱敏。
- **Explicit Non-Goals（明确不做）**：
  - 不在引擎仓库内置任何私有/雇主宫殿数据、具体型号、客户代号或本机绝对路径；
  - 不引入运行时第二真源，不破坏 `<mount_id>:<doc_id>` 寻址与 7 步 `pcos unmount --purge` 契约；
  - 不在 `integrations/cataloging-workbench` 绕过 `pcos` CLI 直写 `.pcos/*.db`；
  - 本计划聚焦 `DEF-015` ~ `DEF-030` 审计缺陷收敛与 `v1.4.0` 锁步，不借机展开无关存量重构。

---

## 3. 分波最小变更方案（What & How）

### 3.1 Wave B1：P0 安全、门禁与批量事务加固

| 编号 | 目标文件 | 最小改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `DEF-015` | `packages/palace-fs/src/adapter-passthrough.ts`<br>`packages/palace-fs/src/hydrator.ts` | 对 `employer` 挂载强制钳制 `visibility` 下限禁止降级；`raw['asset_refs']` 统一经 `projectAssetUri` 执行 `gdrive://` 机密拦截与 URI 归一化；加固 `CodeAnchor` 与原生字段回退结构校验 | 保持只读适配器兼容，阻断低密级降级与非安全资产 URI 透传 |
| `DEF-016` | `packages/curator/src/propose-dispatch.ts` | 修正 `humanConfirmed` 判定（要求 `auto_confirm === true` 方可直接写 `update`/`supersede`，否则走预览）；阻断 `ai_distilled` 无人工确认就地降级或替代活跃正式卡 | 收紧越权写路径，符合写入前人工确认契约 |
| `DEF-017` | `packages/curator/src/propose-batch.ts` | 跨挂载 `supersede` 强制校验 `supersededTarget` 机密上限；变更旧目标前先运行 `action: 'supersede'` Gatekeeper（`hard-invariant` `owner_override`）与 `snapshot-guard`；`ai_distilled` 批量变更强制预览确认；批内回滚后重同步 `palace.db` 并清理新建空目录；dry-gate 拒绝重复 `docKey`/`absPath` | 批量原子性与安全门禁对齐单笔提案基线 |
| `DEF-018` | `packages/gatekeeper/src/fidelity-gate.ts` | 将 `>=2` 非枢纽互链校验从 `fact_ledger` 解耦；按 `palace.db` 活跃文档 + 同批新文档 ID 解析去重（排除自链与重复词干/路径引用）；比较符反转检查覆盖 `<`/`<=` vs `>`/`>=`/`!=` 且要求数值+单位词界匹配 | 消除防孤岛门禁旁路与比较符误判/漏判 |
| `DEF-019` | `integrations/cataloging-workbench/src/*/stage_probe.py` | 移除 `sqlite3.connect(.pcos/palace.db)` 直连，改为调用挂载作用域 `pcos search --json` 并严格按 `mount_id`/`visibility` 隔离 | 恢复 `[cataloging-zero-microkernel-coupling]`，阻断跨挂载密级泄漏 |
| `DEF-020` | `packages/index-engine/src/search.ts`, `search-scoring.ts`<br>`packages/mcp-server/src/tools/handle-search.ts` | 落地 `ADR-0002 D3` 全局 `peers.cases` 折叠：未传 `repo_id` 时将关联 `ring-3` 折叠至 `ring-1/2` 原理卡下并保持原理卡优先，同时避免缺省态静默屏蔽跨仓合法命中 | 保持 `pcos_search` 五工具契约向后兼容，提升全局检索信噪比 |

### 3.2 Wave B2：P1 环级、套件、检索、宿主同步、编目台与契约修复

| 编号 | 目标文件 | 最小改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `DEF-021` | `packages/palace-fs/src/ring-deriver.ts`<br>`packages/gatekeeper/src/abstraction-gate.ts` | 对所有非 owner `20-Packs/*` 挂载统一启用 `clampPackRing`；修复 `isKit` 判定以保留 owner `90-Capabilities/tools` `model-only` Stage A 与 `inbox` 草稿豁免；从领域卡计数排除 root/atlas/inbox | 仅修正边界判定，不影响既有正常环级派生 |
| `DEF-022` | `packages/index-engine/src/kit-projector.ts`<br>`packages/cli/src/commands/index.ts` | 在 CLI `pcos inspect`、`pcos index` 与 `pcos search --rebuild` 打通虚拟 `kit-*` 文档支持；同步阶段立即清理已禁用的虚拟 `kit-*` 索引行 | 向后兼容现有挂载命令，消除禁用套件残留 |
| `DEF-023` | `packages/index-engine/src/search-scoring.ts`, `cjk-tokenizer.ts`, `search.ts` | 禁止单词库扩展命中绕过查询覆盖率阈值；防止跨词伪二元组惩罚多词 CJK 查询；在最终 `LIMIT` 与 BM25 最大值归一化前应用过滤；保留 `ring-0` 等连字符数字词元 | 重建索引即可生效，提升精确查询与多词 CJK 召回质量 |
| `DEF-024` | `packages/index-engine/src/edge-resolver.ts`, `markdown-extract.ts`, `sync-store.ts` | 词干双链解析与 `peers` 输出优先 `status = 'active'` 并保证确定性排序；支持解析 Frontmatter 中的 `[[target|alias]]`；`purgeMount` 后重算边关系 | 图谱邻接更稳定，消除失效卡片优先与悬挂边 |
| `DEF-025` | `packages/curator/src/preferences.ts`, `context.ts` | 宿主全局偏好严格按 `effective_ring === 'ring-0'`（`10-Self/` `preference` 文档）过滤，排除挂载级 `ring0` `principle`；接通工作区同步的活跃挂载策略优先级 | 防止领域原则误注入全局偏好块 |
| `DEF-026` | `packages/host-sync/src/antigravity.ts`, `marker-host-adapter.ts`, `marker-block.ts` | 在 `maxTokens` 压缩偏好正文时输出显式内联仅摘要标识与截断告警，严禁在无告警下于行中截断 `hard-invariant` 条款 | 保持默认预算契约，消除关键约束被静默斩断风险 |
| `DEF-027` | `packages/index-engine/src/sync-store.ts`, `cold-sync.ts`, `lazy-sync.ts` | 修复 `1..20` `dirtyDirs` 与 `>200` `dirtyFiles` 并存时的幽灵行残留；冷同步排除嵌套 `**/templates/**`；仅在事务提交成功后重置 `overflow` | 消除增量同步残留与模板污染 |
| `DEF-028` | `packages/host-sync/src/hook/entry.ts`, `signal-capture.ts` | 兼容含空格附件路径；基于 `lastClearedStep` 跨轮推进并门控附件/精炼提醒以消除同轮刷屏；对只读子代理抑制 `Inbox incoming` 提示 | 降低宿主 Hook 上下文噪音 |
| `DEF-029` | `integrations/cataloging-workbench/*`, `packages/cli/src/commands/ingest.ts` | `vault_locker.py` 限定在单个 `- id:` 块内解析挂载 YAML；`fact_ledger.py` 支持捕获 `-40C` 等负号阈值；`ir_extractor.py` 采用受界 `ws.iter_rows` 迭代；旧 `catalog` 经 `pcos ingest` 透传 `--mount` | 保持既有 `stage` 与 `catalog` CLI 兼容 |
| `DEF-030` | `schemas/mcp-tools.schema.json`, 宿主 MCP JSON, `docs/01-PRD.md`, `docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`, `package.json` | 传入 `operations[]` 时使顶层 `op` 可选并在 `ProposeOperation` 补充 `allOf` 锁约束（同步宿主 MCP JSON）；对齐 PRD 与架构蓝图图表/表格口径；Wave B2 完成后执行 `[monorepo-version-lockstep]` 至 `1.4.0` | Schema 变更向后兼容；锁步升级全仓版本号 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 计划建档 | `2026-12-21 15:16` | `2026-12-21 15:28` | `21812e4` | `docs` | 依据基线 `fb07cd3` 完成 `PLAN-0006` 建档与 `docs/plans/README.md` 登记 |
| Wave B1 | `2026-12-21 15:52` | `2026-12-21 16:16` | `3bbc94a` | `multi` (Tier 2) | `DEF-015` ~ `DEF-020` 修复与独立 `turn-reviewer` Mode A 复审 `PASS`（`8/8` 整改闭环）；`B1 205/205`、`pytest 9/9`、`SLA 7/7` |
| Wave B2 + `v1.4.0` | `2026-12-21 16:44` | `2026-12-21 17:25` | `da9de7d` | `multi` (Tier 2) | `DEF-021` ~ `DEF-030` 修复、`01-PRD`/`10-BLUEPRINT` 对齐、`18` 处 `1.4.0` 锁步与独立 `turn-reviewer` Mode A 复审 `PASS`（`7` 项修复 + `1` 项兼容豁免）；`B1 213/213`、`B2 63/66`、`pytest 13/13`、`SLA 7/7` |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: `Wave B1 PASS (0 errors); Wave B2 PASS (0 errors)`
- `npm.cmd test`: `Wave B1: B1 205/205 PASS; Wave B2: Batch 1 213/213 PASS (0 fail); Batch 2 63/66 PASS (0 fail, 3 env skips)`
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: `limits 0 warnings / 0 blocks; guard OK (441 files checked, mode=public-repo); commits lint run post-commit`
- `node benchmarks/run-sla-benchmarks.mjs --self-test`: `Wave B1 PASS (7/7); Wave B2 PASS (7/7 SLAs: SLA-1 337.701ms, SLA-2 P95=3.453ms, SLA-3 P95=17.546ms, SLA-4 P95=6.898ms, SLA-5 642t, SLA-6 P95=334.957ms, SLA-7 P95=54.915ms)`
- `integrations/cataloging-workbench` `pytest`: `Wave B1 PASS (9/9 in 6.27s); Wave B2 PASS (13/13 in 6.41s)`
- 独立红队复审（`turn-reviewer` Mode A）: `Wave B1 PASS（8/8 整改闭环）; Wave B2 PASS（首轮检出 2 HIGH / 2 MEDIUM / 4 LOW，7 项修复复核闭环 + 1 项 schema 向后兼容豁免）`
- 远端 CI（`ubuntu-latest` × `windows-latest` + `benchmark-gate`）: `Run 50992009118（基线 a71a0b0）4/5 PASS（检出 SLA-3 P95=175.991ms），由 PLAN-0007（9433dd3）修复后 Run 50997076244 达 5/5 PASS`

---

## 6. 回滚预案（Rollback Plan）

- **代码回滚**：按 Wave B1 / Wave B2 分波独立提交，支持 `git revert <wave-first-sha>^..<wave-last-sha>` 精准回滚，或回退至基线 Commit `fb07cd3`。
- **索引、数据与配置回滚**：`palace.db` 随时可通过 `pcos index --rebuild` 从纯文本宫殿无损重建；宿主偏好与 MCP 配置文件均保留变更前快照或由 `pcos host sync` 幂等重放恢复。
