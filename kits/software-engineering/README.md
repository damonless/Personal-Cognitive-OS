# Kit: `software-engineering`（Ring 1）

- **Canonical Scope**: `kits`
- **Manifest**: [`kit.yaml`](kit.yaml)（`ring: ring-1`, `version: 0.1.0`）
- **定位**: 跨语言通用软件工程能力套件，提供 Greenfield/Brownfield 设计模板、PRD⇄ADR `caused_by` 反向回流检查器、Agent-Native Commit 规范与 Ring 3 新仓一键接入模板。

## 套件资产清单

| 类别 | ID | 路径 | 用途说明 |
| :--- | :--- | :--- | :--- |
| **Rule** | `agent-native-commit` | [`rules/agent-native-commit.md`](rules/agent-native-commit.md) | Tier 1/2 提交规范、Canonical Scopes、Trailers 与 Windows LF 门禁 |
| **Rule** | `scope-bounded-review` | [`rules/scope-bounded-review.md`](rules/scope-bounded-review.md) | 四步范围收敛流程与存量缺陷三级分流清单 |
| **Workflow** | `prd-adr-backflow` | [`workflows/prd-adr-backflow.md`](workflows/prd-adr-backflow.md) | Greenfield / Brownfield 双入口设计与 `caused_by` 反向回流闭环 |
| **Workflow** | `repo-bootstrap-sop` | [`workflows/repo-bootstrap-sop.md`](workflows/repo-bootstrap-sop.md) | Ring 3 代码仓 5 步接入 SOP（`PROFILE.md` + 实体镜像 + Hooks） |
| **Template** | `greenfield-prd` | [`templates/greenfield-prd.md`](templates/greenfield-prd.md) | 新项目完整 PRD 骨架（含 Explicit Non-Goals 与决策锚点） |
| **Template** | `brownfield-delta-spec` | [`templates/brownfield-delta-spec.md`](templates/brownfield-delta-spec.md) | 旧项目增量 Delta Spec 骨架（影响半径、非修改边界与三级分流） |
| **Template** | `adr-with-backflow` | [`templates/adr-with-backflow.md`](templates/adr-with-backflow.md) | 含 `caused_by` 反向回流锚点的标准 ADR 模板 |
| **Template** | `repo-profile` | [`templates/repo-profile.md`](templates/repo-profile.md) | `pcos bootstrap` 渲染 `.agents/PROFILE.md` 的标准模板 |
| **Template** | `project-state` | [`templates/project-state.md`](templates/project-state.md) | `pcos bootstrap` 渲染 `70-Projects/<slug>/PROJECT_STATE.md` 的活态模板 |
| **Tool** | `adr-backflow-check` | [`tools/adr-backflow-check.mjs`](tools/adr-backflow-check.mjs) | 校验 ADR `caused_by` 指向及 PRD 双向回流引用闭合（支持 `--self-test`） |

## 受控微工具调用示例（`pcos_run`）

```json
{
  "tool_id": "software-engineering/adr-backflow-check",
  "args": {
    "root_dir": "./docs",
    "strict_backref": true
  }
}
```
