---
id: pcos-doc-06-test-acceptance
type: test-plan
title: Personal Cognitive OS（PCOS）量化验收标准与跨平台测试矩阵
status: active
updated: 2026-12-30
summary: 冻结 AC-01~AC-24 量化验收矩阵、EXT-003 防过拟合双语召回基准、双端密钥/PII 1:1 等价测试、万级 SLA 压测规程与 Windows/POSIX 测试矩阵。
tags:
  - testing
  - acceptance-criteria
  - sla
  - benchmark
  - windows
  - posix
  - legacy-kb
  - s3-frozen
visibility: personal
editable: human-owned
---

# 06 — 量化验收标准与跨平台测试矩阵

> **文档状态**：`Phase 1 已冻结（v1.0 · Frozen · 对齐 PRD v1.4 §8.2 & benchmarks/README.md）`
> **上游基线**：[`01-PRD.md`](01-PRD.md)（v1.4 §8.2）、[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)、[`04-ENGINEERING-STANDARDS.md`](04-ENGINEERING-STANDARDS.md)、[`../benchmarks/README.md`](../benchmarks/README.md)

---

## 1. 验收总纲与三道里程碑门禁

| 里程碑门禁 | 触发阶段 | 放行硬条件 | 签字责任方 |
| :--- | :---: | :--- | :--- |
| **Gate 1：蓝图冻结门禁** | `S3` | `01`–`07` 文档 + 6 份 JSON Schema 全部冻结，0 `[待展开]`，全仓相对链接 0 断链 | 用户签字 |
| **Gate 2：MVP 与切换门禁** | `S14` | `AC-01` ~ `AC-22` 全绿、`legacy-kb` 6 组回归重合率 ≥95%（0 源文件改写）、5 项切换核查全绿 | 自动化测试 + 用户确认 |
| **Gate 3：`v1.0.0` 发布门禁** | `S18` | `AC-01` ~ `AC-24` 全绿、10,000 篇性能 SLA 全线达标、Windows/POSIX 双平台 CI 连续通过 | CI + 用户签字 |

---

## 2. 全量可量化验收标准矩阵（AC-01 ~ AC-24）

### 2.1 工程治理与架构门禁（AC-01 ~ AC-04）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-01** | 600 物理行反巨石门禁 | `packages/*/src/**`、`scripts/**`、`kits/**`、`integrations/**`、`assets-template/**` 中超过 600 物理行的非豁免文件数 **= 0** | `S4` ~ `v1.5.0` | CI / Layer 1 |
| **AC-02** | 11 包严格 DAG 拓扑 | 0 循环依赖、0 越层引用、0 深层 `/src/` 导入、`packages/*` 三方运行时依赖 **= 0** | `S4` ~ `S18` | CI / Layer 1 |
| **AC-03** | Agent-Native Commit 门禁 | 违规 Header/Scope/`Why:`/`Verify:` 或 Tier 2 缺 `[kebab-key]` 提交拦截率 **= 100%** | `S4` | Layer 3 |
| **AC-04** | 冷启动 Git 上下文性能 | 300+ 提交 / 10+ Tag 下 `git-context.mjs --brief` 耗时 **≤ 1,000 ms** 且输出 **≤ 8,000 字符** | `S4` / `S18` | Layer 4 |

