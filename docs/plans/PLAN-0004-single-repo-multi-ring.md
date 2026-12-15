---
id: pcos-plan-0004-single-repo-multi-ring
type: plan
title: PCOS 推进计划书 · PLAN-0004：单仓多环宫殿与业务胶囊架构演进
status: completed
updated: 2026-12-15
summary: 基于 ADR-0001 落地单仓多环宫殿与自包含业务胶囊双模式架构，覆盖 10 项 P0/P1 审计问题、Phase 0–4 实施路线、迁移前护栏与零残留卸载验证。
tags:
  - plan
  - architecture
  - multi-mount
  - single-repo
  - ring-isolation
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0004：单仓多环宫殿与业务胶囊架构演进（Target: `v1.3.0`）

> **计划编号**：`PLAN-0004` · **文件命名**：`docs/plans/PLAN-0004-single-repo-multi-ring.md` · **目标版本**：`v1.3.0` · **状态**：`completed`（`v1.3.0` 已发布 · 见 [`RELEASE-v1.3.0.md`](../releases/RELEASE-v1.3.0.md)）
> **基线 Commit**：`bf33656`（`v1.2.0`） · **立项时间**：`2026-12-15 11:45 +08:00` · **动工时间**：`2026-12-15 11:45 +08:00` · **完工时间**：`2026-12-15 16:40 +08:00`

---

## 1. 背景与问题清单（Why）

依据 [`../adr/ADR-0001-single-repo-multi-ring.md`](../adr/ADR-0001-single-repo-multi-ring.md) 对单仓多环宫殿与自包含业务胶囊架构的拍板，源码审计共识别出以下 10 项 `P0/P1` 结构性缺口：

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | `palace.yaml` 扩展字段（如 `repo_ids`、`asset_root_id`、挂载路由属性）序列化易丢失或破坏嵌套结构 | `packages/palace-fs/src/yaml-stringify.ts:55-58` 仅覆盖既有浅层字段，缺少多环挂载新属性的结构化序列化支持 | `P1` | `@pcos/palace-fs` |
| `I-02` | 单仓兄弟根模式（`00-Personal/` + `20-Packs/<pack-id>/`）下冷同步易发生路径归属误判或跨根扫描越界 | `packages/index-engine/src/cold-sync.ts:154-179` 未按互不相交兄弟根拓扑切片归属挂载 ID | `P0` | `@pcos/index-engine` |
| `I-03` | `sync-store` 记录与校验同步状态时缺少挂载根隔离，单仓多挂载并发/切换易串台 | `packages/index-engine/src/sync-store.ts:125` 仅以相对路径或单一根维度索引同步状态 | `P1` | `@pcos/index-engine` |
| `I-04` | 未激活业务挂载的策略/偏好被注入当前上下文，且 `RING_WEIGHT` 缺少活跃挂载作用域裁剪 | `packages/palace-fs/src/hydrator.ts:170-171`、`packages/index-engine/src/search.ts:117-142`、`packages/curator/src/preferences.ts:17-43`、`packages/host-sync/src/hook/context-injector.ts:78-85` 未统一透传并强制过滤 `activeMountIds` | `P0` | `@pcos/palace-fs`, `@pcos/index-engine`, `@pcos/curator`, `@pcos/host-sync` |
| `I-05` | Gate 1.5 抽象校验未按 `Ring 0/1` 与 `type` 精确分流，无法区分 `90-Capabilities/(rules|skills)/` 防伪装路径、`Ring 0 tool` 型号检查与 `domain`/`Ring 2/3` 豁免 | `packages/gatekeeper/src/gates/abstraction-gate.ts:5-58` 采用单一规则集校验，缺少 Stage A 作用域矩阵 | `P0` | `@pcos/gatekeeper` |
| `I-06` | 跨环写入或从低可信环向高稳定环反向挂载/引用的权限门禁不够细粒度 | `packages/gatekeeper/src/gates/mount-authority-gate.ts:104-147` 缺少对单仓兄弟根边界与 `repo_ids` 路由权限的校验 | `P1` | `@pcos/gatekeeper` |
| `I-07` | 运行期修改 `palace.yaml` 或 `20-Packs/<pack-id>/` 挂载工具清单后，MCP 进程无法安全热重载 | `packages/mcp-server/src/context.ts:102-112` 与 `packages/runtime-exec/src/sandbox.ts:87-131` 缺少同步 2-stat `build-before-swap` 重载与拓扑感知工具发现 | `P1` | `@pcos/mcp-server`, `@pcos/runtime-exec` |
| `I-08` | 卸载业务胶囊时，跨环链接与历史边无法做到零残留清理，缺少 7 步原子 `--purge` 闭环 | `packages/curator/src/link-index.ts:18,74-88,151-204` 与 `packages/cli/src/commands/unmount.ts:61-63` 未完整串联链接清理、单向跨环校验与 `--delete-files` | `P0` | `@pcos/curator`, `@pcos/cli` |
| `I-09` | 挂载清单加载与检索过滤未统一校验互不相交根路径与单一 `palace.yaml` 真源约束 | `packages/palace-fs/src/manifest-loader.ts:197-237` 与 `packages/index-engine/src/search.ts:41-46` 缺少兄弟根冲突检测与挂载维度检索过滤 | `P0` | `@pcos/palace-fs`, `@pcos/index-engine` |
| `I-10` | 业务胶囊卸载后，关联快照与回收站残留条目未同步清除 | `packages/telemetry/src/snapshots.ts:43` 与 `packages/palace-fs/src/trash.ts:76-84` 缺少按 `mount_id` 作用域级联清理逻辑 | `P1` | `@pcos/telemetry`, `@pcos/palace-fs` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：
  - 维持 **11 包 5 层 29 边 DAG** 不变，不新增跨层反向依赖；
  - 严守单文件 **≤ 400 物理行软目标 / ≤ 600 行 CI 硬上限**（通过拆分 `mount-topology.ts`、`mount-routing.ts`、`tool-discovery.ts` 控制文件体量）；
  - 核心包与内置套件 **0 三方运行时依赖**；
  - `palace.db` / `telemetry.db` 物理分离；
  - 严格维持 **5 工具 Meta-MCP**（`tool_count === 5`）；
  - 保住万级文档 `SLA-1 ~ SLA-7` 性能门禁。
