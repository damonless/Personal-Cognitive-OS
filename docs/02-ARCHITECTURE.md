---
id: pcos-doc-02-architecture
type: architecture
title: Personal Cognitive OS（PCOS）系统技术架构与契约设计文档
status: active
updated: 2026-12-30
summary: 冻结 PCOS 11 包微内核 DAG、正交 effective_ring、PCOS-YAML-1.0、单仓多环拓扑、双库与零 DDL 盲区聚合、CJK bigram/断崖截断、18+4 密钥/PII、reflect_brief 与 Meta-MCP 5 工具技术规格。
tags:
  - architecture
  - pcos
  - evokernel-v2
  - schemas
  - s2-final
visibility: personal
editable: human-owned
---

# 02 — Personal Cognitive OS（PCOS）系统技术架构与契约设计文档

> **文档状态**：`Phase 1 已冻结（v1.2 · 2026-12-27 · 对齐 PRD v1.4、ADR-0001 & ADR-0002）`
> **上游冻结基线**：[`01-PRD.md`](01-PRD.md)（v1.4 Frozen）、[`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md)、[`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md)、[`plans/PLAN-0004-single-repo-multi-ring.md`](plans/PLAN-0004-single-repo-multi-ring.md)、[`../schemas/README.md`](../schemas/README.md)
> **下游绑定契约**：[`core-frontmatter.schema.json`](../schemas/core-frontmatter.schema.json)、[`palace-manifest.schema.json`](../schemas/palace-manifest.schema.json)、[`schema-adapter.schema.json`](../schemas/schema-adapter.schema.json)、[`kit-manifest.schema.json`](../schemas/kit-manifest.schema.json)、[`mcp-tools.schema.json`](../schemas/mcp-tools.schema.json)、[`git-commit-policy.schema.json`](../schemas/git-commit-policy.schema.json)

---

## 1. 架构目标与核心不变量（已锁定边界）

1. **双平面解耦**：记忆宫殿存储面（纯文本 Markdown + YAML）与认知微内核面（`@pcos/*`）通过 6 份 `schemas/*.schema.json` 契约通信；内核整体可重写而不损伤任何知识资产。
2. **术语正交**：继承与挂载层级独占 **`Ring 0 ~ Ring 3`**；渐进披露深度独占 **`L0 / L1 / L2`**。
3. **物理分库铁律**：`.pcos/palace.db`（100% 可从 Markdown 无损重建的纯检索索引与图谱）与 `.pcos/telemetry.db`（召回审计、门禁拦截、写前快照与偏好 1 秒撤销链表）物理分库，严禁混表。
4. **零全量重读与零常驻守护进程（H11-A）**：废弃 EvoKernel `syncFromDisk()` 全量扫描与 `legacy-kb` 全量 `DROP TABLE`；在 MCP 启动/查询及 Antigravity `PreInvocation` hook 中执行 **`<5ms` 惰性 `mtime/size` + SHA-256 增量检测**与单文档原子 `UPSERT/DELETE`（会话内可选轻量 `fs.watch`）。
5. **配置双轨隔离与多后端冷资产（Q7 / H3-A）**：`palace.yaml`（Git 跟踪，声明逻辑挂载槽位、`mode: ro | gated-rw`、Schema 版本、`schema_adapters` 与 `asset_policy`）与 `.pcos/local.yaml`（Git 忽略，映射本机物理路径与 `${ASSETS_ROOT}`）严格分离；雇主资产硬锁 `local://${ASSETS_ROOT}` / `feishu://`，个人非密级支持 `gdrive://` 带外传输与 Phase 3 `fullText` 二级联邦搜索。
6. **Windows 确定性约束**：Ring 3 代码仓规则/套件分发强制采用「确定性实体镜像 + `--check` 漂移校验」，严禁跨根 symlink/Junction（规避 Antigravity `language_server` `filterConfinedDiscoveredPaths` 限制）。
7. **防巨石拓扑与零三方依赖（H5-A / H6-A / H9-A / H12-A）**：11 个 `@pcos/*` 包组成严格有向无环图（DAG），禁止跨层逆向引用与循环依赖；`packages/*/src/**` 与 `scripts/**` 严守 **600 物理行 CI 硬上限（软目标 ≤400 行 / 单函数 ≤50 行）**；微内核零三方运行时依赖（Node `>= 22.5` ESM、`node:sqlite`、`node:test`；`@pcos/palace-fs` 内置 `PCOS-YAML-1.0` 解析器；PDF/Office 提取外置 Ring 1 Extractor 或原生多模态 `read_file`）。

---

## 2. 11 包微内核 DAG 依赖拓扑（契约边界 · 含 H12-A 向下边）

```mermaid
flowchart TD
    P0["Pkg Layer 0: @pcos/contracts + schemas/"]
    P1A["Pkg Layer 1: @pcos/palace-fs"]
    P1B["Pkg Layer 1: @pcos/telemetry"]
    P2A["Pkg Layer 2: @pcos/index-engine"]
    P2B["Pkg Layer 2: @pcos/anchor-ast"]
    P2C["Pkg Layer 2: @pcos/gatekeeper"]
    P2D["Pkg Layer 2: @pcos/runtime-exec"]
    P2E["Pkg Layer 2: @pcos/host-sync"]
    P3["Pkg Layer 3: @pcos/curator"]
    P4A["Pkg Layer 4: @pcos/mcp-server"]
    P4B["Pkg Layer 4: @pcos/cli"]

    P1A --> P0
    P1B --> P0
    P2A --> P1A
    P2B --> P0
    P2C --> P1A
    P2C --> P1B
    P2D --> P0
    P2D --> P1B
    P2E --> P1A
    P2E --> P1B
    P3 --> P1A
    P3 --> P2A
    P3 --> P2B
    P3 --> P2C
    P3 --> P2E
    P3 --> P1B
    P4A --> P1A
    P4A --> P1B
    P4A --> P2A
    P4A --> P2B
    P4A --> P2D
    P4A --> P2E
    P4A --> P3
    P4B --> P1A
    P4B --> P1B
    P4B --> P2A
    P4B --> P2C
    P4B --> P2E
    P4B --> P3
```

> **DAG 无环校验说明（H12-A / ADR-0001 确认）**：全部 29 条依赖边均严格满足 `Layer(from) > Layer(to)`，数学保证 0 环；其中新增 3 条严格向下依赖边为 `P3 (@pcos/curator) --> P2E (@pcos/host-sync)`（偏好同步与宿主回滚）、`P4A (@pcos/mcp-server) --> P2E (@pcos/host-sync)`（偏好 1 秒同步/撤销路由）及 `P4A (@pcos/mcp-server) --> P2B (@pcos/anchor-ast)`（`pcos_inspect` 按需 AST 验鲜）。**`ADR-0001` 单仓多环与业务胶囊演进严格保持 11 包 5 层 29 边 DAG 拓扑不变，且核心包维持 0 三方运行时依赖。**

### 2.1 11 包职责边界与文件预算矩阵

