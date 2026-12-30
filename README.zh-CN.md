<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.svg" />
    <img src="docs/assets/wordmark-light.svg" alt="PalaceKernel" height="44" />
  </picture>
</p>

<p align="center">
  <strong>本地优先、纯文本可迁移的 AI 编码宿主认知微内核。</strong><br />
  0 运行时依赖 · 0 外部 API Key · AST 代码锚点验鲜 · 5 工具 Meta-MCP
</p>

<p align="center">
  <a href="https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/damonless/Personal-Cognitive-OS/ci.yml?style=flat-square&label=CI&color=6a997c&labelColor=1c1b18" alt="CI" /></a>
  <img src="https://img.shields.io/badge/release-v1.6.0-2b2925?style=flat-square&labelColor=1c1b18" alt="v1.6.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-2b2925?style=flat-square&labelColor=1c1b18" alt="Node >=22.5" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b2925?style=flat-square&labelColor=1c1b18" alt="MIT" /></a>
</p>

<p align="center">
  <a href="#快速上手">快速上手</a> · <a href="https://damonless.github.io/Personal-Cognitive-OS/">在线门户</a> ·
  <a href="#性能与召回实测">性能基准</a> ·
  <a href="#四层生态架构">架构总览</a> ·
  <a href="docs/COMPARISONS.md">竞品对比</a> ·
  <a href="ROADMAP.md">演进路线</a> ·
  <a href="docs/README.md">文档索引</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/palacekernel-hero-10s.gif" alt="PalaceKernel v1.6.0 实时 AST 漂移捕获与亚 3ms 检索演示" width="760" />
  <br />
  <sub><em>由 <a href="https://github.com/damonless">@damonless</a> 在日常生产研发中持续自举：10 个代码仓 · 536 张知识卡片 · 352 份冷原件 · 1,078+ 次真实 MCP 检索。</em></sub>
</p>

---

## 为什么选择 PalaceKernel？

主流 AI 记忆方案常在代码重构后失真或撑爆上下文。PalaceKernel 以纯文本 Markdown 为唯一事实源，基于内置 `node:sqlite` 提供确定性索引、AST 验鲜与写入门禁。

| 核心能力 | 为编码 Agent 带来的确定性收益 |
| :--- | :--- |
| **万级亚 3 ms 双 FTS5 + CJK** | `unicode61` + `trigram` + 二元组混合检索，无需外部向量数据库。 |
| **AST 语法树防腐烂免疫** | 读取卡片时 `@pcos/anchor-ast` 实时验鲜，函数签名变更自动标 `stale`。 |
| **5 工具 Meta-MCP（`≤ 2,500t`）** | `L0 → L1 → L2` 渐进披露（冷启动实测 `649t`）+ `--self-test` 微工具沙盒。 |
| **8 级防毒化门禁与反思飞轮** | 零 API Key `reflect_brief`、Gate 1.5、比较符保真门、18+4 密钥/PII 规则与 `<1s` 撤销。 |
| **正交 Ring 0–3 隔离与净空卸载** | 严格隔离个人与雇主记忆，支持外键有序 7 步零残留 `unmount --purge`。 |

---

## 快速上手

仅需 **Node.js `>= 22.5`**（零原生编译，零运行时 npm 依赖）：

```bash
npx -y palacekernel init --dir ./my-palace --assets-root ./my-assets
npx -y palacekernel doctor --palace ./my-palace
npx -y palacekernel search --palace ./my-palace --level L0
```

接入 **Cursor**、**VS Code**、**Claude Code**、**Claude Desktop**、**Codex**、**Windsurf** 或 **Antigravity**：

```bash
# 生成跨平台安全配置（Cursor / VS Code 可加 --deeplink）与脱敏诊断
npx -y palacekernel mcp-config --host cursor --palace ./my-palace
npx -y palacekernel doctor --palace ./my-palace --issue-report
```

> 源码构建、离线 `.tgz`、可选 Obsidian / 编目加工台 → [`docs/INSTALL.md`](docs/INSTALL.md)。

---

## 5 个正交 Meta-MCP 工具

`pcos_search`（`L0`/`L1` 混合检索）· `pcos_inspect`（`L2` 切片 + 实时 AST 验鲜）· `pcos_run`（`--self-test` 微工具沙盒）· `pcos_propose`（8 级门禁写入 + `<1s` 偏好回滚）· `pcos_curate`（`<1,500t` `reflect_brief`、召回衰变审计与 `sha256` 乐观锁治理）。

---

## 性能与召回实测

在 **10,000 篇文档 / 44,950 条双链** 规模下验证（`npm run build && npm run bench`）：

- **L1 混合检索 P95**：Linux CI **`2.19 ms`**（提速 `18.0×`）· Windows 本地 **`6.41 ms`**（提速 `8.4×`）· 零守护惰性探测 **`0.33 ms`**
- **上下文与写路径**：冷启动 **`649 tokens`**（上限 `≤ 2,500t`）· 单文件增量更新 **`1.40 ms` P95** · `pcos undo-pref` **`7.31 ms` P95**
- **反过拟合召回（`EXT-003`）**：零词典重叠 `oov_holdout` **`Hit@1 = 1.00`** · 不可回答拒识 **`FPR = 0.00`**

完整双平台 SLA 基准与复现命令 → [`benchmarks/README.md`](benchmarks/README.md) · 与 MemPalace / Mem0 / Basic Memory / 向量 RAG 横向对比 → [`docs/COMPARISONS.md`](docs/COMPARISONS.md)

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

- **Layer A（核心微内核）**：11 包 5 层 29 边零依赖 ESM DAG（Node `>= 22.5`），物理分库隔离 `.pcos/palace.db`（随时可重建）与 `.pcos/telemetry.db`（审计与 `<1s` 撤销）。
- **Layer B & C（按需选配）**：人类可视化 Obsidian 工作台（`integrations/obsidian/`）与 Python L1/L2/L3 冷资产编目加工台（`integrations/cataloging-workbench/`）。

</details>

---

## 文档导航与协议

[文档路线图](docs/README.md) · [技术架构](docs/02-ARCHITECTURE.md) · [四层生态蓝图](docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) · [v1.6.0 发布实证](docs/releases/RELEASE-v1.6.0.md) · [贡献指南](CONTRIBUTING.md) · [Agent 规约](AGENTS.md)

由 [@damonless](https://github.com/damonless) 设计与维护 · 基于 [MIT License](LICENSE) 开源。