- **D1–D6 脱敏决策摘要**：
  - **D1（双模式拓扑）**：单仓兄弟根（`00-Personal/` + `20-Packs/<pack-id>/`，可选 `10-Kits/<kit-id>/`）与多仓外挂 Ring 2 并行支持，物理路径严格互不相交。
  - **D2（单一配置真源）**：`palace.yaml` 为唯一挂载与路由真源，配合 `${ASSETS_ROOT}` 1:1 对称子库与可选 `asset_root_id`。
  - **D3（Ring 1 零复制与 Ring 3 覆盖层）**：内置 OS 套件驻留引擎 `kits/`，业务项目落入 `20-Packs/<pack-id>/projects/<slug>/`（如 `FW-1..FW-5`），个人项目落入 `00-Personal/70-Projects/<slug>/`，通过 `repo_ids` 自动路由。
  - **D4（两阶段 Gate 1.5）**：Stage A 按环与类型精确脱敏（含 `90-Capabilities/(rules|skills)/` 防伪装与 `Ring 0 tool` 型号校验，`domain` 与 Ring 2/3 豁免）；Stage B 跨 Ring 0–3 执行 `compareRuleClauses`。
  - **D5（作用域策略与热重载）**：`activeMountIds` 限定 `resolveEffectivePolicies` 与 `RING_WEIGHT`，MCP 采用同步 2-stat `build-before-swap` 热重载。
  - **D6（7 步零残留卸载）**：`pcos unmount <id> --purge [--delete-files]` 原子清除挂载、索引、链接、偏好/宿主块、快照/回收站及可选物理目录。
- **Explicit Non-Goals（明确不做）**：
  - 不支持运行时 `pack.yaml`；
  - 不将内置 Ring 1 套件复制进用户宫殿目录；
  - 不在宫殿或引擎中引入 `.agents/PROFILE.md` 跨仓实体镜像机制。

---

## 3. 最小修复与变更方案（What & How）

### 3.1 分包改动预算（行号控制与新模块拆分）

