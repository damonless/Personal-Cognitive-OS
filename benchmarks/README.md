# Benchmarks（万级文档性能与 Token 预算基准）

- **Canonical Scope**: `tooling`
- **测试分层定位**: **Test Layer 4**（与 `docs/01-PRD.md` 第 8.2 节 North Star SLA 100% 同口径）。
- **定位**: 用可复现的量化基准防止系统在 10,000+ 篇知识规模下重演 EvoKernel `syncFromDisk()` 全量卡顿或上下文膨胀。

## 运行方式

```powershell
npm.cmd run build
npm.cmd run bench                                   # 10,000 篇全量压测（seed=20261202，每项热身 3 轮 + 50 次采样）
node benchmarks/run-sla-benchmarks.mjs --self-test      # 300 篇快速自检（含召回准确度）
node benchmarks/run-sla-benchmarks.mjs --accuracy-only  # 仅运行零 LLM 双语召回准确度基准（< 2.5 s）
node benchmarks/run-sla-benchmarks.mjs --json           # 输出 JSON 报告
```

- 全部合成宫殿与 305-commit 测试 Git 仓均在 `os.tmpdir()` 动态生成并在 `finally` 清理，零污染引擎仓。

## 双语召回准确度基线（`EXT-003`，零 LLM Judge）

`benchmarks/lib/recall-accuracy.mjs` 与 `benchmarks/lib/recall-accuracy-corpus.mjs` 构建多环脱敏合成宫殿（`ring-0` / `ring-2` / `ring-3`、难负例与 2,000-token 预算压力簇），在每次基准运行时强制执行 `assertZeroLexiconOverlap` 反作弊门禁：

| 评估桶 | 最小样本量 | 核心指标与回归阈值 |
| :--- | :---: | :--- |
| `in_lexicon` | 10（含预算压力） | `Hit@1 >= 0.85`、`Hit@5 = 1.0`、`MRR@5 >= 0.90`、`NDCG@5 >= 0.90`、`Hit@Budget = 1.0` |
| `oov_holdout` | 12（含短 CJK/标识符/错误码/预算压力） | 零词典重叠门禁通过 + `Hit@1 >= 0.85`、`Hit@5 = 1.0`、`MRR@5 >= 0.90`、`NDCG@5 >= 0.90`、`Hit@Budget = 1.0` |
| `unanswerable` | 8（全缺 + 部分噪声） | `false_positive_rate = 0` |
| `dual_path_superseded` | 5（含 `ring-3` 折叠至 `peers.cases`） | `pass_rate = 1.0`（Path A 默认屏蔽 `superseded`；Path B `active > superseded` 且显式可查 `superseded`） |

## 目标性能基线（已对齐 PRD 第 8.2 节，锁定为 CI 回归阈值）

| 基准项 | 规模假设 | 目标 SLA（硬指标） |
| :--- | :--- | :--- |
| 单文件增量更新索引延迟（`mtime/size` + SHA-256 + UPSERT，P95） | 10,000 篇 Markdown 宫殿 | **≤ 50 ms** |
| 零守护惰性变更与投递箱检测（MCP 启动/查询 & `PreInvocation` Hook，H11-A） | 10,000 篇宫殿无变更检查 | **< 5 ms** |
| 双 FTS5（`unicode61` + `trigram`）+ `<3` 字 CJK + 双语同义词检索（P95） | 10,000 篇中英混排文档 | **≤ 100 ms** |
| 冷启动全量重建 `.pcos/palace.db`（含 Auto-Hydration） | 10,000 篇文档 | **< 15 s** |
| AI 冷启动零上下文税（`L0 Atlas` + 首轮 `L1` 召回总消耗） | 10,000 篇文档（O(1)） | **≤ 2,500 tokens** |
| `scripts/git-context.mjs --brief` 执行耗时与体积 | 300+ 提交 / 10+ Milestone Tags | **≤ 1,000 ms** 且 **≤ 8,000 字符** |
| 偏好撤销响应延迟（`pcos undo-pref`） | 单次偏好回滚 + 宿主同步 | **≤ 1 s** |