| 层级 | 包名 | 核心职责 | 允许依赖 | 源码预算（CI 硬上限 600L/文件） |
| :--- | :--- | :--- | :--- | :--- |
| **Layer 0** | `@pcos/contracts` | TS 契约类型、错误码 `PCOS_ERR_*`、轻量 JSON Schema 校验器 | 零依赖 | `types/*`, `errors.ts`, `validator.ts` |
| **Layer 1A** | `@pcos/palace-fs` | `PCOS-YAML-1.0` 解析/序列化、Multi-Mount、正交 `effective_ring` 派生（`ring-deriver.ts`）、Auto-Hydration、Schema Adapter、`AssetProvider`、原子写、30 天回收站 | `contracts` | 按职责拆 ≤6 文件（≤400L 软目标） |
| **Layer 1B** | `@pcos/telemetry` | `.pcos/telemetry.db` WAL 管理、召回日志、零 DDL 盲区聚合（`recall-analytics.ts`）、门禁审计、写前快照、偏好 1 秒撤销链表 | `contracts` | `db.ts`, `snapshots.ts`, `pref-history.ts`, `recall-analytics.ts` |
| **Layer 2A** | `@pcos/index-engine` | `.pcos/palace.db` 增量双 FTS5、`<5ms` 惰性检测、CJK bigram 与 `<3` CJK 加权、断崖截断与 `DEF-039` 复合门控、工具推荐缓存、图谱边与预算裁切 | `palace-fs`, `contracts` | `db.ts`, `lazy-sync.ts`, `search.ts`, `search-cutoff.ts`, `cjk-tokenizer.ts`, `tool-recommender.ts` |
| **Layer 2B** | `@pcos/anchor-ast` | 词法掩码、C/C++/TS/Py/Rust 符号提取、按需 `code_anchors` 验鲜与 Git 变更锚点 | `contracts` | 按语言独立拆分，每文件 ≤400L 软目标 |
| **Layer 2C** | `@pcos/gatekeeper` | 8 段中间件管线（Gate 1.5 防伪抽象、密钥/危险命令、ReDoS、密级、`editable`/`hard-invariant`、乐观锁、快照） | `palace-fs`, `telemetry`, `contracts` | `pipeline.ts` + 每段独立中间件文件 |
| **Layer 2D** | `@pcos/runtime-exec` | 微工具沙盒（`--self-test`、5s/30s 超时、环境净化、进程树清理）与双语纠偏信号检测 | `telemetry`, `contracts` | `sandbox.ts`, `correction-detector.ts` |
| **Layer 2E** | `@pcos/host-sync` | 抽象 `HostAdapter`、Phase 2 `AntigravityAdapter`、模块化 `pcos-antigravity-hook`、Ring 3 实体镜像 `--check` | `palace-fs`, `telemetry`, `contracts` | `adapter.ts`, `antigravity.ts`, `mirror.ts`, `hook/*` |
| **Layer 3** | `@pcos/curator` | Executor/Curator 分离、双脑 Librarian 左脑原语、5 态演化、Inbox 分诊、180d 衰变、偏好 3 选 1、健康度评分 | Layer 0–2 授权包 | `librarian.ts`, `evolution.ts`, `decay.ts`, `health.ts` |
| **Layer 4A** | `@pcos/mcp-server` | stdio Meta-MCP 5 工具（`pcos_search`/`inspect`/`run`/`propose`/`curate`）与预算控制 | Layer 0–3 授权包（禁接 `cli`） | `server.ts` + 5 个工具处理器文件 |
| **Layer 4B** | `@pcos/cli` | 薄 CLI 入口（`init`/`bootstrap`/`ingest`/`search`/`curate`/`doctor`/`stats`/`undo-pref`/`sync`），全支持 `--json` | Layer 0–3 授权包（禁接 `mcp-server`） | `index.ts` + 每子命令 ≤250L |

---

## 3. 核心子系统技术详设

### 3.1 存储平面与 Multi-Mount Registry（`@pcos/palace-fs`）

#### 3.1.1 双轨配置解析、单仓多环 Manifest 与合并顺序
1. **解析顺序（低到高）**：内置默认值 → 宫殿根 `palace.yaml`（Git 跟踪，**唯一配置 SSOT**，运行时严禁读取或生成 `pack.yaml`；强制检查不含绝对路径或密钥，命中则抛 `PCOS_ERR_PORTABILITY_VIOLATION`）→ `.pcos/local.yaml`（Git 忽略，绑定 `machine_id` 与外部物理路径）→ 进程环境变量 `PCOS_LOCAL_OVERRIDE_JSON`（仅测试夹具使用）。
2. **双模布局（`PalaceManifest.owner_root_rel_path`）**：
   - 经典扁平开源模式：`owner_root_rel_path: ""`（默认），Ring 0 宫区直接位于 `${PALACE_ROOT}` 根目录；
   - 单仓多环互斥兄弟根模式（`ADR-0001`）：`owner_root_rel_path: "00-Personal"`，Ring 0 个人根与 `20-Packs/<business-pack>/`（及可选 `10-Kits/`）互为平级兄弟目录，物理隔离且共享单一 Git 仓库。
3. **双模挂载项（`MountEntry` `oneOf[rel_path, local_binding_key]`）与约定优于配置**：
   - `MountEntry` 强制互斥：`rel_path`（仓内相对路径，如 `20-Packs/<business-pack>`）与 `local_binding_key`（经 `.pcos/local.yaml` 解析的外部物理路径）二选一；
   - Pack 约定子目录与路由字段：`tools_dir`（默认 `tools`）、`projects_dir`（默认 `projects`）、`archive_dir`（默认 `archive`）、`inbox_dir`（默认 `inbox`）、`exclude_paths`、`repo_ids`（绑定 Ring 3 代码仓标识）及 `asset_root_id`（绑定 `asset_roots[].id`）；
   - 内置校验器：`write_schema_validator: "core-frontmatter"` 无需外部脚本即可在 `gated-rw` 模式下直接复用核心 Frontmatter 校验。
4. **占位符展开**：`asset_refs` 中 `local://${ASSETS_ROOT}/rel/path` 在运行时仅通过 `.pcos/local.yaml` 的 `bindings.ASSETS_ROOT` 解析为本机绝对路径；解析前校验 `..` 路径逃逸与盘符规范化（Windows `path.resolve` + 前缀 containment 校验）。
5. **正交 `effective_ring` 派生（`ADR-0002`）**：`@pcos/palace-fs` 的 `ring-deriver.ts`（`deriveEffectiveRing`）按 `ringRoutes`、目录前缀与 `docType` 确定性派生认知环级（`effective_ring`），与物理归属 `mount_id` 解耦；非 `ring0` / 非套件挂载禁止跃迁至 `ring-0`/`ring-1`（钳制为 `ring-2`），不破坏业务胶囊原子卸载边界。