| 目标包 / 模块 | 涵盖项 | 改动摘要与新模块拆分 | 现状 / 预估行数 | 风险与兼容性评估 |
| :--- | :---: | :--- | :--- | :--- |
| `@pcos/contracts` (`schemas/`) | `I-01`, `I-09` | 扩展 `palace.yaml` Schema（`asset_root_id`, `repo_ids`, `mount_mode`）与类型定义 | `~180L -> ~220L` | 向后兼容既有 `palace.yaml` |
| `@pcos/palace-fs` (`yaml-stringify.ts`, `manifest-loader.ts`, `hydrator.ts`, `trash.ts`, `+mount-topology.ts`, `+mount-routing.ts`) | `I-01`, `I-04`, `I-09`, `I-10` | 扩展 `yaml-stringify`；拆出 `mount-topology.ts`（互不相交根校验）与 `mount-routing.ts`（`repo_ids` 路由）；`trash.ts` 支持按 `mount_id` 清理 | 各文件保持 `≤ 400L` | 低风险；严格受 600 行上限门禁约束 |
| `@pcos/index-engine` (`cold-sync.ts`, `sync-store.ts`, `search.ts`) | `I-02`, `I-03`, `I-04`, `I-09` | 按兄弟根归属切片 `cold-sync` 与 `sync-store`；`search` 接入 `activeMountIds` 过滤 | 各文件保持 `≤ 400L` | 需通过 10k SLA 基准压测 |
| `@pcos/gatekeeper` (`gates/abstraction-gate.ts`, `gates/mount-authority-gate.ts`) | `I-05`, `I-06` | 实现两阶段 Gate 1.5（Stage A 作用域脱敏 + Stage B `compareRuleClauses`）与兄弟根权限校验 | 各文件保持 `≤ 350L` | 零放水；既有安全测试全保留 |
| `@pcos/curator` (`preferences.ts`, `link-index.ts`) | `I-04`, `I-08` | `preferences` 接入 `activeMountIds`；`link-index` 支持单向跨环校验与按挂载清边 | 各文件保持 `≤ 380L` | 兼容已有索引与 `telemetry.db` 结构 |
| `@pcos/telemetry` (`snapshots.ts`) & `@pcos/cli` (`commands/unmount.ts`) | `I-08`, `I-10` | `snapshots` 按 `mount_id` 级联清理；`unmount` 实现 7 步 `--purge [--delete-files]` 闭环 | 各文件保持 `≤ 350L` | 兼容已有 `telemetry.db` 结构 |
| `@pcos/host-sync` (`hook/context-injector.ts`) | `I-04` | 宿主标记块注入严格遵循 `activeMountIds` 作用域 | `~220L -> ~270L` | 不影响 1 秒 `undo-pref` SLA |
| `@pcos/runtime-exec` & `@pcos/mcp-server` (`sandbox.ts`, `context.ts`, `+tool-discovery.ts`) | `I-07` | 拆出 `tool-discovery.ts`；实现同步 2-stat `build-before-swap` 热重载与挂载工具（`business-tool-*`）发现 | 各文件保持 `≤ 350L` | 保持 `tool_count === 5` |

### 3.2 Phase 0–4 实施路线

- **Phase 0（治理落盘）**：冻结 `ADR-0001` 与 `PLAN-0004`，同步更新 `docs/adr/README.md` 与 `docs/plans/README.md`（当前阶段）。
- **Phase 1（契约与拓扑层）**：更新 `schemas/`、`@pcos/contracts` 与 `@pcos/palace-fs`（`yaml-stringify.ts`、`mount-topology.ts`、`mount-routing.ts`）。
- **Phase 2（索引、门禁与清理核心）**：改造 `@pcos/index-engine`、`@pcos/gatekeeper`、`@pcos/curator`、`@pcos/telemetry` 与 `@pcos/cli`（含 7 步 `unmount --purge`）。
- **Phase 3（宿主同步与 MCP 热重载）**：改造 `@pcos/host-sync`、`@pcos/runtime-exec`（`tool-discovery.ts`）与 `@pcos/mcp-server`（2-stat `build-before-swap`）。
- **Phase 4（迁移演练、文档与全量门禁）**：更新 `01-PRD.md`/`02-ARCHITECTURE.md`/`03-UX-INTERACTION.md` 对应章节，执行端到端迁移与零残留实证验收。

### 3.3 实盘迁移前护栏（Migration Pre-Flight Guardrails）

