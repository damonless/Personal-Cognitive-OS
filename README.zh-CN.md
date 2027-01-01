<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.svg" />
    <img src="docs/assets/wordmark-light.svg" alt="PalaceKernel" height="44" />
  </picture>
</p>

<p align="center">
  <strong>跨 7 款 AI 工具的纯 Markdown 防腐烂记忆层——终结 <code>CLAUDE.md</code> 膨胀，代码一改就标红过期。</strong><br />
  0 运行时依赖 · 0 API Key · AST 锚点验鲜 · 5 工具 Meta-MCP
</p>

<p align="center">
  <a href="https://github.com/damonless/palacekernel/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/damonless/palacekernel/ci.yml?style=flat-square&label=CI&color=6a997c&labelColor=1c1b18" alt="CI" /></a>
  <img src="https://img.shields.io/badge/release-v1.6.0-2b2925?style=flat-square&labelColor=1c1b18" alt="v1.6.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-2b2925?style=flat-square&labelColor=1c1b18" alt="Node >=22.5" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b2925?style=flat-square&labelColor=1c1b18" alt="MIT" /></a>
</p>

<p align="center">
  <a href="#快速上手">快速上手</a> · <a href="https://damonless.github.io/palacekernel/">在线门户</a> ·
  <a href="#性能与召回实测">性能基准</a> ·
  <a href="#四层生态架构">架构总览</a> ·
  <a href="docs/COMPARISONS.md">竞品对比</a> ·
  <a href="ROADMAP.md">演进路线</a> ·
  <a href="docs/README.md">文档索引</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/palacekernel-demo-25s.gif" alt="PalaceKernel 25 秒跨宿主检索、AST 漂移拦截、报错召回与密钥门禁演示" width="760" />
  <br />
  <sub><em>由 <a href="https://github.com/damonless">@damonless</a> 在生产研发中自举：10 个代码仓 · 536 张卡片 · 352 份冷原件 · 1,078+ 次真实 MCP 检索。</em></sub>
</p>

---

## 为什么选择 PalaceKernel？

`CLAUDE.md`/`.cursorrules` 跨工具膨胀漂移，向量库重构后仍返回过期结论。PalaceKernel 以纯 Markdown 为唯一事实源，配 `node:sqlite`、AST 验鲜与门禁。

| 核心能力 | 跨 7 款 AI 工具的确定性收益 |
| :--- | :--- |
| **万级双 FTS5 + CJK** | `unicode61` + `trigram` + 二元组（`1.61 ms` Linux CI / `6.41 ms` Win），零向量库。 |
| **AST 语法树验鲜** | `@pcos/anchor-ast` 实时核验，重构后自动标 `stale`。 |
| **`PostToolUseFailure` 12 ms 召回** | 零守护 SQLite 查避坑卡（10k 篇 `12.44 ms` Win CI / `11.95 ms` 本地 P95，`<= 50 ms`，`ring-3` 隔离）；Hook 随 Antigravity 选配，MCP 通 7 宿主。 |
| **Ring 0–3 隔离与 7 步净空** | 隔离个人与雇主记忆，18+4 密钥/PII 拦截与 7 步零残留 `unmount --purge`。 |
| **8 级门禁与 5 工具 MCP** | `L0 → L1 → L2`（冷启动 `648t`，`<= 2,500t`）、零 Key `reflect_brief`、Gate 1.5 与 `<1s` 回滚。 |

---

## 快速上手

需 **Node.js `>= 22.5`** 与一次性 CLI 配置（零原生编译，零运行时 npm 依赖）：

```bash
npx -y palacekernel demo
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets --starter
npx -y palacekernel doctor --palace ./my-palace
npx -y palacekernel search --palace ./my-palace --level L0
```

接入 **Cursor**、**VS Code**、**Claude Code**、**Claude Desktop**、**Codex**、**Windsurf** 或 **Antigravity**：