#### 3.1.2 `PCOS-YAML-1.0` 受限 YAML 子集文法与 `palace.yaml` 嵌套收敛（H6-A）
为保证零三方依赖且 100% 确定性解析，`@pcos/palace-fs` 实现 `PCOS-YAML-1.0` 缩进敏感解析器：
- **形式文法（EBNF）**：
```ebnf
Document    := { BlankLine | CommentLine | RootEntry } ;
RootEntry   := Key ":" ( InlineScalar | InlineArray | NL BlockBody ) ;
BlockBody   := ArrayItems | Level1Map ;
ArrayItems  := { Indent(2) "-" ( Scalar | FlatObjFirstLine { Indent(4) Key ":" Value } ) } ;
Level1Map   := { Indent(2) Key ":" ( Scalar | InlineArray | BlockScalar | Level2Arr | Level2Map ) } ;
Level2Map   := { Indent(4) Key ":" ( Scalar | InlineArray ) } ;   (* 严格止步于第 2 层 Map *)
Level2Arr   := { Indent(4) "-" Scalar } ;                         (* 第 2 层数组元素仅允许标量 *)
BlockScalar := ( "|" | ">" ) [ "-" ] NL { Indent(>=parent+2) TextLine } ;
InlineArray := "[" [ Scalar { "," Scalar } ] "]" ;
Scalar      := QuotedString | Boolean | Number | Null | UnquotedString ;
```
- **硬性禁令（命中即抛 `PCOS_ERR_YAML_UNSUPPORTED`）**：禁止 YAML 锚点/别名（`&` / `*`）、合并键（`<<`）、流式对象（`{a: 1}`）、多文档分隔中嵌套流式结构、**Map 深度 > 2**，以及**数组元素内部再嵌套 Map 或数组**。
- **空数组序列化不变量**：`PCOS-YAML-1.0` 序列化器对空数组字段强制输出内联形式 `key: []`（如 `tags: []`、`repo_ids: []`），严禁省略键名或输出裸空值导致反序列化歧义。
- **S2 `palace.yaml` 嵌套深度收敛表（消除原 3~5 层深度冲突）**：

| 原 `palace.yaml` 嵌套路径 | 原深度 | S2 收敛后结构 | 收敛后 Map 深度 | 解析器合规性 |
| :--- | :---: | :--- | :---: | :--- |
| `asset_roots.ASSETS_ROOT.*` | 3 层 Map | `asset_roots: [{ id: ASSETS_ROOT, description, required }]` + 顶层 `asset_policy`（1 层 Map） | 1 层（对象数组项） | ✅ 100% 兼容 |
| `mounts[].schema_adapter.value_maps.editable.*` | 5 层嵌套 | `mounts[].schema_adapter_ref: legacy-kb-v1` → 顶层 `schema_adapters.legacy-kb-v1`（2 层 Map）+ `value_maps: ["field:from=to"]`（标量数组） | 2 层（无数组内嵌 Map） | ✅ 100% 兼容 |
| `core-frontmatter` `ext.<pack_id>.*` | 2 层 Map | `ext`（1 层）→ `<pack_id>`（2 层标量/标量数组） | ≤ 2 层 | ✅ 100% 兼容 |

#### 3.1.3 Multi-Mount 拓扑隔离、全限定寻址与冲突机械裁决
1. **拓扑隔离（`packages/palace-fs/src/mount-topology.ts`）**：
   - 启动时执行重复 `mount_id` 守卫（命中即抛错阻断）；
   - 统一解析 `owner_root_rel_path` 与 `mounts[].rel_path` / `local_binding_key` 为规范物理根；
   - 自动计算并注入 Windows 大小写不敏感的子挂载排除集（child-mount exclusions），确保 Ring 0 扫描绝不越界吞并嵌套或兄弟 Pack 目录。
2. **跨 Mount 寻址与 `repo_id → mount_id` 路由（`mount-routing.ts`）**：
   - 所有 ID 标准化为 `<mount_id>:<id>`（Ring 0 缺省前缀解析为 `ring0:<id>`）。重名卡片在不同挂载卷间物理共存，永不静默覆盖。
   - `mount-routing.ts` 依据 `mounts[].repo_ids` 将代码仓请求自动路由至对应业务 Pack 挂载卷，实现零跨环污染的默认落盘定位。
3. **作用域隔离的 Ring 优先级与 `policy_level` 裁决引擎**：
   - `resolveEffectivePolicies` 与 `RING_WEIGHT` 严格限定在当前 `activeMountIds` 作用域内计算，未激活挂载卷的规则与权重不参与当前会话裁决；
   - `policy_level: hard-invariant`：仅 Ring 0 可声明为全局不可覆写硬不变量；Ring 1–3 任何企图覆写或降级同名规则/偏好的写入均被 `@pcos/gatekeeper` 硬拦截（`PCOS_ERR_INVARIANT_OVERRIDE`）。**防僵化条款（H4-A）**：Ring 0 所有者本人可通过 `pcos_propose` / `pcos_curate` 对任意 `hard-invariant` 执行显式编辑、降级为 `default-preference`、`supersede` 或 `retire`。
   - `policy_level: default-preference`：按 **`Ring 3 > Ring 2 > Ring 1 > Ring 0`** 机械合并生效。
4. **Ring 2 挂载模式与三级 `editable` 权属矩阵（H4-A）**：
   - `mode: ro`：所有写入/更新/删除请求在路由层直接拒绝（`PCOS_ERR_MOUNT_READONLY`）。
   - `mode: gated-rw`：必须同时满足 5 项前置条件才放行回写：① 目标路径匹配 `mounts[].write_whitelist` 相对 glob；② 负载通过 `mounts[].write_schema_validator`；③ 通过 `@pcos/gatekeeper` 全管线；④ 携带匹配当前磁盘文件的 `expected_sha256`；⑤ 已写入 `.pcos/telemetry.db` 写前快照。

| `editable` 枚举值 | 人类 Obsidian 编辑 | Agent `pcos_propose` / `pcos_curate` 写入 | 典型适用资产 |
| :--- | :--- | :--- | :--- |
| **`human-owned`** | 自由编辑 | 禁静默覆写；仅允许提议至 `05-Inbox/` 或获人类显式确认并带 `expected_sha256` 更新 | `10-Self/` 原则、冻结 PRD、手写笔记 |
| **`agent-managed`** | 随时接管 | 允许按 5 态演化 + Gatekeeper + `expected_sha256` + 写前快照更新 | `70-Projects/` 记忆卡、`80-Domains/` 摘要卡 |
| **`generated`** | 禁手写孤立事实 | 允许内核幂等重建覆盖（仍记录快照） | `00-Atlas/` 统计 MOC、`legacy-kb` `auto-generated` 投影卡 |

#### 3.1.4 Core 6 Auto-Hydration 降级算法与 Read-Time Schema Adapter
- **Auto-Hydration（仅用于只读索引；Agent 写入与 Curator 晋升禁用）**：
  1. `id` 缺失 → `"auto-" + sha256(mount_id + ":" + rel_path).slice(0, 12)`；
  2. `title` 缺失 → 文档首个 `# H1` 文本，否则取去扩展名文件名；
  3. `type` 缺失 → 按所属顶层目录推导（如 `50-Research/` → `research`，未命中取 `note`）；
  4. `status` 缺失 → `inbox`；`updated` 缺失 → 文件 `stat.mtime` 转 ISO-8601；
  5. `summary` 缺失 → 剥离 Frontmatter、标题行与代码块后的首段纯文本截断至 120 字符；
  6. `editable` 缺失 → 默认 `human-owned`，保护人类手写笔记不被 Agent 误覆写。
