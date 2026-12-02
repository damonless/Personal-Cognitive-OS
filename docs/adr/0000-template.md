---
id: pcos-adr-0000-template
type: adr
title: ADR-0000：架构决策记录标准模板
status: active
updated: 2026-12-01
summary: 定义 PCOS 架构决策记录的统一结构，强制包含备选方案、不变量以及向 PRD 反向回流的 caused_by 锚点。
tags:
  - adr
  - template
  - architecture
caused_by: []
supersedes: []
---

# ADR-NNNN：[动词 + 核心架构决策]

- **状态**：`draft | active | superseded | archived`
- **日期**：YYYY-MM-DD
- **Commit 关联 Key**：`[kebab-key]`（与 Git Trailer `Decision:` / `Invariant:` 保持一致）
- **影响范围（Canonical Scopes）**：`contracts`, `palace`, ...
- **反向回流影响（`caused_by`）**：若本决策倒逼产品需求变更，列明受影响的 PRD 章节/决策锚点及修订结果；无则填 `none`。

## 1. 背景与待解问题

简述触发本次决策的技术约束、业务场景或性能/维护瓶颈。

## 2. 拍板决策

明确写出选定的唯一方案及核心设计契约。

## 3. 备选方案与否决理由（Rejected Alternatives）

| 备选方案 | 核心优势 | 否决理由（硬伤/成本） |
| :--- | :--- | :--- |
| 方案 A | ... | ... |
| 方案 B | ... | ... |

## 4. 系统不变量与影响边界（Invariants）

- `[invariant-key-1]`：未来所有修改严禁违背的硬约束。
- 破坏性影响与迁移成本说明。

## 5. 验证方式

列明验证本决策成立的自动化测试、基准指标或验收标准。
