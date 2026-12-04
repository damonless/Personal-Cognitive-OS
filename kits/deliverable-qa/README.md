# Kit: `deliverable-qa`（Ring 1）

- **Canonical Scope**: `kits`
- **Manifest**: [`kit.yaml`](kit.yaml)（`ring: ring-1`, `version: 0.1.0`）
- **定位**: 办公与工程交付件（`.xlsx` / `.docx` / `.pptx` / `.csv` / `.tsv` / `.json` / `.jsonl` / `.md`）自动化质量门禁套件。
- **EvoKernel 剥离说明**: 将原 `EvoKernel/src/tools/deliverable.ts`（2,096 行巨石）按单一职责拆解为 6 个独立零依赖 ESM 模块（每文件 ≤ 280 行），永久与 OS 微内核隔离。

## 模块拆分与资产清单

| 类别 | ID / 模块 | 路径 | 职责说明 |
| :--- | :--- | :--- | :--- |
| **Rule** | `deliverable-gate-policy` | [`rules/deliverable-gate-policy.md`](rules/deliverable-gate-policy.md) | 零未缓存公式、零公式错误、零占位符泄漏与 OLE2 拒载门禁 |
| **Workflow** | `deliverable-qa-sop` | [`workflows/deliverable-qa-sop.md`](workflows/deliverable-qa-sop.md) | 交付前 4 步自动化质检 SOP |
| **Template** | `deliverable-qa-report` | [`templates/deliverable-qa-report.md`](templates/deliverable-qa-report.md) | 交付件质检结论与缺陷清单报告模板 |
| **Tool** | `deliverable-inspector` | [`tools/deliverable-inspector.mjs`](tools/deliverable-inspector.mjs) | 统一质检入口（含 7 项纯内存 `--self-test` 与 64KB 沙盒输出截断） |
| **Module** | `zip-ooxml` | [`tools/zip-ooxml.mjs`](tools/zip-ooxml.mjs) | OLE2 拦截、ZIP64 保护、Bit-3 内存构建与真实解压字节上限检查 |
| **Module** | `text-checks` | [`tools/text-checks.mjs`](tools/text-checks.mjs) | XML 实体安全解码、Excel 列转换、占位符泄漏扫描与 UTF-8 安全截断 |
| **Module** | `inspect-xlsx` | [`tools/inspect-xlsx.mjs`](tools/inspect-xlsx.mjs) | XLSX 工作表、`<rPh>` 注音剥离、稀疏坐标、公式错误与表头契约校验 |
| **Module** | `inspect-docx-pptx` | [`tools/inspect-docx-pptx.mjs`](tools/inspect-docx-pptx.mjs) | DOCX 段落/表格/标题与 PPTX 幻灯片提取及空页检查 |
| **Module** | `inspect-structured` | [`tools/inspect-structured.mjs`](tools/inspect-structured.mjs) | CSV/TSV 引号与参差列、JSON/JSONL 键校验、Markdown 围栏闭合检查 |

## 受控微工具调用示例（`pcos_run`）

```json
{
  "tool_id": "deliverable-qa/deliverable-inspector",
  "args": {
    "file_path": "./release-notes.xlsx",
    "expected_shape": {
      "sheets": ["Summary"],
      "headers": { "Summary": ["Item", "Status"] },
      "strictColumns": true
    }
  }
}
```