### 2.2 存储平面与 `legacy-kb` 零改写兼容（AC-05 ~ AC-09）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-05** | `PCOS-YAML-1.0` 确定性 | 标量、数组、2 层 Map、`|`/`>` 块 100% 解析；锚点 `&`/`*`、流式 `{}`、`>2` 层 Map 抛 `PCOS_ERR_YAML_UNSUPPORTED` | `S5` | Layer 1 |
| **AC-06** | 人类零摩擦 Auto-Hydration | 无 Frontmatter 笔记 100% 入索，默认 `status: inbox`、`editable: human-owned`；Agent 写入仍强制严检 | `S5` | Layer 1 |
| **AC-07** | `employer-kb` 267 篇零改写兼容 | 挂载 `${EMPLOYER_KB_ROOT}`（`mode: ro`）并执行全量投影与检索后，`git status` 变更文件数 **= 0** | `S5` / `S6` | Layer 2 |
| **AC-08** | Ring 2 物理卸载与 `gated-rw` | `pcos unmount` 后 Ring 0 与 `palace.db` 残余引用 **= 0**；`gated-rw` 缺白名单或校验器即拒载 | `S5` / `S14` | Layer 2–3 |
| **AC-09** | `AssetProvider` 密级与原子写 | `employer` 关联 `gdrive://` 拦截率 **= 100%**；并发写入无 `expected_sha256` 必抛 `CONFLICT_SHA256`；软删入 `.pcos/trash/` 30 天 | `S5` | Layer 1–2 |

### 2.3 增量索引、物理分库与 Token 预算（AC-10 ~ AC-13）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-10** | 物理分库隔离 | `.pcos/palace.db` 与 `.pcos/telemetry.db` 物理分离；删去 `palace.db` 后可从纯文本 100% 无损重建 | `S6` | Layer 1–2 |
| **AC-11** | 零守护 `<5ms` 惰性检测 | 10,000 篇文档无变更时 MCP 启动/查询及 `PreInvocation` hook 检测耗时 **`< 5 ms`** | `S6` / `S11` | Layer 4 |
| **AC-12** | 增量更新与双 FTS5 延迟 | 10,000 篇规模单文件增量 UPSERT P95 **≤ 50 ms**；双 FTS5 + `<3` CJK 检索 P95 **≤ 100 ms** | `S6` / `S18` | Layer 4 |
| **AC-13** | 零上下文税预算硬上限 | AI 冷启动 `L0`（`≤500t`）+ 首轮 `L1`（`≤2,000t`）总消耗 **≤ 2,500 tokens**（O(1) 无关库大小） | `S6` / `S13` | Layer 2 |

### 2.4 AST 验鲜、Gatekeeper 与受控沙盒（AC-14 ~ AC-17）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-14** | 多语言 AST 精度与零拖累 | C/C++（含 ARM MCU / 16-bit DSP 宏与续行）、TS/JS、Python、Rust 提取 100% 通过；纯文档检索 AST 加载次数 **= 0** | `S7`–`S8` | Layer 1–2 |
| **AC-15** | Gatekeeper 8 段阻断覆盖 | 拦截伪抽象（Gate 1.5）、密钥/高危命令、ReDoS、`human-owned` 覆写与低环篡改 `hard-invariant` 命中率 **= 100%** | `S9` | Layer 1 |
| **AC-16** | `hard-invariant` 防僵化 | Ring 0 所有者通过 `owner_invariant_override` 可显式编辑/降级/退役己方硬不变量并留审计记录 | `S9` / `S12` | Layer 2 |
| **AC-17** | 微工具沙盒隔离与强杀 | 未通过 `--self-test` 拒载；敏感环境变量剥离；5s 超时（Extractor 30s）触发跨平台进程树强杀，无僵尸进程 | `S10` | Layer 1–3 |

### 2.5 双脑 Librarian、5 态演化与偏好撤销（AC-18 ~ AC-21）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-18** | 双脑 Librarian 来源分流 | 人类投喂生成 4 行编目单（或 `--auto`）直达目标宫区；AI 自主提炼 100% 强制落入 `05-Inbox/` | `S12`–`S13` | Layer 2 |
| **AC-19** | 5 态演化事务原子性 | `create`/`update`/`supersede`/`move`/`retire` 全过乐观锁；`supersede` 异常时写前快照 100% 原子回滚 | `S12` | Layer 1–2 |
| **AC-20** | 180 天衰变与冲突三选一 | 准确识别 `>180d` 零召回非核心卡；偏好冲突 100% 弹出三选一提示（覆盖/保持/条件化并存） | `S12` | Layer 1–2 |
| **AC-21** | 偏好 1 秒撤销 | 明确偏好写入 `10-Self/` + `Antigravity` 同步后，执行 `pcos undo-pref` 回滚总耗时 **≤ 1 s** | `S5` / `S11` | Layer 3 |

