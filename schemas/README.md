# Schemas & Protocol Contracts（跨 10–30 年不变契约层）

本目录存放 `Personal Cognitive OS` 的纯文本开放契约（JSON Schema / YAML 规范）。
**核心原则**：只要本目录契约保持向后兼容，无论底层内核在未来 10–30 年从 TypeScript 重写为 Rust 还是下一代运行时，用户的全部记忆宫殿纯文本资产均零损失迁移。

## 1. Core 6 + Pack 扩展双层 Frontmatter 契约（已冻结口径）

| 分类 | 字段清单 | 约束说明 |
| :--- | :--- | :--- |
| **Core 6（核心标准字段）** | `id`、`type`、`title`、`status`、`updated`、`summary` | `status` 枚举：`inbox \| draft \| active \| superseded \| archived`；`summary` ≤ 120 字直供 L1 渐进披露。**人类在 Obsidian 手写缺省字段走 Auto-Hydration 虚拟补全（永不拒索）；Agent 写入与 Curator 晋升强制校验。** |
| **标准可选治理与图谱字段** | `created`、`tags`、`links`、`caused_by`、`supersedes`、`visibility`、`editable`、`policy_level`、`code_anchors`、`asset_refs` | `visibility`: `personal \| employer \| public`；`editable`: `human-owned \| agent-managed \| generated`（三级权属语义，H4-A）；`policy_level`: `hard-invariant \| default-preference`（用于 Ring 0~3 冲突机械裁决，Ring 0 所有者保有编辑/退役权）；跨 Mount 寻址采用 `<mount_id>:<id>` 全限定 ID；冷资产统一用多后端 `AssetProvider` `asset_refs` URI（`local://${ASSETS_ROOT}/...`、`feishu://...`、个人非密级 `gdrive://...`，雇主资产硬禁 `gdrive://`，Q7 / H3-A）。 |
| **Pack 扩展命名空间** | `ext.<pack_id>` | 如 `ext.code_anchor`、`ext.embedded_power`；严禁污染核心字段。 |
| **外部 Pack 零改写兼容** | Read-Time Schema Adapter（声明于 `palace.yaml`） | 挂载历史库（如 `${EMPLOYER_KB_ROOT}` 267 篇 `legacy-kb` 必填 7 字段 `id/type/product/source_type/source_uri/editable/tags`）时在索引读时投影映射（含 `editable: auto-generated -> generated`），严禁强制批量改写存量文件。 |

## 2. 已冻结 Schema 清单（Phase 1 S2 · Draft 2020-12 · 遵循 `PCOS-YAML-1.0`）

> 所有 YAML 配置文件（`palace.yaml`、`.pcos/local.yaml`、`kits/*/kit.yaml`）及 Frontmatter 均受 [`PCOS-YAML-1.0`](../docs/02-ARCHITECTURE.md#312-pcos-yaml-10-受限-yaml-子集文法与-palaceyaml-嵌套收敛h6-a) 约束（Map 深度 ≤ 2、数组内零嵌套 Map）；`.pcos/local.yaml` 契约定义于 [`palace-manifest.schema.json#/$defs/LocalBinding`](palace-manifest.schema.json)。

- [`core-frontmatter.schema.json`](core-frontmatter.schema.json) — 卡片 YAML Frontmatter Core 6 + 标准可选字段（含三级 `editable`、`policy_level`、`asset_refs` URI 策略与 `ext.<pack_id>`）校验
- [`palace-manifest.schema.json`](palace-manifest.schema.json) — `palace.yaml`（Git 跟踪，含 Ring 2 `mode: ro | gated-rw` 与 `asset_policy`）与 `.pcos/local.yaml`（`$defs.LocalBinding`）校验
- [`schema-adapter.schema.json`](schema-adapter.schema.json) — Ring 2 外部 Pack 读时字段投影映射契约（扁平 `value_maps`）
- [`kit-manifest.schema.json`](kit-manifest.schema.json) — Ring 1 `kits/*/kit.yaml` 领域套件声明契约
- [`mcp-tools.schema.json`](mcp-tools.schema.json) — Meta-MCP 5 工具（`pcos_search`/`pcos_inspect`/`pcos_run`/`pcos_propose`/`pcos_curate`）入参与出参契约（含 5 态动态演化与 `expected_sha256` 乐观锁）
- [`git-commit-policy.schema.json`](git-commit-policy.schema.json) — Agent-Native Commit 15 Canonical Scopes 与 Trailer 规则配置