对真实 `${PALACE_ROOT}` 与 `${ASSETS_ROOT}` 执行单仓多环迁移前，必须强制完成以下 4 项前置护栏：
1. **关闭 Obsidian 桌面端**：防止索引重建与目录迁移期间触发文件锁竞争或缓存回写覆盖；
2. **创建 Git 回滚基线 Tag**：在 `${PALACE_ROOT}` 打标 `pre-multi-ring-migration` 以便秒级回退；
3. **非 Git 原件库 `--dry-run` 与映射表留档**：对 `${ASSETS_ROOT}` 先执行 `--dry-run` 演练，并生成 `src -> dst` 回滚映射 JSON 文件；
4. **退役迁移前历史偏好快照**：归档或标记退役 `telemetry.db` 中迁移前的旧 `pref_history` 条目，防止 `undo-pref` 误恢复旧路径布局。

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Phase 0 | `2026-12-15 11:45` | `2026-12-15 14:18` | `201f75e` | `docs(docs)` (Tier 2) | 冻结 `ADR-0001`/`PLAN-0004` 并同步 PRD/Arch/UX/Blueprint；`check:guard` 407 文件、`check:limits` 0 告警、90/90 链接、8/8 Mermaid 全绿 |
| Phase 1 (1A) | `2026-12-15 14:30` | `2026-12-15 14:52` | `936a8e9` | `feat(multi)` (`contracts, palace`) | 契约扩展、`yaml-stringify` 空数组、`mount-topology`、`mount-routing` 与 `purgeMountTrash`（36/36 全绿） |
| Phase 1 (1B) | `2026-12-15 14:52` | `2026-12-15 15:52` | `36fbaff` | `feat(multi)` (`index, telemetry`) | 兄弟根增量同步、`CROSS JOIN` FTS5 与 `activeMountIds`/`visibility` 过滤、FK 安全 `purgeMountTelemetry`（25/26 全绿，1 环境变量跳过） |
| Phase 1 (1C) | `2026-12-15 15:03` | `2026-12-15 15:51` | `fba6593` | `feat(multi)` (`gatekeeper, curator`) | 两阶段 Gate 1.5、`repo_id` 自动路由、Pack 偏好隔离、跨挂载 `move` 与 `cross_ring_dependencies`（42/42 全绿） |
| Phase 1 (1D) | `2026-12-15 15:10` | `2026-12-15 15:52` | `838a87f` | `feat(multi)` (`exec, host-sync, mcp, cli`) | `tool-discovery`、2-stat `build-before-swap` 热重载、Hook 环隔离、7 步 `unmount --purge` 与 E2E 5/5 + 10k 7/7 SLA 全绿 |
| Phase 2–4 | `2026-12-15 16:18` | `2026-12-15 16:40` | `c7fb0c0` / `efca724` | `ops` / `docs(docs)` / `chore(multi)` | 4 项迁移前护栏就绪；实盘宫殿与原件库对称迁移（Ring 0 + Ring 2，7/7 + 286/286 SHA-256 校验）、宿主/工作区同步、10/10 工具 `--self-test`、临时克隆 7 步 `unmount --purge --delete-files` 零残留、CI `49499893704` 全绿与 `1.3.0` 版本锁步（`efca724`）全部通过 |

---

## 5. 全量验证实证（Verification Record）

Phase 1（Batch 1A–1D）本地实测结果如下（待用户确认后执行提交与远端 CI 闭环）：

