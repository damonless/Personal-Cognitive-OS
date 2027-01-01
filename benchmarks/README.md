# PalaceKernel Benchmarks（万级文档性能与 Token 预算基准）

- **Canonical Scope**: `tooling`
- **产品与前缀说明**: 对外产品名为 **PalaceKernel**；`pcos_*`、`.pcos/` 与 `@pcos/*` 保留为零破坏协议前缀。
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

`benchmarks/lib/recall-accuracy.mjs` 与 `benchmarks/lib/recall-accuracy-corpus.mjs` 构建 `99` 篇多环脱敏合成宫殿（`ring-0` / `ring-2` / `ring-3`、难负例与 2,000-token 预算压力簇），在每次基准运行时强制执行 `assertZeroLexiconOverlap` 反作弊门禁。快速复现（`< 2.5 s`）：`node benchmarks/run-sla-benchmarks.mjs --accuracy-only`。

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

## Verified `v1.6.0` Results (10,000 Docs / 44,950 Edges)

数据来源：[`benchmarks/claims-ssot.json`](claims-ssot.json)（单一事实源）、[`docs/releases/RELEASE-v1.6.0.md`](../docs/releases/RELEASE-v1.6.0.md)（Linux CI Run `52764158213` `ubuntu-latest`）与 [`docs/releases/RELEASE-v1.5.0.md`](../docs/releases/RELEASE-v1.5.0.md)（Windows Local `v1.5.0 baseline`）。严格区分双平台与版本口径，不混用数据：

| SLA Metric | Target Threshold | Linux CI `v1.6.0` (`ubuntu-latest`) | Windows Local (`v1.5.0 baseline`) | Status |
| :--- | :--- | :---: | :---: | :---: |
| **`SLA-1`** Cold full rebuild of 10,000 docs (`.pcos/palace.db`) | `< 15,000 ms` | `4,164.75 ms` | `11,837.50 ms` | **PASS** |
| **`SLA-2`** Zero-daemon lazy change & incoming probe (P95) | `< 5.00 ms` | **`0.20 ms`** (`0.204 ms`) | **`3.82 ms`** (`3.822 ms`) | **PASS** |
| **`SLA-3`** Single-file incremental upsert + edge resolution (P95) | `<= 50.00 ms` | **`1.91 ms`** (P50 `1.55 ms`) | **`12.35 ms`** (`12.353 ms`, P50 `5.251 ms`, Max `22.001 ms`) | **PASS** |
| **`SLA-4`** Dual-FTS5 + CJK + bilingual L1 search at 10k docs (P95) | `<= 100.00 ms` | **`1.61 ms`** (`1.613 ms`, P50 `0.825 ms`) | **`6.41 ms`** (`6.405 ms`, P50 `4.269 ms`, Max `7.994 ms`) | **PASS** |
| **`SLA-5`** Cold-start `L0 Atlas + first L1 search` context budget | `<= 2,500 tokens` | **`648 tokens`** | **`647 tokens`** | **PASS** |
| **`SLA-6`** `git-context.mjs --brief` on 305-commit history (P95) | `<= 1,000 ms` & `<= 8,000 chars` | `49.58 ms` (`49.575 ms`, `7,960c`) | `325.85 ms` (`7,960c`) | **PASS** |
| **`SLA-7`** `pcos undo-pref` preference rollback + host sync (P95) | `<= 1,000 ms` | **`10.38 ms`** (`10.379 ms`, CLI `25.392 ms`) | **`47.77 ms`** (`47.765 ms`, CLI `583.924 ms`) | **PASS** |

- **`AC-27` Proactive Recall (`v1.6.0`, 10,000 docs, `<= 50 ms` ceiling)**: Windows CI `P95 = 12.44 ms` · Windows local `P95 = 11.95 ms` (**PASS**).

### Verified `EXT-003` Recall Accuracy Results (`99` Synthetic Docs · `< 2.5 s` Repro)

复现命令：`node benchmarks/run-sla-benchmarks.mjs --accuracy-only`。Linux CI (`ubuntu-latest`, Run `52764158213`) 与 Windows Local（`v1.5.0 baseline`）均为 **`4/4 PASS`**：

| Evaluation Bucket | Sample Size | Verified Metrics (`v1.6.0`) | Status |
| :--- | :---: | :--- | :---: |
| **`oov_holdout`** (zero-overlap queries) | `n=12` | `Hit@1 = 1.00` · `Hit@5 = 1.00` · `MRR@5 = 1.00` · `NDCG@5 = 1.00` · `Hit@Budget = 1.00` | **PASS** |
| **`in_lexicon`** | `n=10` | `Hit@1 = 0.90` · `Hit@5 = 1.00` · `MRR@5 = 0.95` · `NDCG@5 = 0.97` (`0.9659`) · `Hit@Budget = 1.00` | **PASS** |
| **`unanswerable`** | `n=8` | `FPR = 0.00` | **PASS** |
| **`dual_path_superseded`** | `n=5` | **`5/5 PASS`** | **PASS** |

> Historical `v1.4.1` baseline `SLA-4 P95` (raw reference, no speedup multipliers): Linux CI `39.275 ms` (Run `51540000563`), Windows Local `53.75 ms`. See [`docs/releases/RELEASE-v1.4.1.md`](../docs/releases/RELEASE-v1.4.1.md), [`docs/releases/RELEASE-v1.5.0.md`](../docs/releases/RELEASE-v1.5.0.md), and [`docs/releases/RELEASE-v1.6.0.md`](../docs/releases/RELEASE-v1.6.0.md).
