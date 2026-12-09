# Cataloging Workbench Integration (`integrations/cataloging-workbench/`)

> **状态**：`Active — Phase 3B (Card E3-C)`
> **上游依据**：[`../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) §4 · [`../../docs/plans/0001-ecosystem-workbench-master-plan.md`](../../docs/plans/0001-ecosystem-workbench-master-plan.md#E3-C)

## 1. 定位与三层提取策略

图书编目加工台是位于 `@pcos/*` 微内核之外的独立异构资料加工流水线，负责将进入 `${ASSETS_ROOT}/00-Intake/` 的原始文档转化为符合 Core 6 规范的精炼 Markdown 卡片，并完成不可变原件归档。

| 层级 | 安装策略 | 核心组件 | 典型适用场景 |
| :--- | :--- | :--- | :--- |
| **L1 · 默认轻量层** | 默认纯 CPU 安装 | `markitdown`、`pymupdf`、`pdfplumber`、`openpyxl`、`xlrd`、泛化 Altium 文本解析器 | 常规 PDF 文本层、Office 表格/文档、文本型 BOM / 原理图元数据批量提取 |
| **L2 · 多模态兜底层** | 零本地模型开销 | AI 宿主原生多模态 `read_file` | 扫描件 PDF（低文本密度或空白页占比过高）、示波器波形截图、高密度原理图精读 |
| **L3 · 重型扩展配置** | 可选 `Optional Profile` | `docling`、`mineru`（`--extra heavy-ocr`） | 具备独立 GPU 或离线重度版面还原需求的高级环境 |

## 2. 安装与依赖复现

```bash
# 1. 主力方式（推荐）：使用 uv + uv.lock 一键复现 L1 轻量环境
uv sync
# 可选启用 L3 重型 OCR 配置：
uv sync --extra heavy-ocr

# 2. 国内网络镜像按需配置（见 .env.example）：
# UV_DEFAULT_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple
# PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple

# 3. 标准回退方式（无 uv 时）：
python -m venv .venv
# Windows: .venv\Scripts\activate  |  POSIX: source .venv/bin/activate
pip install -e .
```

运行态隔离铁律：`.venv/`、`__pycache__/`、`.pytest_cache/` 与 `.env` 由根 `.gitignore` 与 `scripts/pre-push-guard.mjs` 双重拦截，严禁进入 Git。

## 3. CLI 子命令与编目契约

入口命令：`pcos-catalog`（或 `python -m cataloging_workbench.cli`）：

- `pcos-catalog scan --assets <assets_root> [--json]`：扫描 `${ASSETS_ROOT}/00-Intake/`，自动跳过编译器/IDE 安装包、临时锁文件与缓存目录。
- `pcos-catalog extract <file> [--out <draft.md>] [--json]`：执行 L1 提取与置信度评估；若需 L2 精读，输出 `needs_l2_multimodal=true` 与 `l2_reason`，提示交由 AI 宿主原生 `read_file` 处理。
- `pcos-catalog catalog <file> --assets <assets_root> --palace <palace_root> [--zone <zone>] [--dry-run] [--auto] [--json]`：
  - `--dry-run`：仅预览扫描、提取与计划锁定路径/SHA-256，不移动文件、不写 `manifest.yaml`、不写 Palace。
  - 默认确认态（无 `--auto`）：将原件不可变移入 `${ASSETS_ROOT}/10~60` 分区并写入 `manifest.yaml`（绝不覆盖同名文件），生成 Core 6 草稿卡片（含 `local://${ASSETS_ROOT}/...` URI）并调用 `pcos ingest` 输出 4 行 `pending_confirmation` 编目单。
  - `--auto`：自动上架入库并将返回的 `doc_key` 回写至 `manifest.yaml` 的 `palace_doc_ids`。