### 2.6 宿主同步、一次性切换与 Phase 3 扩展（AC-22 ~ AC-24）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-22** | 实体镜像与 S14 5 项切换 | Ring 3 实体镜像 `isSymbolicLink() === false` 且 `--check` 0 漂移；S14 5 项切换全绿且 `legacy-kb` Top-5 重合率 ≥95% | `S11` / `S14` | Layer 3 |
| **AC-23** | Ring 1 套件与客户查询 | `software-engineering`、`research-learning`、`embedded-power-firmware`（含 `kb_lookup_customer`）及 `deliverable-qa` E2E 通过 | `S15`–`S16` | Layer 2–3 |
| **AC-24** | 多宿主与 `gdrive://` 联邦 | Claude/Codex/Cursor/Windsurf（≤6,000 字符）E2E 通过；个人 `gdrive://` 二级联邦只读 L1 返回、零污染 `palace.db` | `S17` | Layer 2–3 |

### 2.7 `v1.6.0` 零摩擦接入、主动召回、文档即测试与静态门户验收矩阵（AC-25 ~ AC-28 · Target `PLAN-0011`，Wave 1–4 已落地验证）

| AC 编号 | 验收项 | 量化断言与硬阈值 | 目标阶段 | 测试层 |
| :--- | :--- | :--- | :---: | :---: |
| **AC-25** | 文档即测试、回流工具与脏树防呆 | `tests/tooling/docs-claims.test.mjs` 断言全仓公开 `.md` 0 死链、根 `AGENTS.md <= 45` 行、CLI/MCP 名称与源码 1:1 对齐、`ROADMAP.md` 活跃项 `<= 14d` 更新戳有效；`adr-backflow-check` 提取标题行首数字章节号后全仓扫描 `ok: true`（`0` 违规）；`pre-push --include-untracked` 100% 阻断未忽略 `scratch/` 脏文件 | `PLAN-0011` Wave 1 | Layer 1 / 3 |
| **AC-26** | 7 宿主一键接入与零泄漏诊断 | `pcos mcp-config` 在 Windows（含空格路径、`cmd /c npx`）与 POSIX 输出的 7 宿主 JSON/CLI/Cursor Base64 与 VS Code URL 深链 100% 可解析；`mount`/`unmount` 保真 `.pcos/local.yaml` `install_profile`；`pcos doctor --issue-report` 复用 `@pcos/gatekeeper` 对本机路径、主机身份及 18+4 密钥/PII 检出泄漏数为 **`0`** | `PLAN-0011` Wave 2 | Layer 1–3 |
| **AC-27** | 零守护报错主动召回与命令防呆 | `@pcos/host-sync` `PostToolUseFailure` 零新增 DAG 边（`node:sqlite` `{ readOnly: true, timeout: 35 }`），在含引号/括号/布尔词的异常栈下 **0 FTS5 语法错误**、`JOIN documents` 读主表元数据 + `\0` 截断 **0 二元组残留**、**0 跨仓 `ring-3` 泄漏**，10,000 篇规模下 P95 **`<= 50 ms`** 且输出 **`<= 600 tokens`** `<untrusted_reference>`；`PreToolUse` 100% 阻断 `--no-verify` 与脏树无范围暂存 | `PLAN-0011` Wave 1 / 3 | Layer 1–4 |
| **AC-28** | 零构建宣传门户隔离与品质 | `docs/site/` `0` npm 构建依赖、`0` `.woff2` 二进制入库、`0` 外部运行时 CDN 请求、单文件 `<= 2 MB`、`docs/site/**/*.js <= 600` 行、`pack-npm-bundle.mjs --smoke-test` 验证 `.tgz` 体积增量为 **`0 bytes`**；`1440×900` 首屏 CTA/KPI 无裁切、`375×812` 零横向溢出、三态主题零闪烁 | `PLAN-0011` Wave 4 | Layer 3 |

