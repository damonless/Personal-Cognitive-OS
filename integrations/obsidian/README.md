# Obsidian Workbench Integration (`integrations/obsidian/`)

> **状态**：`Active — Implemented in Phase 1 (Card E1-B)`
> **上游依据**：[`../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) §3 · [`../../docs/plans/0001-ecosystem-workbench-master-plan.md`](../../docs/plans/0001-ecosystem-workbench-master-plan.md#E1-B)

## 1. 工作台锁定边界（Obsidian `v1.15.1`）

1. **4 款核心社区插件最小集合**：`dataview`、`obsidian-git`、`omnisearch`、`templater-obsidian`。
2. **原生能力最大化**：开箱启用 `Bases`（`palace-dashboard.base`）、`Canvas`（`palace-overview.canvas`）、`Properties`、`Bookmarks` 与轻量 CSS Snippet（`pcos-palace-workbench.css`）。
3. **显式关闭冲突核心插件**：`templates: false`、`sync: false`、`daily-notes: false`。
4. **零同步噪音与图谱预设分离**：预设 `presets/graph-preset.json` 覆盖 13 宫区 9 组配色，首次部署至目标宫殿 `.obsidian/graph.json` 后即由目标宫殿 `.gitignore` 忽略；二次运行默认保留用户缩放，加 `--force-graph` 可重置。

## 2. 幂等应用预设至记忆宫殿

```powershell
# 预览将写入/更新的文件（不落盘）
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace "${PALACE_ROOT}" --dry-run

# 应用预设、CSS Snippet、Bases/Canvas 与 .gitignore 保护规则
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace "${PALACE_ROOT}"

# 需要重置图谱配色与力导向参数时附加 --force-graph
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace "${PALACE_ROOT}" --force-graph
```

## 3. 外部 Obsidian Skills 声明式安装配方

清单位于 [`skills-manifest.json`](skills-manifest.json)，所有仓库均锁定 40 位 Commit SHA 并在临时目录浅克隆验签后物理拷贝（零 symlink）：

| Pack ID | 仓库与定位 | 锁定技能 | 锁定 Ref（SHA-1） |
| :--- | :--- | :--- | :--- |
| `obsidian-official` | `obsidianmd/obsidian-skills`（官方规范） | `obsidian-markdown`, `obsidian-bases`, `json-canvas`, `obsidian-cli`, `obsidian-headless`, `defuddle`, `knap` | `9c9560a8` |
| `axton-obsidian-visual` | `axtonliu/axton-obsidian-visual-skills`（视觉图表） | `obsidian-canvas-creator`, `mermaid-visualizer`, `excalidraw-diagram` | `1265976d` |
| `obsidian-plugin-skills` | `sunnyhasija/obsidian-plugin-skills`（插件工作流） | `dataview`, `templater` | `c328886b` |

```powershell
# 离线预览（不克隆、不落盘）
node integrations/obsidian/scripts/install-obsidian-skills.mjs --dry-run --json

# 安装至默认目录（${PCOS_SKILLS_DIR} 或 ~/.gemini/config/skills）
node integrations/obsidian/scripts/install-obsidian-skills.mjs

# 离线镜像或指定单包安装
node integrations/obsidian/scripts/install-obsidian-skills.mjs --pack obsidian-official --mirror-prefix "https://mirror.example/"
```

## 4. 目录结构

```text
integrations/obsidian/
├── README.md
├── skills-manifest.json
├── presets/
│   ├── app.json
│   ├── community-plugins.json
│   ├── core-plugins.json
│   ├── graph-preset.json
│   └── templater-data.json
├── css-snippets/
│   └── pcos-palace-workbench.css
├── bases/
│   ├── palace-dashboard.base
│   └── palace-overview.canvas
└── scripts/
    ├── apply-obsidian-preset.mjs
    └── install-obsidian-skills.mjs
```
