# Obsidian Workbench Integration (`integrations/obsidian/`)

> **状态**：`Reserved — Scheduled for Phase 1 (Card E1-B)`
> **上游依据**：[`../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) §3 · [`../../docs/plans/0001-ecosystem-workbench-master-plan.md`](../../docs/plans/0001-ecosystem-workbench-master-plan.md#E1-B)

## 1. 设计目标与工作台锁定边界

本目录在 Phase 1 (`E1-B`) 落地面向任意 PCOS 记忆宫殿（`${PALACE_ROOT}`）的可复用 Obsidian 初始化预设与外部技能安装配方，确保开源用户在全新设备 5 分钟内复现同等阅读与编目体验：

1. **4 款核心社区插件最小集合**：
   - `dataview` — 首页四宫格、跨项目 MOC 与健康度看板；
   - `obsidian-git` — 记忆宫殿 Git 自动/手动同步；
   - `omnisearch` — 人类端实时全文模糊检索；
   - `templater-obsidian` — Core 6 笔记模板动态渲染与安全 ID 生成。
2. **原生能力最大化（Obsidian `v1.15.1`）**：
   - 优先提供开箱即用的原生 `Bases`（`.base` 视图）、`Canvas`（`.canvas` 总览画布）、`Properties`、`Bookmarks` 与轻量 `CSS Snippets`，避免为边缘样式引入脆弱插件。
3. **显式关闭冲突核心插件**：
   - 禁用 `templates`（防与 `templater-obsidian` 冲突）、`sync`（防与 `obsidian-git` 冲突）与 `daily-notes`（防在宫殿根目录产生游离日记破坏 13 宫区结构）。
4. **零同步噪音与图谱预设分离**：
   - 宫殿 `.gitignore` 必须忽略运行态 `.obsidian/graph.json`（以及 `workspace.json` / `workspace-mobile.json`），消除缩放/拖拽图谱引发的 `obsidian-git` 噪音提交；
   - 图谱按宫区配色与分组规则由本目录预设文件通过初始化脚本写入目标宫殿，而非提交运行态图谱状态。

## 2. 外部 Obsidian Skills 声明式安装配方（Phase 1 落地）

本目录将提供跨平台（PowerShell / POSIX Shell / Node）安装脚本与版本锁清单，按需拉取以下公开 Obsidian 技能包至 AI 宿主技能目录（支持 `--dry-run` 与离线镜像参数）：

| 技能包 | 定位 | 引入方式 |
| :--- | :--- | :--- |
| `obsidianmd/obsidian-skills` | Obsidian 官方规范、Markdown/Properties/Bases/Canvas 标准操作技能 | 声明式配方 + 版本锁定 |
| `axton-obsidian-visual-skills` | Obsidian 视觉布局、Canvas 图示与结构化排版增强技能 | 声明式配方 + 版本锁定 |
| `obsidian-plugin-skills` | 围绕 Dataview / Templater 等核心插件的自动化工作流技能 | 声明式配方 + 版本锁定 |

## 3. 预留子目录结构（Phase 1 `E1-B` 填充）

```text
integrations/obsidian/
├── README.md                  # 本说明文档
├── presets/                   # [Phase 1] app.json / core-plugins.json / graph-preset.json / hotkeys 预设
├── css-snippets/              # [Phase 1] 轻量阅读排版与看板状态徽章 CSS Snippets
├── bases/                     # [Phase 1] 原生 Obsidian Bases (.base) 与总览 Canvas 模板
├── skills-manifest.json       # [Phase 1] 外部 Obsidian Skills 声明式清单（仓库 / Ref / 目标路径）
└── scripts/                   # [Phase 1] 幂等初始化脚本（应用预设、下发图谱配色、安装 Skills，<=600L）
```