---

## 3. `employer-kb` 267 篇实盘黄金回归套件（锚定 `${EMPLOYER_KB_ROOT}` 6 组基准）

以只读方式对接 `${EMPLOYER_KB_ROOT}`（复用原 `test_mcp_regression.py` 6 组实盘回归样本），要求 `pcos_search` / `pcos_inspect` 与未来 `S16` 微工具达到 **Top-5 重合率 ≥ 95%** 且 **源文件改写字节数 = 0**：

| 回归组 | 实盘测试输入 | PCOS 预期行为与通过断言 |
| :--- | :--- | :--- |
| **Group 1（`<3` 字中文短词）** | `"电芯"`、`"风扇"` | 触发 `<3` 字符 CJK `LIKE` 加权回退，对应产品/器件文档稳定进入 **Top-3** |
| **Group 2（中文长子串）** | `"辅源激活"`、`"母线电容"` | 触发 `trigram` FTS5 精确子串匹配，命中文档进入 **Top-3** |
| **Group 3（代码符号/故障码）** | `"busSoftFaultFlag"`、`"ERR-70"` | 驼峰拆分与精确词元命中：`Fault-01-busSoftFaultFlag` 与 `ERR-70-auxRailFail` 稳居 **Top-1** |
| **Group 4（结构化过滤与客户查询）** | `query="默认参数", type="customer-release", customer="星云"`；`S16` `kb_lookup_customer("星云")` | Schema Adapter 映射 `ext.embedded_power.customer="星云"` 命中；`S16` 微工具返回 `branch=Dev_Alpha` 与 `V1001_20260101` |
| **Group 5（`L2` 章节精准切片）** | `pcos_inspect(id="legacy-kb:cust-alpha-dev-alpha", section="软体修改记录")` | 仅返回该章节起止行切片与当前磁盘 `sha256`，不倾倒全文 |
| **Group 6（冷资产定位吸收）** | `pcos_search("MCU-X")`、`pcos_search("Model-Y PCB")` | 核心 `AssetProvider` 返回解析后的本机真实存在路径（`exists === true`），完全承接原 `kb_asset_locate` |

---

## 4. 万级文档（10,000 Docs）性能压测与 SLA 规程（`benchmarks/`）

- **确定性合成语料生成器**：固定随机种子 `seed = 20261202`，生成 **10,000 篇** Markdown 分布于 13 宫区 + 2 个 Ring 2 模拟挂载卷（含 30,000+ `links`/`caused_by` 边、10% 无 Frontmatter 手写笔记触发 Auto-Hydration、中英混排与驼峰标识符混合）。
- **SLA 回归阈值**（与 [`../benchmarks/README.md`](../benchmarks/README.md) 100% 同口径，每项热身 3 轮后取 50 次采样 P95）：
  1. 单文件增量更新索引延迟（P95）：**≤ 50 ms**；
  2. 零守护惰性无变更与投递箱检测：**`< 5 ms`**；
  3. 双 FTS5 + `<3` 字 CJK + 双语同义词检索（P95）：**≤ 100 ms**；
  4. 冷启动全量重建 `.pcos/palace.db`：**`< 15 s`**；
  5. AI 冷启动 `L0` + 首轮 `L1` 总预算：**≤ 2,500 tokens**；
  6. `scripts/git-context.mjs --brief`：**≤ 1,000 ms** 且 **≤ 8,000 字符**；
  7. `pcos undo-pref` 偏好回滚 + 宿主同步：**≤ 1 s**。

---

## 4.1 防过拟合双语召回准确率基准（`EXT-003`）与双端密钥/PII 等价测试