- **Read-Time Schema Adapter（`employer-kb` `${EMPLOYER_KB_ROOT}` 267 篇零改写投影）**：
  基于实盘 `${EMPLOYER_KB_ROOT}/_config/schema.yaml`（必填 7 字段 `id/type/product/source_type/source_uri/editable/tags` + 11 可选字段 + 2 种 `editable` 枚举），读时按 `schema_adapters.legacy-kb-v1` 执行内存投影：**保留原始 `type` 至 `ext.embedded_power.raw_type`**，将 `value_maps`（如 `editable:auto-generated=generated`）映射至 Core 6 标准枚举，`status` 优先保留原值再回退 `active`，`source_uri` 映射入 `asset_refs`（按 `visibility: employer` 校验合法性），其余领域字段收拢至 `ext.embedded_power.*`，**源文件写入字节数 = 0**。

#### 3.1.5 Windows 原子写、多后端 `AssetProvider` 与 30 天回收站
- **原子写协议**：写入同目录临时文件 `<target>.pcos-tmp-<pid>-<rand>` → `fsync` → 校验磁盘目标 `sha256 === expected_sha256`（新建时确认目标不存在）→ `rename` 覆盖；针对 Windows 杀毒软件/Obsidian 瞬时文件锁（`EPERM`/`EBUSY`/`EACCES`），执行最多 5 次指数退避重试（10/20/40/80/160ms）。
- **多后端 `AssetProvider` URI 路由（H3-A / H8-A）**：统一吸收原 `kb_asset_locate` 能力——`local://${ASSETS_ROOT}/...` 解析为本机物理路径并校验存在性；`feishu://...` 返回结构化 Feishu 云文档/多维表只读元数据与外链；`gdrive://...` 仅在 `visibility !== "employer"` 时解析至本地 Drive Desktop 映射或标记 `gwscli` 带外传输句柄，**严禁大体积二进制穿过 MCP 载荷**。
- **`.pcos/trash/` 30 天回收站**：任何 `retire(retire_mode="trash")` 将原文件移动至 `.pcos/trash/<YYYYMMDD>/<uuid>__<basename>` 并伴随 `<uuid>.meta.json`（含原 `mount_id`、`rel_path`、`sha256`、`expires_at`）；支持 `pcos_curate(restore)` 原位恢复，惰性清理过期 > 30 天条目。

---

### 3.2 增量检索与双库架构（`@pcos/index-engine` & `@pcos/telemetry`）

