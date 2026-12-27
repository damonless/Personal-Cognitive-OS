# `@pcos/cli`

- **Pkg Layer**: Pkg Layer 4（薄命令入口层，依赖 `@pcos/contracts`、`@pcos/palace-fs`、`@pcos/telemetry`、`@pcos/index-engine`、`@pcos/gatekeeper`、`@pcos/host-sync`、`@pcos/curator`；每个子命令严格独立文件，严禁堆砌业务逻辑）
- **Canonical Scope**: `cli`
- **职责**: 提供人类与自动化脚本调用的 `pcos` CLI：`init`、`mount`、`unmount`、`index`、`ingest`（H1-A）、`bootstrap`、`doctor`、`stats`、`curate`、`sync-hosts`、`undo-pref`、`migrate` 等薄子命令，支持人类可读表格与 `--json` 双模式输出。
- **EvoKernel 处置**: 推倒重写，彻底废弃 `cli/index.ts`（4,580L）、`cli/init.ts`（2,448L）、`cli/harness.ts`（2,446L）、`cli/ui.ts`（1,927L）、`cli/virtualize.ts`（905L）与 `cli/visualizer.ts`（894L），将 `cli/{bootstrap.ts(814L), audit.ts(1,938L), score.ts(1,350L)}` 重写为薄 CLI 命令（H12-A）。
- **v1.4.0–v1.5.0 新增能力**: `pcos migrate` 独立 `legacy-evo-parser.ts` + `migrate-route.ts` 递归验鲜分流；`pcos curate` 对齐 `reflect_brief` 与 `decay_audit` 治理参数（`--decay-mode`、`--grace-days`、`--target-mount`）。
