---
id: pcos-doc-plans-index
type: moc
title: PCOS 内核修复与演进计划书总索引（Change Plans Registry）
status: active
updated: 2027-01-02
summary: 统一登记 PCOS 历次内核修复、架构演进与资产迁移可追溯计划书，确保原因、方案、时间戳、Commit 与验证全闭环可溯源。
tags:
  - plans
  - governance
  - traceability
  - roadmap
visibility: personal
editable: human-owned
---

# PCOS 内核修复与演进计划书总索引（`docs/plans/`）

> **治理原则**：`docs/07-DEVELOPMENT-PLAN.md` 作为 `v1.0.0` 立项至 GA 发布（S1–S18）的冻结历史总纲保留不膨胀；后续每次对 PCOS 内核的缺陷修复、架构演进或资产迁移，均按 [`0000-change-plan-template.md`](0000-change-plan-template.md) 独立建档，登记于本表并随代码同步推送远端。

## 1. 全量计划书注册表

| 编号 / 版本 | 计划书文档 | 类型 | 状态 | 动工 → 完工时间（+08:00） | 基线 → 落地 Commit / Tag |
| :---: | :--- | :--- | :---: | :--- | :--- |
| **`v1.0.0`** | [`../07-DEVELOPMENT-PLAN.md`](../07-DEVELOPMENT-PLAN.md) | 立项全周期（S1–S18） | ✅ Closed | `2026-12-02` → `2026-12-04` | `git init` → `2e627bd` (`v1.0.0`) |
| **`v1.0.1`** | [`../09-REMEDIATION-AND-MIGRATION-PLAN.md`](../09-REMEDIATION-AND-MIGRATION-PLAN.md) | 缺陷修复 + 存量迁移（R1–R6 · M1–M6） | ✅ R1–R6 / M1–M5 Done · ⏳ M6 删源待人工终审 | `2026-12-07 22:10` → `2026-12-07 23:40` | `2e627bd` → `b6a3b97`（宫殿 `2a42806`） |
| **`PLAN-0001`** | [`0001-ecosystem-workbench-master-plan.md`](0001-ecosystem-workbench-master-plan.md) | 四层生态补齐、宫殿精细化、编目原件库与开源脱敏（Phase 0–4） | ✅ Completed（Phase 0–4 全闭环 · `v1.2.0`） | `2026-12-08 20:26` → `2026-12-10 01:18` | `b6a3b97` → `2b80c87` (`v1.2.0`) |
| **`PLAN-0002`** | [`PLAN-0002-palace-capability-tool-autoload.md`](PLAN-0002-palace-capability-tool-autoload.md) | 宫殿 `90-Capabilities/tools` 微工具沙盒自动注册（`runtime-exec` + `mcp-server`） | ✅ Completed（CI `48467934339` 5/5 全绿） | `2026-12-10 11:45` → `2026-12-10 11:54` | `f0d3ba5` → `b17e28d`, `7b0faf3` |
| **`PLAN-0003`** | [`PLAN-0003-defects-hardening.md`](PLAN-0003-defects-hardening.md) | 核心引擎、PDF 零依赖提取与宿主同步缺陷加固（`DEF-001` ~ `DEF-008`） | ✅ Completed（CI `49077488915` 5/5 全绿） | `2026-12-13 14:16` → `2026-12-13 14:36` | `704b393` → `5f48cf2`, `ec78162`, `978c898` |
| **`PLAN-0004`** | [`PLAN-0004-single-repo-multi-ring.md`](PLAN-0004-single-repo-multi-ring.md) | 单仓多环宫殿与自包含业务胶囊双模式架构演进（`v1.3.0` · [`RELEASE-v1.3.0.md`](../releases/RELEASE-v1.3.0.md)） | ✅ Completed（Phase 0–4 全闭环 · `v1.3.0`） | `2026-12-15 11:45` → `2026-12-15 16:40` | `d6a7b6c` → `9409bad` (`v1.3.0`, CI `49494801565` / `49499893704`) |
| **`PLAN-0005`** | [`PLAN-0005-essence-palace-and-orthogonal-rings.md`](PLAN-0005-essence-palace-and-orthogonal-rings.md) | 正交四环认知模型、高信噪比检索、同级双链与双层精炼融合管道（`v1.4.0` · [`ADR-0002`](../adr/ADR-0002-orthogonal-rings-and-essence-distillation.md) · [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)） | ✅ Completed（Wave 0–3 全闭环 · `v1.4.0`） | `2026-12-21 10:55` → `2026-12-21 11:48` | `9610722` → `949209f`, `7168d72`, `a50f047`, `261cb0f` |
| **`PLAN-0006`** | [`PLAN-0006-audit-remediation-and-gate-hardening.md`](PLAN-0006-audit-remediation-and-gate-hardening.md) | 正交四环与融合管道红队审计缺陷加固（`DEF-015` ~ `DEF-030` · Wave B1/B2 · `v1.4.0` · [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)） | ✅ Completed（Wave B1/B2 全闭环 · `v1.4.0`） | `2026-12-21 15:16` → `2026-12-21 17:25` | `54a2854` → `9d52037`, `5e5fd0e` |
| **`PLAN-0007`** | [`PLAN-0007-incremental-edge-resolution-sla.md`](PLAN-0007-incremental-edge-resolution-sla.md) | 万级语料增量边解析 `SLA-3` 修复与索引边界加固（`DEF-031` ~ `DEF-033` · `v1.4.0` · [`RELEASE-v1.4.0.md`](../releases/RELEASE-v1.4.0.md)） | ✅ Completed（`v1.4.0` · CI `50997076244` 5/5 全绿） | `2026-12-22 14:46` → `2026-12-22 15:11` | `6336a82` → `72b136a` (`v1.4.0`) |
| **`PLAN-0008`** | [`PLAN-0008-sync-and-gate-hardening.md`](PLAN-0008-sync-and-gate-hardening.md) | 索引同步、门禁精度与出口密钥加固（`DEF-034` ~ `DEF-038 Part ①` + `WIKI-01` · `v1.4.1` · [`RELEASE-v1.4.1.md`](../releases/RELEASE-v1.4.1.md)） | ✅ Completed（`v1.4.1` · CI `51540000563` 5/5 全绿） | `2026-12-24 15:22` → `2026-12-24 15:57` | `e07d375` → `1a1c3a1`, `a33aa81`, `f191254` (`v1.4.1`) |
| **`PLAN-0009`** | [`PLAN-0009-cognitive-flywheel-and-recall-bench.md`](PLAN-0009-cognitive-flywheel-and-recall-bench.md) | 认知飞轮、防过拟合中英召回准确率基准、遥测去致盲、分层密钥/出口 PII、L1 热路径降延与 `DEF-039`（3-Wave 跨会话 · `v1.5.0` · [`RELEASE-v1.5.0.md`](../releases/RELEASE-v1.5.0.md)） | ✅ Completed（`v1.5.0` · CI `52112690021` 5/5 全绿） | `2026-12-24 17:17` → `2026-12-27 21:08` | `d8adc94` → `dd1b514`, `1e6f92d`, `23cdaf8`, `f7a6f4f`, `698046b`, `53ecb6c` (`v1.5.0`) |
| **`PLAN-0010`** | [`PLAN-0010-palacekernel-npm-bundle-and-public-launch.md`](PLAN-0010-palacekernel-npm-bundle-and-public-launch.md) | `PalaceKernel` 零依赖单包 `npx` 分发构建器、私词外置脱钩、三系统 CI 矩阵与中英双语开源门面升级 | ✅ Completed（CI `52212130881` 6/6 全绿） | `2026-12-27 23:20` → `2026-12-28 11:01` | `2107025` (`v1.5.0`) → `0516160`, `3178844`, `40b86f8`, `bd61645`, `d728e5d`, `19d3a68`, `34bf047`, `d607a37` |
| **`PLAN-0011`** | [`PLAN-0011-showcase-onboarding-and-governance-ratchet.md`](PLAN-0011-showcase-onboarding-and-governance-ratchet.md) | 零构建宣传门户、零摩擦多宿主接入、零守护报错主动召回与工程棘轮演进（`v1.6.0` · [`ADR-0003`](../adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) · [`RELEASE-v1.6.0.md`](../releases/RELEASE-v1.6.0.md)） | ✅ Completed（`v1.6.0` · CI `52764158213` 6/6 全绿） | `2026-12-30 09:22` → `2026-12-30 22:05` | `02c6003` → `d59194c`, `d3599c9`, `7530605`, `49fb183`, `3675d02`, `d283ab8`, `08eeefb`, `3c5eb48` (`v1.6.0`) |
| **`PLAN-0012`** | [`PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md`](PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md) | 发布前口径统一、防漂移工程棘轮、60 秒 Aha 闭环与单一 `v1.7.0` 发版（Wave 1–5 · [`RELEASE-v1.7.0.md`](../releases/RELEASE-v1.7.0.md)） | ✅ Completed（`v1.7.0` · CI `53184636387` 6/6 全绿） | `2027-01-01 18:25` → `2027-01-02 03:08` | `0cfbe7a` (`v1.6.0`) → `84e28dd`, `26ff67b`, `293f269`, `ba66800`, `8754072`, `1df88ff` (`v1.7.0`) |
| **模板** | [`0000-change-plan-template.md`](0000-change-plan-template.md) | 后续内核变更标准模板 | ✅ Active | — | — |