- **命令**：`node benchmarks/run-sla-benchmarks.mjs --accuracy-only`（零 LLM Judge，`< 2.5 s`）。
- **反作弊门禁**：每次运行强制执行 `assertZeroLexiconOverlap`，确认 `oov_holdout` 查询词元与双语词典 **零重合**。

| 评估桶 | 最小样本量 | 核心指标与通过阈值 |
| :--- | :---: | :--- |
| `in_lexicon` | 10（含预算压力） | `Hit@1 >= 0.85`、`Hit@5 = 1.0`、`MRR@5 >= 0.90`、`NDCG@5 >= 0.90`、`Hit@Budget = 1.0` |
| `oov_holdout` | 12（含短 CJK/标识符/错误码/预算压力） | 零词典重合门禁通过 + `Hit@1 >= 0.85`、`Hit@5 = 1.0`、`MRR@5 >= 0.90`、`NDCG@5 >= 0.90`、`Hit@Budget = 1.0` |
| `unanswerable` | 8（全缺 + 部分噪声） | `false_positive_rate = 0` |
| `dual_path_superseded` | 5（含 `ring-3` 折叠至 `peers.cases`） | `pass_rate = 1.0`（Path A 屏蔽 `superseded`；Path B `active > superseded`） |

- **双端密钥/PII 1:1 等价回归（`tests/tooling/governance-scripts.test.mjs`）**：断言 `scripts/guard-patterns.mjs` 与 `@pcos/gatekeeper` `secret-pii-rules.ts` 在 **18 类强前缀密钥**与 **4 类 `public` PII** 上的规则 ID、标签、原因、正则源码/标志位、ReDoS 安全性与正负测试向量 **100% 等价**。

---

## 5. Windows × Linux × macOS 跨平台测试矩阵

> 现役 `.github/workflows/ci.yml` 已在 `ubuntu-latest`、`windows-latest` 与 `macos-latest` 三大平台全量执行 Layer 1–3 自动化测试与 `palacekernel` 单包隔离冒烟验证（含 macOS `FSEvents` 合并窗口脏目录探测）。

| 测试维度 | Windows 必测断言（`windows-latest`） | POSIX 必测断言（`ubuntu-latest`） |
| :--- | :--- | :--- |
| **含空格路径与盘符规范化** | 含空格路径（如 `Personal Cognitive OS`）与 `C:\` / `c:\` 盘符大小写一致解析 | 标准 `/tmp/...` 路径规范化与 `..` 路径逃逸拦截 |
| **零跨根软链（Ring 3）** | 实体镜像后逐文件执行 `lstatSync().isSymbolicLink() === false` | 同左，确保实体镜像一致性 |
| **CRLF / LF 换行边界** | `PCOS-YAML-1.0` 正确解析 CRLF 文档；`.githooks/*` 保持纯 LF（`.gitattributes`） | 纯 LF 解析与 Hook 可执行权限位（`0755`）校验 |
| **瞬时文件锁重试（`EPERM`/`EBUSY`）** | 模拟文件锁验证 5 次指数退避（10–160ms）重试成功或安全返回 `IO_LOCKED` | 验证原子 `temp + fsync + rename` 并发不破损 |
| **进程树强杀清理** | 沙盒超时调用 `taskkill /PID <pid> /T /F` 无残留子进程 | 沙盒超时调用 `process.kill(-pgid, "SIGKILL")` 无残留子进程 |
| **PowerShell `--json` 通道纯净度** | `powershell -Command "pcos stats --json"` 的 `stdout` 可直接 `ConvertFrom-Json` | `sh` 下 `stdout` 可直接 `JSON.parse`，日志仅走 `stderr` |
| **大小写不敏感环境变量净化** | 沙盒启动剥离 `Path`/`PATHEXT` 外敏感变量，确保 `PATH` 大小写兼容 | 剥离敏感变量仅保留最小白名单与 `PATH` |
