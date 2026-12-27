# `@pcos/telemetry`

- **Pkg Layer**: Pkg Layer 1（仅依赖 `@pcos/contracts`）
- **Canonical Scope**: `telemetry`
- **职责**: 独占管理物理隔离的 `.pcos/telemetry.db`（严禁与 `palace.db` 混表），记录检索召回指标、Gatekeeper 拦截审计、Curator 熵增指标以及偏好变更版本链表（支撑对话/CLI 1 秒撤销）。
- **EvoKernel 处置**: 从 `src/core/telemetry.ts`（2,917L）物理分库拆出重写。
- **v1.4.0–v1.5.0 新增能力**: `recall-analytics.ts` 提供零 DDL 批量召回统计（`getBatchDocRecallStats`）、检索盲区聚合（`aggregateRecallBlindspots`：零命中查询、高曝光零 `inspect` 文档/查询）与门禁事件汇总（`summarizeGateEvents`）。
