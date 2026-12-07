---
id: palace-readme-70-projects
type: moc
title: 70-Projects Active Repositories Hub
status: active
updated: 2026-12-07
summary: Single-source-of-truth project hubs holding PROJECT_STATE, PRDs, ADRs, and code memories.
tags:
  - palace-skeleton
  - zone-guide
visibility: personal
editable: human-owned
---

# `70-Projects/` — 项目与代码仓活态实例区

- **定位**：每个正式立项的项目或接入代码仓在此拥有独立子目录 `70-Projects/<slug>/`，作为单项目全生命周期的 SSOT 聚合点。
- **典型内容**：项目级 PRD / Brownfield Delta Spec、项目 ADR、跨会话活态 `PROJECT_STATE.md`（单项目唯一可写真源，若仓内留镜像须标单向同步源）、`memories/`（Ring 3 代码锚点记忆默认落盘目录，经 `code_anchors` 锚定目标仓源码且零污染雇主 Git 远端）、新机型/新代码仓 Bootstrap SOP 接入记录、与 Ring 3 代码仓 `.agents/PROFILE.md` 的双向映射。