```bash
npx -y palacekernel mcp-config --host cursor --palace ./my-palace
npx -y palacekernel doctor --palace ./my-palace --issue-report
```

> 浏览样例宫殿 → [`examples/sample-palace/`](examples/sample-palace/README.md) · 源码构建、离线 `.tgz`、可选 Obsidian/编目 → [`docs/INSTALL.md`](docs/INSTALL.md)。

---

## 5 个正交 Meta-MCP 工具

`pcos_search`（`L0`/`L1` 检索）· `pcos_inspect`（`L2` 切片 + AST 验鲜）· `pcos_run`（`--self-test` 沙盒）· `pcos_propose`（8 级写入 + `<1s` 撤销）· `pcos_curate`（`<1,500t` `reflect_brief`、衰变审计与 `sha256` 治理）。

**为什么只有 5 个工具？** 固定工具面可锁死 MCP Schema Token 税并避免选错工具，所有调用严格走 `L0 → L1 → L2`。

---

## 性能与召回实测

基于 **10,000 篇 / 44,950 条双链** 压测（`npm run build && npm run bench`）：

- **Linux CI（`v1.6.0`，P95）**：L1 检索 **`1.61 ms`** · 惰性探测 **`0.20 ms`** · 增量更新 **`1.91 ms`** · `undo-pref` **`10.38 ms`** · 冷启动 **`648 tokens`**（`<= 2,500t`）
- **Windows P95**：L1 检索 **`6.41 ms`**（`v1.5.0` 基线）· `PostToolUseFailure` 自召回 **`12.44 ms` CI / `11.95 ms` 本地**（`v1.6.0`，`<= 50 ms`）
- **`EXT-003`（`99` 篇合成语料）**：`oov_holdout`（`n=12`）`Hit@1 = 1.00` · `in_lexicon`（`n=10`）`Hit@1 = 0.90` · `unanswerable`（`n=8`）`FPR = 0.00` · `dual_path_superseded`（`n=5`）`5/5 PASS`。`< 2.5 s` 复现：`node benchmarks/run-sla-benchmarks.mjs --accuracy-only`

双平台 SLA 基准 → [`benchmarks/README.md`](benchmarks/README.md) · 竞品对比 → [`docs/COMPARISONS.md`](docs/COMPARISONS.md)

---

## 何时不适合使用 & 与 MemPalace 的区别

- **何时不适合使用**：无向量/模糊语义检索，不对 PDF/脚本做 AST 验鲜，无内置 GUI；需 **Node.js `>= 22.5`** 与一次性 CLI 配置（PDF 编目为可选 Python Layer C）。
- **与 MemPalace 的区别**：Git 纯 Markdown + 内置 `node:sqlite` FTS5 + AST 验鲜 + 8 级门禁——零 ChromaDB/向量库/核心 Python。（`pcos_*`、`.pcos/`、`@pcos/*` 保留为零破坏协议前缀。）

---

## 四层生态架构

<details>
<summary>展开查看四层解耦架构图与依赖边界</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
    <img src="docs/assets/hero-light.svg" alt="PalaceKernel v1.6.0 四层解耦生态架构图" width="100%" />
  </picture>
</p>

- **Layer A（核心微内核）**：11 包 5 层 29 边零依赖 ESM DAG（Node `>= 22.5`），物理分库 `.pcos/palace.db`（可重建）与 `.pcos/telemetry.db`（审计/撤销）。
- **Layer B & C（可选）**：Obsidian 工作台（`integrations/obsidian/`）与 Python 编目加工台（`integrations/cataloging-workbench/`）。

</details>

---

## 文档导航与协议

[文档索引](docs/README.md) · [架构](docs/02-ARCHITECTURE.md) · [蓝图](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [v1.6.0 发布](docs/releases/RELEASE-v1.6.0.md) · [贡献](CONTRIBUTING.md) · [规约](AGENTS.md)

由 [@damonless](https://github.com/damonless) 维护 · [MIT License](LICENSE)。
