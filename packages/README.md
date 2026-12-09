# Microkernel Packages (`@pcos/*`)

本目录承载 `Personal Cognitive OS` 的 **11 个单职责微内核源码包**。
所有包构成严格的**有向无环图（DAG）**，禁止任何循环依赖，且强制执行 [`../docs/04-ENGINEERING-STANDARDS.md`](../docs/04-ENGINEERING-STANDARDS.md) 的 **单源码文件 ≤ 600 物理行硬门禁（软目标 ≤ 400 行，覆盖 `packages/*/src/**` 与 `scripts/**`）**，彻底根治 EvoKernel v0.5 平铺 `src/` 导致 12 个文件 > 2,000 行的历史技术债。

## 11 包职责与 EvoKernel 迁移映射

| Pkg Layer | 包目录与包名 | Canonical Scope | 唯一职责 | EvoKernel v0.5 资产处置 |
| :--- | :--- | :--- | :--- | :--- |
| **Pkg Layer 0** | `contracts/` (`@pcos/contracts`) | `contracts` | 零依赖类型、Schema 校验接口、错误码与协议定义 | 全新设计 |
| **Pkg Layer 1** | `palace-fs/` (`@pcos/palace-fs`) | `palace` | Visible Layout I/O、受限 YAML 子集解析器（H6-A）、Auto-Hydration、Multi-Mount（`ro`/`gated-rw`）、Read-Time Schema Adapter、多后端 `AssetProvider` URI（吸收 `kb_asset_locate`）、`.pcos/trash/` 30 天回收站 | 推倒重写（替代 `storage.ts` 2,651L） |
| **Pkg Layer 1** | `telemetry/` (`@pcos/telemetry`) | `telemetry` | 独立 `.pcos/telemetry.db`：召回统计、门禁审计、写前快照与偏好 1 秒撤销历史 | 推倒重写（从 `telemetry.ts` 2,917L 物理分库剥离） |
| **Pkg Layer 2** | `index-engine/` (`@pcos/index-engine`) | `index` | 独立 `.pcos/palace.db`：`<5ms` 惰性单文件增量 UPSERT/DELETE（零后台守护）、双 FTS5（`unicode61`+`trigram`）、`<3` 字 CJK 回退、双语词典 | 融合升级（EvoKernel `lexicon.ts` + `legacy-kb` 双 FTS5，废弃 `syncFromDisk`） |
| **Pkg Layer 2** | `anchor-ast/` (`@pcos/anchor-ast`) | `ast` | 多语言词法掩码、符号提取、AST 指纹防漂移校验（按语言分文件，仅 `code_anchors` 按需加载） | 拆解迁移复用（`memory/{lexical-mask,symbol-extractor,freshness-verifier,git-utils}`） |
| **Pkg Layer 2** | `gatekeeper/` (`@pcos/gatekeeper`) | `gatekeeper` | 可插拔质量/安全门禁流水线（Gate 1.5 防伪抽象、密钥/ReDoS、保密边界、`editable`/`hard-invariant` 保护、对比证据、工作区快照回滚） | 拆解迁移原语 + 废弃 2,930L `evaluator.ts` 重写管线 |
| **Pkg Layer 2** | `runtime-exec/` (`@pcos/runtime-exec`) | `exec` | 受控微工具沙盒（`--self-test`、5s 超时、环境净化、Win/POSIX 进程树清理）与双语纠偏信号识别 | 拆解迁移复用（`sandbox.ts` + `hook-engine.ts`） |
| **Pkg Layer 2** | `host-sync/` (`@pcos/host-sync`) | `host-sync` | 抽象 `HostAdapter`（Phase 2 Antigravity 深度支持 + 模块化 `pcos-antigravity-hook` + Ring 3 实体镜像 `--check`；Phase 3 扩展多宿主与 Windsurf 6,000 字符守卫） | 抽象分期迁移（`profile-sync`/`profile-import` + 替代 2,105L `evo_antigravity_hook.mjs` + `sync-plugins.mjs` 范式） |
| **Pkg Layer 3** | `curator/` (`@pcos/curator`) | `curator` | 双脑 Librarian 内核原语、5 态动态演化、`05-Inbox/` 审阅晋升、重复归并、`Supersedes` 折叠、180 天衰变审计、偏好冲突三选一与过期锚点巡检 | 全新架构 |
| **Pkg Layer 4** | `mcp-server/` (`@pcos/mcp-server`) | `mcp` | 薄 Meta-MCP stdio 路由：`pcos_search`/`pcos_inspect`（`L0/L1/L2`+`section/line` 切片+按需 AST 验鲜）/`pcos_run`/`pcos_propose`/`pcos_curate`（映射 5 态演化） | 协议复用 + 推倒重写（废弃 `handlers.ts` 4,081L 与 `mcp/proxy.ts`） |
| **Pkg Layer 4** | `cli/` (`@pcos/cli`) | `cli` | 薄命令行入口（每子命令独立文件：`init`/`mount`/`unmount`/`index`/`ingest`/`bootstrap`/`doctor`/`stats`/`curate`/`sync-hosts`/`undo-pref`/`migrate`） | 推倒重写（废弃 `cli/{index,init,harness,ui,virtualize,visualizer}.ts`；重写 `bootstrap`/`audit`/`score`） |

*注：当前处于 Phase 1（`docs/01-PRD.md` v1.2 已冻结，待 S2 `docs/02-ARCHITECTURE.md` 与 `schemas/*.schema.json` 签字定稿后再于 Phase 2 S4 落盘生产源码）。*
