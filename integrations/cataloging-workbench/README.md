# Cataloging Workbench Integration (`integrations/cataloging-workbench/`)

> **状态**：`Reserved — Scheduled for Phase 3B (Card E3-C)`
> **上游依据**：[`../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) §4 · [`../../docs/plans/0001-ecosystem-workbench-master-plan.md`](../../docs/plans/0001-ecosystem-workbench-master-plan.md#E3-C)

## 1. 定位与三层提取策略

图书编目加工台是位于 `@pcos/*` 微内核之外的独立异构资料加工流水线，负责将进入 `${ASSETS_ROOT}/00-Intake/` 或 `05-Inbox/incoming/` 的原始文档转化为符合 Core 6 规范的精炼 Markdown 卡片，并完成不可变原件归档。

面向无独立 CUDA GPU 的通用桌面环境，提取能力按计算开销分为三层：

| 层级 | 安装策略 | 核心组件 | 典型适用场景 |
| :--- | :--- | :--- | :--- |
| **L1 · 默认轻量层** | 默认安装（纯 CPU） | `MarkItDown`、`pymupdf`、`pdfplumber`、`openpyxl`、`xlrd`、泛化 Altium 硬件文本解析器 | 常规 PDF 文本层、Office 表格/文档、文本型 BOM / 原理图元数据批量提取 |
| **L2 · 多模态兜底层** | 零本地模型开销 | AI 宿主原生多模态 `read_file` | 复杂跨页合并表格、扫描件 PDF、示波器波形截图与高密度原理图精读 |
| **L3 · 重型扩展配置** | 开源仓 `Optional Profile`（按需开启） | `Docling`、`MinerU` | 具备独立 GPU 或离线大批量重度版面还原需求的高级用户 |

## 2. 开源 Python 依赖复现标准（Phase 3B 落地）

1. **主力安装方式（推荐）**：基于 **`uv` + `pyproject.toml` + `uv.lock`** 一键锁版本复现：
   ```bash
   # 默认 L1 轻量配置（国内网络可按需设置 UV_DEFAULT_INDEX）
   uv sync

   # 可选启用 L3 重型解析配置（仅限具备对应算力环境）
   uv sync --extra heavy-ocr
   ```
2. **标准回退方式（无 `uv` 环境）**：
   ```bash
   python -m venv .venv
   # Windows: .venv\Scripts\activate  |  POSIX: source .venv/bin/activate
   # 国内网络可按需设置 PIP_INDEX_URL
   pip install -e .
   ```
3. **运行态隔离铁律**：`.venv/` 与 `__pycache__/` 由根 `.gitignore` 与 `scripts/pre-push-guard.mjs` 双重拦截，严禁进入 Git 版本库。

## 3. 端到端编目流水线契约

1. **收件扫描**：读取 `${ASSETS_ROOT}/00-Intake/` 待处理文件，跳过编译器安装包与临时缓存；
2. **分级提取**：优先执行 L1 提取生成结构化草稿；若检测到扫描页/提取置信度不足，输出明确标记交由 L2 AI 宿主原生多模态 `read_file` 精读；
3. **原件入库锁定**：按目标资产类别移入 `${ASSETS_ROOT}/10~60` 对应分区（永不改名），计算 SHA-256 并追加写入 `${ASSETS_ROOT}/manifest.yaml`；
4. **编目上架**：生成含 Core 6 Frontmatter、`asset_refs: ["local://${ASSETS_ROOT}/..."]` 与干净摘要的 Markdown 卡片，调用 `pcos ingest` 输出 4 行编目单完成人工或 `--auto` 上架。

## 4. 预留子目录结构（Phase 3B `E3-C` 填充）

```text
integrations/cataloging-workbench/
├── README.md                  # 本说明文档
├── pyproject.toml             # [Phase 3B] L1 默认依赖 + [project.optional-dependencies] heavy-ocr
├── uv.lock                    # [Phase 3B] 跨平台确定性锁文件
├── src/cataloging_workbench/  # [Phase 3B] 拆分 <=600L 的提取器、manifest 锁入库与 pcos ingest 桥接模块
└── tests/                     # [Phase 3B] 提取器、哈希锁定与断链校验单元测试
```
