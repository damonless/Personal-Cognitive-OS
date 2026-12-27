# Kit: `research-learning`（Ring 1）

- **Canonical Scope**: `kits`
- **Manifest**: [`kit.yaml`](kit.yaml)（`ring: ring-1`, `version: 1.5.0`）
- **定位**: 支撑 `20-Exploration/`、`50-Research/` 与 `60-Learning/` 一级认知工作流的通用套件，并提供零三方依赖的 Ring 1 文档文本提取微工具（H5-A）。

## 套件资产清单

| 类别 | ID | 路径 | 用途说明 |
| :--- | :--- | :--- | :--- |
| **Rule** | `exploration-guardrails` | [`rules/exploration-guardrails.md`](rules/exploration-guardrails.md) | 探索期禁止过早输出代码/架构，强制苏格拉底反问与保留证伪记录 |
| **Rule** | `evidence-epistemology` | [`rules/evidence-epistemology.md`](rules/evidence-epistemology.md) | 一手/二手证据分级、置信度标注与跨域外推隔离 |
| **Workflow** | `fuzzy-exploration` | [`workflows/fuzzy-exploration.md`](workflows/fuzzy-exploration.md) | 场景 A 模糊探索协议与三选一退出门禁 |
| **Workflow** | `deep-research` | [`workflows/deep-research.md`](workflows/deep-research.md) | 场景 C1 有界深度调研与多源交叉核验协议 |
| **Workflow** | `systematic-learning` | [`workflows/systematic-learning.md`](workflows/systematic-learning.md) | 场景 C2 费曼学习与 `50 -> 60 -> 80` 晋升清单 |
| **Workflow** | `distill-and-weave` | [`workflows/distill-and-weave.md`](workflows/distill-and-weave.md) | 原始冷资产无损暂存（IR + Fact Ledger）与多对多精华卡编织工作流 |
| **Workflow** | `weekly-reflect-and-weave` | [`workflows/weekly-reflect-and-weave.md`](workflows/weekly-reflect-and-weave.md) | 零后台 API 周回顾飞轮工作流（消费 `reflect_brief` 编织跨环经验） |
| **Template** | `exploration-hypothesis-tree` | [`templates/exploration-hypothesis-tree.md`](templates/exploration-hypothesis-tree.md) | 假设树、反问记录与退出门禁决策模板 |
| **Template** | `research-evidence-matrix` | [`templates/research-evidence-matrix.md`](templates/research-evidence-matrix.md) | 证据分级矩阵、置信度边界与反论证模板 |
| **Template** | `feynman-concept-card` | [`templates/feynman-concept-card.md`](templates/feynman-concept-card.md) | 费曼概念卡与边界反例自测模板 |
| **Template** | `weekly-reflection-agenda` | [`templates/weekly-reflection-agenda.md`](templates/weekly-reflection-agenda.md) | 周回顾议程模板（覆盖跨环编织、证据缺口、漂移与衰变决策） |
| **Extractor** | `document-extractor` | [`tools/document-extractor.mjs`](tools/document-extractor.mjs) | 零依赖 `.pdf`/`.docx`/`.xlsx`/`.pptx` 文本提取器（支持 `--self-test`） |

## 受控微工具调用示例（`pcos_run` · H5-A）

```json
{
  "tool_id": "research-learning/document-extractor",
  "args": {
    "file_path": "/path/to/document.pdf",
    "max_chars": 16000
  }
}
```

> **多模态回退（H5-A）**：当扫描版或加密 PDF 无法提取纯文本时，提取器返回结构化 `fallback_hint`，由双脑 Librarian 交回宿主原生多模态 `read_file` 处理，确保 `packages/*` 微内核保持零三方运行时依赖。
