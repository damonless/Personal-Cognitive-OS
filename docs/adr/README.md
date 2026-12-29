# 架构决策记录（Architecture Decision Records, ADR）

本目录沉淀 `Personal Cognitive OS` 演进过程中的全部不可逆或高影响架构决策。

## 核心规则

1. **命名规范**：`ADR-NNNN-<slug>.md`（从 `ADR-0001` 递增编号，与 [`../README.md`](../README.md) §2 保持一致；`0000-template.md` 为历史标准模板）。
2. **反向回流契约（`caused_by`）**：当技术选型或架构评估推翻或修订 [`../01-PRD.md`](../01-PRD.md) 中的既有产品假设时，ADR 必须在 Frontmatter 的 `caused_by` 字段显式指向受影响的 PRD 条款，并同步记录对 PRD 的回流修订。
3. **演进折叠（`supersedes`）**：新决策替代旧决策时，必须将旧 ADR 状态更新为 `superseded`，并在新 ADR 的 `supersedes` 字段记录旧决策 ID，与 Git Commit Trailer 的 `Supersedes: [kebab-key]` 保持一致。

## 决策索引

| 编号 | 决策标题 | 状态 | 影响范围 |
| :--- | :--- | :--- | :--- |
| [`0000`](0000-template.md) | ADR 标准模板（含 `caused_by` 回流协议） | `active` | 模板 |
| [`ADR-0001`](ADR-0001-single-repo-multi-ring.md) | 确立单仓多环宫殿与自包含业务胶囊双模式架构 | `active` | `contracts`, `palace`, `index`, `gate`, `curation`, `exec`, `mcp`, `host`, `cli` |
| [`ADR-0002`](ADR-0002-orthogonal-rings-and-essence-distillation.md) | 确立正交四环认知模型与双层精华提炼架构 | `active` | `contracts`, `palace`, `index`, `gatekeeper`, `curator`, `exec`, `host-sync`, `mcp`, `kits`, `tooling`, `docs` |
| [`ADR-0003`](ADR-0003-static-showcase-and-event-driven-host-hooks.md) | 确立零构建静态宣传门户隔离、四事件无守护钩子与本机生态档位契约 | `draft`（Target `v1.6.0` · [`PLAN-0011`](../plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md)） | `contracts`, `palace`, `host-sync`, `cli`, `tooling`, `docs` |

*注：[`../01-PRD.md`](../01-PRD.md)（v1.4）已冻结；[`ADR-0001`](ADR-0001-single-repo-multi-ring.md) 与 [`ADR-0002`](ADR-0002-orthogonal-rings-and-essence-distillation.md) 已正式落盘生效；[`ADR-0003`](ADR-0003-static-showcase-and-event-driven-host-hooks.md) 已完成 `v1.6.0` 立项设计建档（待实施）。*
