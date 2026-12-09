# Built-in Domain Kits（Ring 1 可组合领域套件）

本目录存放 `Personal Cognitive OS` 内置的 **Ring 1 领域套件（Domain Kits）**。

## 职责边界（严禁混淆）

| 层级与位置 | 本质 | 示例 |
| :--- | :--- | :--- |
| **`packages/*`（OS 微内核）** | 领域无关的底层引擎 | 索引、挂载、门禁、AST、沙盒、MCP |
| **`kits/*`（Ring 1 领域套件，本目录）** | 跨项目可复用的通用领域方法论、Schema 扩展、模板、校验器与微工具源码 | 软件工程套件、嵌入式电力电子套件、调研学习套件、交付件质量套件 |
| **宫殿 `90-Capabilities/`（Ring 0 个人实例）** | 个人在真实使用中演进沉淀的专属规则、技能与脚本实例 | 个人习惯规约、个人定制工作流 |
| **外部数据仓（Ring 2 Packs）** | 特定雇主、产品线或行业的数据资产卷 | `${EMPLOYER_KB_ROOT}`（`employer-kb` 工程知识库） |

## 内置套件清单

| 套件目录 | 定位与覆盖场景 |
| :--- | :--- |
| [`software-engineering/`](software-engineering/README.md) | 通用软件工程：Greenfield PRD / Brownfield Delta Spec、ADR `caused_by` 回流、Agent-Native Commit 协议、四步范围收敛评审 |
| [`embedded-power-firmware/`](embedded-power-firmware/README.md) | 电力电子固件套件：对接 `.shared-agents/plugins/embedded-power-firmware-kit`、`${EMPLOYER_KB_ROOT}` `employer-kb` Pack Read-Time Schema Adapter 及 Phase 3 `kb_lookup_customer` 微工具（H8-A） |
| [`research-learning/`](research-learning/README.md) | 模糊探索苏格拉底协议、实证调研证据矩阵、费曼学习心智模型及 Ring 1 PDF/Office 文档提取微工具（H5-A） |
| [`deliverable-qa/`](deliverable-qa/README.md) | 独立交付件质量门禁：承接从 EvoKernel 剥离的 `.xlsx/.docx` 校验工具，永久与 OS 微内核解耦 |
