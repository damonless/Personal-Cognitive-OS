# PCOS Ecosystem Integrations (`integrations/`)

> **定位**：本目录是 `Personal Cognitive OS` 公开母仓的**生态外接与可复用集成层**，严格独立于 `packages/*` 11 包认知微内核，用于存放面向人类工作台、异构资料编目加工台与第三方工具的可复现安装配方与胶水脚本。

## 1. 生态子集成总览

| 子目录 | 目标阶段 | 状态 | 职责边界 |
| :--- | :---: | :---: | :--- |
| [`obsidian/`](obsidian/README.md) | **Phase 1 (`E1-B`)** | `Active (v1.2.0)` | Obsidian 4 插件核心配置预设、原生 `Bases`/CSS Snippets、`.obsidian/graph.json` 防噪规范与外部 Obsidian Skills 声明式一键安装配方 |
| [`cataloging-workbench/`](cataloging-workbench/README.md) | **Phase 3B (`E3-C`)** | `Active (v1.2.0)` | 图书编目加工台：L1 轻量 CPU 提取（`MarkItDown` / `pymupdf` / `pdfplumber` / `openpyxl` / `xlrd` / 泛化 CAD 解析）+ L2 宿主多模态兜底 + L3 `Docling`/`MinerU` Optional Profile + `uv` 依赖工程 |

## 2. 架构边界与工程治理硬约束

1. **零反向入侵微内核**：`integrations/**` 严禁以相对路径导入 `packages/*/src/**`，仅允许通过公开 CLI（`pcos`）、Meta-MCP（`pcos_*`）或 `schemas/*.schema.json` 契约与微内核交互。
2. **源码体积与命名门禁**：全部脚本文件（`.mjs`、`.js`、`.ts`、`.py`、`.sh`、`.ps1`）受 `scripts/check-file-limits.mjs` 约束（软目标 ≤ 400 行、CI 硬上限 600 物理行，禁设 `utils`/`helpers`/`common`/`misc`/`shared` 垃圾桶文件名）。
3. **脱敏与运行态洁净门禁**：全部文件受 `scripts/pre-push-guard.mjs` 守护——严禁硬编码本机绝对路径、雇主/客户信息或密钥，严禁提交 `.venv/`、`__pycache__/`、`node_modules/` 或 `.obsidian/{workspace,workspace-mobile,graph}.json`。
4. **Canonical Scope 归属**：保持 `.gitmessage` 15 个标准 Scope 兼容——本目录脚本、配方、配置与测试提交使用 `tooling`，纯说明文档使用 `docs`，跨 Scope 变更使用 `multi` + `Scopes:`。

## 3. 上游蓝图与执行计划

- 生态全景概念与可替换性矩阵：[`../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md)
- 四阶段单卡执行计划：[`../docs/plans/0001-ecosystem-workbench-master-plan.md`](../docs/plans/0001-ecosystem-workbench-master-plan.md)