#### 3.2.1 `.pcos/palace.db` 完整 SQLite DDL（可无损重建主索引）

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mounts (
  mount_id TEXT PRIMARY KEY,
  ring TEXT NOT NULL CHECK(ring IN ('ring-0','ring-1','ring-2','ring-3')),
  mode TEXT NOT NULL CHECK(mode IN ('ro','gated-rw')),
  visibility TEXT NOT NULL CHECK(visibility IN ('personal','employer','public')),
  root_path TEXT NOT NULL,
  last_scan_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS documents (
  doc_key TEXT PRIMARY KEY,               -- "<mount_id>:<id>"
  mount_id TEXT NOT NULL REFERENCES mounts(mount_id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  zone TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('inbox','draft','active','superseded','archived')),
  visibility TEXT NOT NULL CHECK(visibility IN ('personal','employer','public')),
  editable TEXT NOT NULL CHECK(editable IN ('human-owned','agent-managed','generated')),
  policy_level TEXT NOT NULL CHECK(policy_level IN ('hard-invariant','default-preference')),
  summary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  asset_refs_json TEXT NOT NULL DEFAULT '[]',
  ext_json TEXT NOT NULL DEFAULT '{}',
  has_code_anchors INTEGER NOT NULL DEFAULT 0,
  code_anchors_json TEXT NOT NULL DEFAULT '[]',
  mtime_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  hydrated INTEGER NOT NULL DEFAULT 0,
  UNIQUE(mount_id, rel_path)
);

CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_key TEXT NOT NULL REFERENCES documents(doc_key) ON DELETE CASCADE,
  heading TEXT NOT NULL,
  level INTEGER NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS edges (
  src_doc_key TEXT NOT NULL REFERENCES documents(doc_key) ON DELETE CASCADE,
  edge_type TEXT NOT NULL CHECK(edge_type IN ('links','caused_by','supersedes')),
  target_ref TEXT NOT NULL,
  PRIMARY KEY (src_doc_key, edge_type, target_ref)
);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts_u61 USING fts5(
  doc_key UNINDEXED,
  title,
  summary,
  tags_text,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts_tri USING fts5(
  doc_key UNINDEXED,
  title,
  summary,
  body,
  tokenize = 'trigram'
);

CREATE INDEX IF NOT EXISTS idx_docs_zone_status ON documents(zone, status);
CREATE INDEX IF NOT EXISTS idx_docs_mount_mtime ON documents(mount_id, mtime_ms);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(edge_type, target_ref);
```

#### 3.2.2 混合打分模型与预算裁切
- **Query 归一化与 CJK 分词（`lexicon.ts`、`cjk-tokenizer.ts`）**：拆分驼峰与下划线标识符（`expectedSha256` → `expected sha 256`），扩展受控中英双语同义词表（如 `过流保护` ↔ `OCP`、`防伪抽象` ↔ `abstraction gate`）；`expandCjkBigramTokens` 拆分 ASCII↔CJK 边界并发射 2 字重叠 bigram，补齐 `unicode61` 中文词元召回。
- **混合得分公式**：
  $$\text{Score}(d, q) = \left(0.50 \cdot \hat{S}_{\text{u61}} + 0.30 \cdot \hat{S}_{\text{tri}} + 0.20 \cdot \hat{S}_{\text{cjk<3}} + 0.10 \cdot \hat{S}_{\text{lex}}\right) \times W_{\text{status}}(d) \times W_{\text{ring}}(d)$$
  - 当查询含 `<3` 字符 CJK 词元（`trigram` 不建短词索引）时，启用精确子串 `LIKE` 加权回退 $\hat{S}_{\text{cjk<3}}$（标题命中 `1.0`、摘要 `0.7`、正文 `0.4`）。
  - 状态权重 $W_{\text{status}}$：`active = 1.0`、`draft = 0.75`、`inbox = 0.40`、`superseded = 0.20`、`archived = 0.15`。
  - 环级权重 $W_{\text{ring}}$（对齐 `ADR-0002` 正交四环基线）：`ring-2 = 1.15`、`ring-1 = 1.05`、`ring-0 = 1.00`、`ring-3 = 0.72`（全局检索折叠态；传入匹配当前工作区的 `repo_id` 时同仓 `ring-3` 提升至 `1.25`）。
- **高置信断崖截断与 `DEF-039` 复合标识门控（`search-cutoff.ts`）**：Top-1 独立基准分 `base >= 0.7` 时，剪枝低于 `top1.base * 0.45` 的弱尾卡，同时保留高置信双语词典命中下限（`sLex >= 0.85`）；`extractScoringSegments` 与 `hasStrictCoverageToken` 保留 `snake_case`、`camelCase` 与带数字连字符 ID 的复合片段，防止单子词误命中绕过覆盖校验。
- **微工具推荐缓存（`tool-recommender.ts`）**：维护上限 **256 项**、基于 `rootMtimeMs` / `dataDirMtimeMs` 与 TTL（默认 `2,000 ms`）的语料缓存，并按物理路径键去重，消除重复推荐与高频磁盘扫描。
- **Token 预算硬裁切**：按 `ceil(utf8_bytes / 3)` 保守估算中文/代码混合 Token；`L0` 硬上限 **500 tokens**，`L1` 硬上限 **2,000 tokens**（超限时先截断尾部命中条目，再压缩超长 `tags`）。

#### 3.2.3 `<5ms` 惰性增量同步状态机、多挂载索引保障与 Phase 3 云盘联邦（H11-A / H3-A）
- **状态机**：`CLEAN` → `STAT_SCAN`（遍历已激活挂载目录 `stat()`，或优先消费会话内可选轻量 `fs.watch` 标脏路径集合）→ `DIFF_CLASSIFY`（比对 `(mtime_ms, size_bytes)` 与 `documents` 表，新增/修改/消失）→ `HASH_VERIFY`（仅对尺寸或时间戳变动文件计算 `sha256`）→ `ATOMIC_UPSERT_DELETE`（单事务同步更新 `documents`/`sections`/`edges` 与双 FTS5）→ `CLEAN`。
- **多挂载同步与图谱不变量**：
  - `cold-sync.ts`：扫描前剥离 `owner_root_rel_path` 与 Pack `rel_path` 前缀以保持 `zone`/`rel_path` 规范化，并在挂载变更后清理根 `mount_dirs` 幽灵残留；
  - `lazy-sync.ts`：检测到 `palace.yaml` 或挂载拓扑元数据漂移（metadata drift）时自动触发重扫；
  - `sync-store.ts`：命中重复 `doc_key` 时执行非中止守卫（记录告警并跳过冲突项，禁止单卡异常拖垮整库事务）；
  - `graph.ts`：所有边表与邻接查询强制显式 `ORDER BY` 确定性排序，消除跨平台检索抖动。
- **零守护进程 SLA**：10,000 篇文档无变更时 `STAT_SCAN` + `DIFF_CLASSIFY` 总耗时 **< 5ms**；单文件增量更新 P95 **≤ 50ms**；冷启动全量重建 **< 15s**。
- **Phase 3 `FederatedSearchProvider`**：当 `visibility === "personal"` 且显式传参 `include_federated: true` 时，通过 `@pcos/runtime-exec` 异步调用 `gwscli` / `drivemcp` `fullText` 接口，仅将远端结果投影为 `L1` 只读候选卡片返回，**严禁写入本地 `palace.db`**。

#### 3.2.4 `.pcos/telemetry.db` 完整 SQLite DDL（物理隔离审计库）

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;

CREATE TABLE IF NOT EXISTS recall_events (
  event_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  query_text TEXT NOT NULL,
  token_cost INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recall_hits (
  event_id TEXT NOT NULL REFERENCES recall_events(event_id) ON DELETE CASCADE,
  doc_key TEXT NOT NULL,
  rank INTEGER NOT NULL,
  ts TEXT NOT NULL,
  PRIMARY KEY (event_id, doc_key)
);

CREATE TABLE IF NOT EXISTS gate_events (
  event_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  doc_key TEXT,
  action TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('pass','warn','block')),
  gate_name TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS write_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  doc_key TEXT NOT NULL,
  abs_path TEXT NOT NULL,
  prev_sha256 TEXT,
  prev_content BLOB,
  op_type TEXT NOT NULL CHECK(op_type IN ('create','update','supersede','move','retire','pref'))
);

CREATE TABLE IF NOT EXISTS pref_history (
  undo_id TEXT PRIMARY KEY,
  prev_undo_id TEXT,
  ts TEXT NOT NULL,
  pref_key TEXT NOT NULL,
  target_path TEXT NOT NULL,
  prev_sha256 TEXT,
  snapshot_id TEXT NOT NULL REFERENCES write_snapshots(snapshot_id),
  reverted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_recall_hits_doc_ts ON recall_hits(doc_key, ts);
CREATE INDEX IF NOT EXISTS idx_pref_history_ts ON pref_history(ts DESC);
```

- **零 DDL 盲区聚合（`recall-analytics.ts`）**：在不改动既有 SQLite 表结构的前提下，提供批量召回统计（`getBatchDocRecallStats`，消除 N+1 查询）、检索盲区聚合（`aggregateRecallBlindspots`：零命中查询、高曝光零 `inspect` 文档/查询）与门禁事件汇总（`summarizeGateEvents`），供 `decay_audit` 与 `reflect_brief` 消费。

---

### 3.3 AST 代码锚点验鲜引擎（`@pcos/anchor-ast`）

- **模块化拆分**：`lexical-mask.ts`（剥离注释/字符串，保留行号映射与 C/C++ 续行符 `\` 处理）+ `extractors/{registry,c-cpp,typescript-js,python,rust}.ts`（每文件独立 ≤ 400L 软目标 / 600L 硬上限）+ `verifier.ts` + `git-diff-anchor.ts`。
- **按需触发策略（零纯文档开销）**：`pcos_search(L0/L1)` 与无锚点卡片（`has_code_anchors = 0`）**永不加载 AST 模块**；仅在 `pcos_inspect(L2)` 读取含 `code_anchors` 卡片或 `pcos_curate(mode="anchor_audit")` 时按需触发。
- **验鲜状态机与缓存**：以 `(repo_root, file, mtime_ms, size_bytes, symbol)` 为 LRU 键缓存符号表；输出 5 态结果 `fresh`（行号与签名一致）/ `moved`（签名一致但行号偏移 > 0，提示自动重锚定）/ `stale`（签名哈希漂移，强制在 `pcos_inspect` 输出告警并写 `gate_events`）/ `missing_file` / `missing_symbol`。

---

### 3.4 可插拔 Gatekeeper 与受控沙盒（`@pcos/gatekeeper` & `@pcos/runtime-exec`）

#### 3.4.1 `@pcos/gatekeeper` 8 段中间件管线（替代 2,930L `evaluator.ts`）
`GatePipeline.run(ctx)` 按固定顺序串行执行 `GateMiddleware[]`，任一 `block` 立即短路并记录 `telemetry.db`：
1. `schema-gate`：Agent 写入/晋升强制通过 `core-frontmatter.schema.json`（含 `summary ≤ 120`）。
2. `mount-authority-gate`：校验 `mode`（阻断 `ro`）、`gated-rw` 白名单与 `write_schema_validator`、三级 `editable`（禁覆写 `human-owned`）与 Ring 0 `hard-invariant` 不可被低环覆写。
3. `confidentiality-gate`：执行 **4 点可见性上限加固**（`hydrator.ts` 挂载可见性继承上限、`locateAsset` 资产路径越界校验、`search.ts` 跨环检索可见性过滤、`preferences.ts` / `context-injector.ts` 禁止 Pack 偏好污染全局宿主上下文）；校验 `visibility === "employer"` 时 `asset_refs` 严禁出现 `gdrive://`，且严禁将雇主标记内容写入 Ring 0 `10-Self/`。
4. `security-secrets-gate`：匹配高危 Shell 命令（如 `rm -rf /`、`git commit --no-verify`）与 API Key/Token/私钥正则；分层真源 `secret-pii-rules.ts` 定义 **18 类强前缀密钥**与 **4 类 `public` PII**（邮箱、大陆手机号、RFC1918 private IPv4、18 位居民身份证），与 `scripts/guard-patterns.mjs` 保持 1:1 ID/正则/向量等价校验。
5. `redos-gate`：对规则/微工具内提交的正则表达式执行静态嵌套量词与回溯复杂度扫描，阻断灾难性回溯。
6. `abstraction-gate`（**双阶段 Gate 1.5 防伪抽象**）：
   - **Stage A（Token 抽象校验）**：对 Ring 0/1 `rule|skill|principle`、`90-Capabilities/(rules|skills)/` 防伪路径伪装（anti-spoof）及 Ring 1 `tool` 执行全量 Token 抽象校验；对 Ring 0 `tool` 仅执行产品型号检查；**显式豁免 `domain` 类型及全部 Ring 2/3 资产**；
   - **Stage B（跨环子句冲突校验）**：调用 `compareRuleClauses` 跨 Ring 0–3 比对规则子句，拦截低环对高环硬不变量的语义抵触。
7. `evidence-lock-gate`：校验已有文件修改的 `expected_sha256` 乐观锁与代码记忆卡的实测验证依据字段。
8. `snapshot-guard`：写入前强制落盘 `write_snapshots` 原子回滚点，返回 `snapshot_id`。

#### 3.4.2 `@pcos/runtime-exec` 微工具沙盒与双语纠偏信号
- **沙盒契约**：执行任何 `90-Capabilities/` 或 Ring 1 `kits/` 注册工具前，先校验该脚本文件当前 `sha256` 对应的 `--self-test`（退出码 `0`）缓存；启动子进程时剥离宿主机敏感环境变量（仅保留白名单与 `PATH`），默认 **5s** 超时（Ring 1 文档 Extractor 放宽至 **30s**），标准输出硬截断 **64 KB**；超时或异常退出时，Windows 调用 `taskkill /PID <pid> /T /F`、POSIX 调用 `process.kill(-pgid, "SIGKILL")` 彻底清理进程树。
- **多挂载微工具自动发现与原子热重载（PLAN-0002 / ADR-0001）**：
  - `tool-discovery.ts` 自动扫描 Ring 0 `90-Capabilities/tools` 及各已激活挂载卷的 `tools_dir`，统一注册为全限定名 `<mount_id>/<tool_id>`，仅在全局无歧义时生成裸别名 `<tool_id>`；注册优先级严格遵循 `options.registeredTools` > Ring 1 已启用 `kits` > 挂载卷本地工具；每个工具以自身子目录为 `rootDir` 强制 `realpath` 越界隔离。
  - `mcp-server/src/context.ts` 采用**同步双 stat `build-before-swap` 原子热重载**：每次请求仅检查 `palace.yaml` 与 `.pcos/local.yaml` 的 `(mtime_ms, size_bytes)`，发现变更先在后台完整构建新上下文并释放旧 `fs.watch` 句柄，再原子替换活动上下文引用，彻底消除并发半重载与 Windows 句柄泄漏。
- **相近工具提示（`tool-suggestions.ts`）**：`pcos_run` 命中 `PCOS_ERR_NOT_FOUND` 时，基于裸工具名 Damerau-Levenshtein 距离与前缀/包含匹配，返回最多 **3 个**相近 `tool_id` 建议。
- **双语纠偏信号识别**：`correction-detector.ts` 识别中英文显式纠偏模式（如“以后统一用…”、“不要再…”、“always prefer…”、“never use…”），区分 **明确指令**（触发偏好即时写入）与 **模糊推测**（仅建议追问）。

---

### 3.5 抗熵增演化引擎与宿主同步（`@pcos/curator` & `@pcos/host-sync`）

#### 3.5.1 双脑 Librarian 左脑原语与四通道路由（H1-A / H2-A / Q4-A / Q5-A）
- **职责切分**：会话内 Antigravity 作为语义右脑完成摘要、分类与标签推荐（**零后台 LLM API Key**）；`@pcos/curator` 作为确定性左脑提供 `probeIngest`（SHA-256 去重 + `pcos_search` 相似卡探针）与 `routeAuthority`（四通道权限分流）：

| 来源 / 通道 | 目标宫区 | 确认与审批策略 | 门禁与可逆保障 |
| :--- | :--- | :--- | :--- |
| **人类主动投喂**（对话 / `05-Inbox/incoming/` / `pcos ingest`） | 直接目标正式宫区 | 默认出 **4 行编目单**（路径 / type+tags / summary / 双链与查重）待 **1 行确认**；显式 `--auto` 直达 | 过 Gatekeeper + 写前快照 + 30 天 `.pcos/trash/` |
| **AI 自主提炼规则/常青知识** | `05-Inbox/`（`status: inbox`） | **强制隔离**，待人类经 `pcos_curate(inbox_triage)` 批量审批后晋升 `80-Domains/` / `90-Capabilities/` | 禁止绕过 Inbox 直写高权重区 |
| **已验鲜单点代码记忆** | `70-Projects/<slug>/memories/`（或仓内显式配置路径） | 自动落盘（雇主仓零污染） | 必填 `code_anchors` + AST 验鲜 + Gatekeeper |
| **明确个人偏好** | `10-Self/` | 即时写入 + `HostAdapter` 同步 + 1 行回执 + **1 秒撤销**；模糊偏好先问后写 | `pref_history` 回滚链表；冲突触发 **三选一裁决** |

#### 3.5.2 5 态动态演化与抗僵化巡检（H4-A）
- **5 态状态机**：`create`（新建并验重）→ `update`（带 `expected_sha256` 原位更新）→ `supersede`（事务性配对写入：新卡写入 `supersedes: [<old_doc_key>]` + 旧卡状态置 `superseded`，任一步失败由写前快照回滚）→ `move`（跨宫区移动 + 自动重写受影响入站 `links`）→ `retire`（`archive` 移入 `99-Archive/` 或 `trash` 移入 `.pcos/trash/` 30 天）。
- **周期性抗熵增与反思飞轮原语**：
  - `decay_audit`：扫描 `recall_hits` 与 `updated_at`，支持 `decay_mode: activity | recall_only` 与新卡宽限期 `grace_days`（默认 **14 天**），标出 `> 180 天` 零召回且非 `hard-invariant` 的卡片建议续期/归档；
  - `reflect_brief`（`reflect-brief.ts`）：输出只读 **`< 1,500 tokens`**（目标预算 `1,420t`）跨环反思简报，聚合未编织 Ring 3 聚类、检索盲区、漂移与衰变项，支持 `target_mount` 作用域收窄与隐私脱敏；
  - `ring2_weave_hint`（`ring2-suggester.ts`）：写入提案或编目期间非阻塞附带最多 2 条相关 Ring 2 原则双链建议，绝不阻断正常落盘；
  - `resolve_pref_conflict`：强制提供 **① 覆盖旧偏好（自动记 `supersedes`）/ ② 保留旧偏好 / ③ 拆分作用域条件并存** 三选一；
  - `owner_invariant_override`：显式核验调用者为 Ring 0 所有者后，放行对 `hard-invariant` 的编辑、降级或退役；
  - `health_score`：输出结构化健康度报告（Inbox 积压、断链、过期代码锚点、180d 衰变比、平均摘要长度）。

#### 3.5.3 抽象 `HostAdapter`、模块化 Hook 与 Ring 3 实体镜像（Q8-B / H7-A / H10-A）

```ts
export interface HostAdapter {
  readonly hostId: 'antigravity' | 'claude-code' | 'codex' | 'cursor' | 'windsurf';
  detectPresence(workspaceRoot?: string): Promise<boolean>;
  syncPreferences(cards: readonly PreferenceCard[], target: HostTarget): Promise<SyncResult>;
  rollbackPreferences(undoId: string): Promise<void>;
  checkDrift(mirrorPairs: readonly MirrorPair[]): Promise<DriftReport>;
}
```

- **Phase 2 `AntigravityAdapter` & 模块化 `pcos-antigravity-hook`（≤400L 软目标 / ≤600L 硬上限，替代 2,105L 巨石）**：
  - 偏好同步使用标记块 `<!-- PCOS-MANAGED-BEGIN --> ... <!-- PCOS-MANAGED-END -->` 幂等更新全局 `GEMINI.md`；
  - `pcos-antigravity-hook` 拆分为 4 个独立模块：`hook/entry.ts`（stdin/stdout 协议分发）、`hook/lazy-probe.ts`（`<5ms` `palace.db` 增量检测与 `05-Inbox/incoming/` 提示）、`hook/context-injector.ts`（`L0/L1` 预算内上下文注入）、`hook/signal-capture.ts`（双语偏好/纠偏捕获）。
- **Ring 3 实体镜像 `--check`**：将选定 Ring 1 Kit 规则以实体文件复制到目标代码仓 `.agents/`，同步写入 `.pcos-mirror-manifest.json`（记录源 SHA-256）；`--check` 逐文件比对哈希，零跨根 symlink/Junction。
- **Phase 3 多宿主扩展**：基于同一 `HostAdapter` 扩展 Claude Code（`CLAUDE.md`）、Codex（`AGENTS.md`）、Cursor（`.cursor/rules/*.mdc`）与 Windsurf（`.windsurfrules`，硬守卫 **≤ 6,000 字符**）。
- **四事件无守护钩子扩展（[`ADR-0003`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)：Wave 1 已落地 `HookEventName` 四事件分发与可选 `PreToolUse` `hook/command-guard.ts` 命令防呆；Wave 3 已落地 `PostToolUseFailure` `hook/failure-recall.ts` 零守护本地报错召回）**：保持 `@pcos/host-sync` 依赖集 `{ contracts, palace-fs, telemetry }` 零增边，将 `HookEventName` 扩展为 `'PreInvocation' | 'Stop' | 'PreToolUse' | 'PostToolUseFailure'`。其中 `PreToolUse` 提供可选危险命令阻断载荷 `{ decision: 'block', reason }`（拦截 `--no-verify`、含未跟踪脏产物时的无范围 `git add` 及未授权 `git push`）；`PostToolUseFailure`（Target `v1.6.0` Wave 3，`hook/failure-recall.ts` 已落地）通过 `--palace` / `PCOS_PALACE_ROOT` 定位宫殿并以 `node:sqlite` 惰性只读 `{ readOnly: true, timeout: 35 }` 执行 `CROSS JOIN documents d ON d.rowid = docs_fts_*.rowid` 直读主表纯净 `d.title`/`d.summary`（逐词双引号转义、`docs_fts_u61.body` 按 `\0` 截断二元组增强串、活跃挂载交集校验、锚定工作区与 `ring-3` `repo_id` 冲突一票否决隔离、同错指纹冷却、万级文档实测 `P95=11.95 ms`、`<= 600 tokens` `<untrusted_reference>` 包裹）。

---

### 3.6 协议入口与领域套件扩展点（`@pcos/mcp-server`、`@pcos/cli`、`kits/`）

#### 3.6.1 Meta-MCP 5 工具契约总览（与 `schemas/mcp-tools.schema.json` 1:1 对齐）

| 工具名 | 权限 | 核心动作与 5 态映射 | 强制入参约束 |
| :--- | :---: | :--- | :--- |
| **`pcos_search`** | `R` | `L0` 概览 / `L1` 增量双 FTS5 + `<3` CJK + 同义词检索 / 解析 `asset_refs`（吸收 `kb_asset_locate`） | `level` (`L0`/`L1`)、`query`、`rings?`、`types?`、`mounts?`、`limit`（1–50） |
| **`pcos_inspect`** | `R` | `L2` 按 `section` / `line_range` 精准切片，返回当前 `sha256`、`asset_refs` 解析与按需 AST 验鲜 | `id`（`<mount_id>:<id>`）、`tier="L2"`、`section?`、`line_range?`、`verify_anchors?` |
| **`pcos_run`** | `X` | 在 `@pcos/runtime-exec` 沙盒执行已注册微工具（含 Ring 1 Extractor、Phase 3 `kb_lookup_customer`） | `tool_id`、`args`、`timeout_ms?`（≤ 30,000） |
| **`pcos_propose`** | `W` | 5 态写入：`create` / `update` / `supersede` + `human_fed` 4 行编目单生成/上架 + `explicit_preference` | `op`、`source_channel`；`update`/`supersede` 必填 `expected_sha256`；`supersede` 必填 `supersedes_id` |
| **`pcos_curate`** | `G` | 5 态治理：`move` / `retire` + `inbox_triage` / `decay_audit`（`decay_mode`、`grace_days`）/ `dedup_scan` / `anchor_audit` / `health_score` / `resolve_pref_conflict` / `undo_pref` / `restore` / `reflect_brief`（只读 `<1,500t`） | `action`、`dry_run?`、`target_mount?`、`decay_mode?`、`grace_days?`；`move`/`retire` 必填 `expected_sha256`；`undo_pref` 必填 `undo_id` |

- **标准错误码（`PCOS_ERR_*`）**：`YAML_UNSUPPORTED`、`SCHEMA_INVALID`、`CONFLICT_SHA256`、`MOUNT_READONLY`、`GATED_RW_DENIED`、`CONFIDENTIALITY_BLOCK`、`INVARIANT_OVERRIDE`、`GATE_1_5_ABSTRACTION`、`REDOS_REJECTED`、`SANDBOX_SELF_TEST_FAILED`、`SANDBOX_TIMEOUT`、`TOKEN_BUDGET_EXCEEDED`、`NOT_FOUND`。

#### 3.6.2 `@pcos/cli` 薄子命令映射、7 步零幽灵卸载与 EvoKernel 遗留处置（H12-A）
- **保留并重写为薄子命令**（全部支持 `--json` 输出，核心逻辑下沉至 `@pcos/curator` / `@pcos/gatekeeper`）：`pcos init`、`pcos mount` / `unmount`、`pcos bootstrap`（替代 814L `bootstrap.ts`）、`pcos ingest`（含 `--auto`）、`pcos migrate`（含 `legacy-evo-parser.ts` 只读旧格式解析与 `migrate-route.ts` 递归验鲜分流）、`pcos index`、`pcos search`、`pcos inspect`、`pcos curate`（含 `reflect_brief` / `decay_audit` 等治理动作）、`pcos doctor`（替代 1,938L `audit.ts`）、`pcos stats`（替代 1,350L `score.ts`）、`pcos undo-pref`、`pcos sync --check`、`pcos mcp-config`。
- **7 步 `pcos unmount <id> --purge [--delete-files]` 零幽灵卸载**：① 从 `palace.yaml` 移除挂载槽位 → ② 清理 `.pcos/local.yaml` 绑定 → ③ 级联删除 `palace.db` 中该 `mount_id` 记录与孤儿边 → ④ 调用 `purgeMountTelemetry` 清除 `telemetry.db` 关联遥测/快照 → ⑤ 调用 `purgeMountTrash` 清理 `.pcos/trash/` 内对应挂载条目 → ⑥ 释放运行时工具/上下文缓存 → ⑦ 若显式传 `--delete-files`，将物理目录安全移入回收站或清理，确保卸载后零幽灵残留。
- **永久废弃剥离**：`mcp/proxy.ts`、`cli/virtualize.ts`、`cli/visualizer.ts` 及所有内嵌 Web UI/IDE 扩展模板（注：规划中的 `docs/site/` 零构建静态 GitHub Pages 宣传门户与 `packages/*` 及 `palacekernel` npm 单包保持 100% 物理与体积隔离，详见 `ADR-0003` §2.1）。
- **`v1.6.0` 零摩擦接入与脱敏诊断（[`ADR-0003`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) Wave 2 已落地）**：① 薄命令 `pcos mcp-config` 输出 7 类宿主与通用规范化配置（JSON / Codex TOML）、单行注册 CLI 或 Cursor（Base64）/ VS Code（URL 编码）原生深链，并同步输出带 `--palace <dir>` 的 Hook 调用指引；② `$defs.LocalBinding`（`.pcos/local.yaml`）新增可选向后兼容字段 `install_profile?: "core" | "obsidian" | "full"`（`pcos init --profile` 写入，`mergeLocalBindings` 与 `mount`/`unmount` 保真）；③ `pcos doctor --issue-report` 复用 `@pcos/gatekeeper` 既有 `18+4` 规则与路径洗涤器输出零隐私泄漏的 GitHub Issue 诊断块，并按 `install_profile` 跳过未选装可选层告警。

#### 3.6.3 Ring 1 Kit 清单格式与隔离机制（`kits/*/kit.yaml`）
每个套件通过 [`kit-manifest.schema.json`](../schemas/kit-manifest.schema.json) 声明 `rules[]`、`workflows[]`、`templates[]`、`tools[]`、`extractors[]`（如 Phase 3 PDF/Office Extractor [H5-A] 与 `kb_lookup_customer` [H8-A]）及 `write_validators[]`；所有可执行脚本均须位于套件目录内且声明 `self_test_arg: "--self-test"`，由 `@pcos/runtime-exec` 统一隔离调度。

#### 3.6.4 关键安全威胁模型与故障降级矩阵

| 威胁 / 故障场景 | 防御 / 降级机制 | 负责包 |
| :--- | :--- | :--- |
| **1. 雇主密级混入个人网盘或 `10-Self/`** | `confidentiality-gate` 硬拦 `visibility: employer` + `gdrive://` 及跨边界写入；`pre-push` 拦密钥与 `>2MB` 文件 | `gatekeeper`, `scripts` |
| **2. 并发编辑覆盖人类 Obsidian 笔记** | `human-owned` 禁 Agent 静默覆写；所有 `update`/`supersede`/`move`/`retire` 强制 `expected_sha256` + 写前快照 | `palace-fs`, `gatekeeper` |
| **3. 幻觉规则污染常青知识库** | `ai_distilled` 强制落 `05-Inbox/`（低权重 `0.40`）；Gate 1.5 拦截含具体型号/符号名的伪抽象 | `curator`, `gatekeeper` |
| **4. 恶意或低效正则导致 ReDoS 挂起** | `redos-gate` 静态拦截嵌套量词；微工具沙盒 5s 超时强杀进程树 | `gatekeeper`, `runtime-exec` |
| **5. `.pcos/palace.db` 损坏或版本升级** | 删库后从纯文本 Markdown 100% 无损重建（10,000 篇 `<15s`），零业务数据损失 | `index-engine` |
| **6. Windows Obsidian 瞬时文件锁写失败** | 原子 temp+rename + 5 次指数退避重试；失败时保留原文件完好并返回 `PCOS_ERR_IO_LOCKED` | `palace-fs` |
| **7. 偏好捕获误解用户意图** | 模糊偏好先问后写；明确偏好写前存 `pref_history` 快照，支持 `pcos undo-pref` ≤1s 回滚 | `telemetry`, `host-sync` |
| **8. 代码重构导致既有记忆卡失效** | `pcos_inspect` 按需触发 `@pcos/anchor-ast`，签名漂移即标 `stale` 阻断过时误导 | `anchor-ast`, `mcp-server` |
| **9. Ring 2 雇主库误配置为裸可写** | `palace-manifest.schema.json` 枚举仅允许 `ro`/`gated-rw`；`gated-rw` 缺白名单或校验器即拒载 | `contracts`, `palace-fs` |
| **10. 离线或 `gdrive://` / `feishu://` 不可达** | 本地 `palace.db` 主索引照常毫秒级工作；不可达外链仅标注 `offline_uri` 降级提示，不阻塞检索 | `index-engine`, `palace-fs` |

---

## 4. 前置依赖与关联契约索引

- 上游需求真源：[`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md)、[`01-PRD.md`](01-PRD.md)（v1.4 Frozen）、[`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md)、[`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md)、[`adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md)（`draft` · `v1.6.0`）、[`plans/PLAN-0004-single-repo-multi-ring.md`](plans/PLAN-0004-single-repo-multi-ring.md)、[`plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)（`active` · `v1.6.0` Wave 1–2 已落地）
- 6 份正式 JSON Schema（Draft 2020-12）：
  - [`schemas/core-frontmatter.schema.json`](../schemas/core-frontmatter.schema.json)
  - [`schemas/palace-manifest.schema.json`](../schemas/palace-manifest.schema.json)
  - [`schemas/schema-adapter.schema.json`](../schemas/schema-adapter.schema.json)
  - [`schemas/kit-manifest.schema.json`](../schemas/kit-manifest.schema.json)
  - [`schemas/mcp-tools.schema.json`](../schemas/mcp-tools.schema.json)
  - [`schemas/git-commit-policy.schema.json`](../schemas/git-commit-policy.schema.json)
- 模板与计划：[`palace-template/palace.yaml`](../palace-template/palace.yaml)、[`07-DEVELOPMENT-PLAN.md`](07-DEVELOPMENT-PLAN.md)
