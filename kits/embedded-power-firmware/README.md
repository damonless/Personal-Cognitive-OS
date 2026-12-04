# Kit: `embedded-power-firmware`（Ring 1）

- **Canonical Scope**: `kits`
- **Manifest**: [`kit.yaml`](kit.yaml)（`ring: ring-1`, `version: 0.1.0`）
- **定位**: 嵌入式电力电子与固件开发领域套件（跨架构通用规约、Ring 2 只读 Read-Time Schema Adapter 预设、Ring 3 新机型 Bootstrap 模板与 `kb_lookup_customer` 受控微工具，零硬编码特定雇主/机型细节）。

## 套件资产清单

| 类别 | ID | 路径 | 用途说明 |
| :--- | :--- | :--- | :--- |
| **Rule** | `cross-arch-firmware-safety` | [`rules/cross-arch-firmware-safety.md`](rules/cross-arch-firmware-safety.md) | 跨架构字长可移植性、ISR/DMA 原子性与定点饱和安全规约 |
| **Rule** | `ring-isolation-and-adapter` | [`rules/ring-isolation-and-adapter.md`](rules/ring-isolation-and-adapter.md) | Ring 1/2/3 隔离边界、Ring 2 只读适配器挂载与雇主密级隔离 |
| **Workflow** | `new-model-bootstrap-sop` | [`workflows/new-model-bootstrap-sop.md`](workflows/new-model-bootstrap-sop.md) | 新硬件机型 / 固件仓 5 步接入 SOP（`PROFILE.md` + 实体镜像） |
| **Workflow** | `customer-release-lookup` | [`workflows/customer-release-lookup.md`](workflows/customer-release-lookup.md) | 客户定制档案、软体修改记录与冷资产只读检索工作流 |
| **Template** | `repo-profile` | [`templates/repo-profile.md`](templates/repo-profile.md) | `pcos bootstrap` 渲染固件仓 `.agents/PROFILE.md` 的标准模板 |
| **Template** | `project-state` | [`templates/project-state.md`](templates/project-state.md) | `pcos bootstrap` 渲染 `70-Projects/<slug>/PROJECT_STATE.md` 的模板 |
| **Template** | `schema-adapter-preset` | [`templates/schema-adapter-preset.md`](templates/schema-adapter-preset.md) | 雇主无关的 Ring 2 电力电子知识库 Read-Time Schema Adapter 预设 |
| **Tool** | `kb_lookup_customer` | [`tools/kb_lookup_customer.mjs`](tools/kb_lookup_customer.mjs) | 按客户名或分支名只读聚合客户定制档案、修改记录与关联资产（支持 `--self-test`） |

## 受控微工具调用示例（`pcos_run` · H8-A）

```json
{
  "tool_id": "embedded-power-firmware/kb_lookup_customer",
  "args": {
    "customer_or_branch": "AcmePower"
  }
}
```
