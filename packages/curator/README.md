# `@pcos/curator`

- **Pkg Layer**: Pkg Layer 3（依赖 `@pcos/contracts`、`@pcos/palace-fs`、`@pcos/index-engine`、`@pcos/anchor-ast`、`@pcos/gatekeeper`、`@pcos/host-sync`、`@pcos/telemetry`）
- **Canonical Scope**: `curator`
- **职责**: Executor / Curator 抗熵增演化引擎与双脑 Librarian 确定性内核原语（H1-A / H2-A / H4-A）：管理 5 态动态演化（`create`/`update`/`supersede`/`move`/`retire`）、`05-Inbox/` 候选审阅与晋升、重复卡片归并、`Supersedes` 决策链折叠、180 天衰变审计、偏好冲突三选一裁决、过期代码锚点巡检、人类手写卡片非侵入式元数据补齐及宫殿健康度体检。
- **EvoKernel 处置**: 全新架构（替代散落在旧 `handlers.ts` 与 `workbench-actions.ts` 中的演进耦合逻辑）。
- **v1.4.0–v1.5.0 新增能力**: `reflect-brief.ts`（只读 `<1,500t` 跨环反思简报，`buildReflectBriefReport`/`runReflectBrief`）、`ring2-suggester.ts`（非阻塞 `ring2_weave_hint` 最多 2 条原则双链建议）、`propose-batch.ts` 单事务批量融合，以及 `decay_audit` 新增 `decay_mode`（`activity | recall_only`）与 `grace_days`（默认 14 天）。
