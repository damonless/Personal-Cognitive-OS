---
id: palace-readme-90-capabilities
type: moc
title: "90-Capabilities Rules, Skills & Micro-Tools"
status: active
updated: 2026-12-07
summary: Personal Ring 0 evolved rules, SOP skills, and self-tested micro-tools.
tags:
  - palace-skeleton
  - zone-guide
visibility: personal
editable: human-owned
---

# `90-Capabilities/` — 个人可演化能力区（Ring 0）

- **定位**：以 Obsidian 原生可见的纯文本方式承载个人在日常实践中沉淀的 Rules、Skills 与受控 Micro-Tools 实例，彻底替代隐形 `.evo/` 目录。
- **与 `kits/` 边界**：OS 源码仓的 `kits/`（Ring 1）存放通用可分发套件源码；本区（Ring 0）存放个人实例与个性化演进资产。
- **微工具自动注册契约（`tools/<tool-id>/manifest.json`）**：在 `90-Capabilities/tools/<tool-id>/` 下提供合法 `manifest.json`（`id`、`runtime: "node" | "python"`、`entrypoint` 或 `entry_script`、`self_test_arg` 默认 `"--self-test"`，可选 `timeout_ms` `500..30000` 及 `description`/`l0_summary`）后，`@pcos/mcp-server` 将于启动时自动注册进 `pcos_run` 沙盒（不覆盖 Ring 1 套件同名工具，新增工具需重载 MCP）。