- **构建与类型检查**：`npm.cmd run build` & `npm.cmd run typecheck`（11 包 + 全部测试 tsconfig，退出码 `0`）
- **单测与集成回归矩阵**：`npm.cmd test`（全量退出码 `0`，0 失败；含 `tests/e2e/single-repo-multi-ring.test.ts` 5/5 通过：双模并存、`activeMountIds` 与 `RING_WEIGHT` 隔离、Two-Stage Gate 1.5、MCP 2-stat `build-before-swap` 热重载、`pref-employer-tracker` 作用域隔离、`repo_id` 自动路由、跨挂载 `move` 阻断与 `pcos doctor` `cross_ring_dependency` 告警）
- **临时克隆零残留实证**：`tests/e2e/single-repo-multi-ring.test.ts` 与 `packages/cli/tests/mount-purge-routing.test.ts` 执行 `pcos unmount --id work-pack --purge --delete-files`，校验 `palace.yaml`、`.pcos/local.yaml`、`palace.db`（`mounts`/`documents`/`docs_fts_*`/`edges`）、`telemetry.db`（`write_snapshots`/`pref_history`/`gate_events`/`recall_hits`）、`.pcos/trash/`、`GEMINI.md` 标记块与物理目录残留均为 `0`
- **行数与公开仓脱敏门禁**：`npm.cmd run check:limits`（`0 warnings, 0 blocks`）、`node scripts/pre-push-guard.mjs --include-untracked`（`420 files checked, mode=public-repo`）、`npm.cmd run check:commits`（`109 commits checked`）
- **性能压测**：
  - `node benchmarks/run-sla-benchmarks.mjs --self-test`（300 docs）：**7/7 PASS**（`SLA-2 P95=3.613 ms`，`SLA-4 P95=6.836 ms`）
  - `npm.cmd run bench`（10,000 docs）：**7/7 PASS**（`SLA-1=10533.8 ms`、`SLA-2 P95=4.337 ms [watch=0.133, cold=4.337, hook=4.142]`、`SLA-3 P95=11.165 ms`、`SLA-4 P95=68.031 ms`、`SLA-5=767t`、`SLA-6 P95=384.581 ms`、`SLA-7 P95=49.138 ms`）
- **独立红队复核**：`VERDICT: PASS`（首轮识别 1 P1 + 3 P2 全部修复并复核通过，0 残留 P0/P1/P2）
- **远端 CI（Phase 1）**：GitHub Actions Run `49494801565`（`2026-12-15T08:10:43Z`，`2m42s`）**5/5 全绿**：`governance-gate`（`8s`）、`typecheck`（`31s`）、`test-matrix (windows-latest)`（`1m25s`）、`test-matrix (ubuntu-latest)`（`36s`）、`benchmark-gate`（`26s`）。
- **Phase 2–4 实盘单仓多环迁移与零残留实证**：
  - **4 项迁移前护栏**：确认桌面端关闭、建立宫殿回滚 Tag `pre-multi-ring-migration`、`telemetry.db` 通过 `VACUUM INTO` 只读备份并退役迁移前 17 条历史 `pref_history`、原件库 `--dry-run` 生成 `src -> dst` 回滚映射 JSON（`7 + 286 = 293`）。
  - **对称迁移与索引健康**：完成 `00-Personal/`（Ring 0）与 `20-Packs/<pack-id>/`（Ring 2 `gated-rw`，`visibility: employer`）对称拆分与 `${ASSETS_ROOT}` 子库校验（`7/7` 与 `286/286` SHA-256 全部通过）；`pcos index --rebuild`（536 篇）与 `pcos doctor` 输出 `broken_links=0`、`cross_ring_dependencies=[]`、`db_isolated=true`；`pcos sync --check` 输出 `checked=1, drifted=0`；10/10 挂载微工具 `--self-test` 全过。
  - **真实宫殿临时克隆零残留实证**：对已迁移真实宫殿执行隔离临时克隆后运行 `pcos unmount --id <pack-id> --purge --delete-files`，校验 `palace.yaml`、`palace.db`（`mounts`/`mount_dirs`/`documents`/`docs_fts_u61`/`docs_fts_tri`/`edges`）、`telemetry.db`、`trash/` 与物理目录残留均为 `0`，且卸载后 `pcos doctor` 返回 `broken_links=0`。

---

## 6. 回滚预案（Rollback Plan）

- **引擎仓代码回滚**：按 Phase 逆序 `git revert` 对应 Commit SHA，或回退至基线 Tag `bf33656`（`v1.2.0`）。
- **宫殿仓回滚**：在 `${PALACE_ROOT}` 执行 `git reset --hard pre-multi-ring-migration`（并重建 `.pcos/palace.db`）。
- **原件库 `${ASSETS_ROOT}` 回滚**：读取迁移前生成的 `src -> dst` 回滚映射 JSON 脚本，逆向还原移动的原件目录结构。
- **`telemetry.db` 恢复**：迁移前对 `.pcos/telemetry.db` 保留只读备份，回滚时直接替换恢复。