## 2. 强制追溯纪律（适用于所有未来内核变更）

1. **先计划后改码**：动手修改 `packages/*/src/**`、`schemas/**`、`scripts/**` 或 `kits/**` 前，先按模板创建 `docs/plans/PLAN-NNNN-<slug>.md`（中文标题统一为 `PCOS 推进计划书 · PLAN-NNNN：<标题>`），或更新现役编号计划书。既有 [`0001-ecosystem-workbench-master-plan.md`](0001-ecosystem-workbench-master-plan.md) 保留原路径以保护引用，自 **`PLAN-0002`** 起严格采用 `PLAN-NNNN-` 前缀；全仓 7 类文档命名契约见 [`../README.md`](../README.md) §2。
2. **六要素完备**：必须明确记录 ① 问题现象与根本原因、② 能力边界与 Non-Goals、③ 最小不破架构方案、④ 精确动工与完工时间戳、⑤ 逐项 Commit SHA 与自动化测试实证、⑥ 回滚预案。
3. **公开仓脱敏红线**：本引擎仓为 Public，任何计划书严禁出现雇主仓库名、具体机型、客户名、机密路径或源码业务符号。
4. **同步远端闭环**：完工并通过全部本地门禁与远端 CI 后，同步更新计划书状态、本表与 `PROJECT_STATE.md` 并推送至 `origin/main`。
