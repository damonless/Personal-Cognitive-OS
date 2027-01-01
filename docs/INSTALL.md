---
id: pcos-install
type: reference
title: Installation & Four-Layer Ecosystem Setup
status: active
updated: 2027-01-01
summary: Extended installation guide covering offline tarball bundling, from-source build, direct MCP JSON configuration, Obsidian Workbench presets, Python Cataloging Workbench, and Layer A/B/C dependency boundaries.
tags:
  - install
  - setup
  - mcp
  - obsidian
  - cataloging-workbench
visibility: public
---

# Installation & Four-Layer Ecosystem Setup

> Extended setup guide offloaded from [`README.md`](../README.md). For the 60-second zero-clone `npx -y palacekernel` quickstart, see [`../README.md`](../README.md#quickstart).

## Prerequisites

| Layer | Requirement | Purpose |
| :--- | :--- | :--- |
| **Core (`Layer A`)** | Node.js `>= 22.5` | Built-in `node:sqlite` & `node:test`; zero native C++ build or Python needed |
| **GUI (`Layer B`, optional)** | Obsidian `v1.15.1` | Human visual workbench (Bases, Canvas, Properties, CSS snippets) |
| **Intake (`Layer C`, optional)** | Python `>=3.11,<3.14` + `uv` | Heterogeneous PDF, spreadsheet, and CAD cataloging pipeline |

---

## Option A (Offline / Local Tarball Bundle)

If installing offline or before public registry sync, build the self-contained zero-dependency tarball from a cloned checkout:

```bash
npm run build && npm run pack:bundle
npm install -g ./.pcos/dist-npm/palacekernel-1.6.0.tgz
```

This produces `.pcos/dist-npm/palacekernel-1.6.0.tgz` with zero third-party runtime dependencies.

---

## Option B: From-Source Build & Full Four-Layer Ecosystem

Keep your personal memory palace (`../my-palace`) and immutable cold assets vault (`../my-assets`) as **sibling directories outside** this OS engine repository:

```bash
# 1. Clone, build, and verify the 11-package zero-dependency microkernel
git clone https://github.com/damonless/palacekernel.git
cd palacekernel
npm ci
npm run build
npm test

# 2. Initialize sibling Memory Palace & Cold Assets Vault
node packages/cli/dist/bin.js init --dir ../my-palace --assets-root ../my-assets
node scripts/init-assets-vault.mjs --target ../my-assets --verify
node packages/cli/dist/bin.js doctor --palace ../my-palace

# 3. (Optional) Apply Obsidian Workbench presets, Bases, Canvas & CSS snippets
# Preview first with --dry-run, then omit --dry-run to apply
node integrations/obsidian/scripts/apply-obsidian-preset.mjs --palace ../my-palace --dry-run
node integrations/obsidian/scripts/install-obsidian-skills.mjs --dry-run

# 4. (Optional) Set up Python L1/L2/L3 Cataloging Workbench for PDFs / Sheets / CAD
cd integrations/cataloging-workbench
uv sync
uv run pcos-catalog scan --assets ../../../my-assets
uv run pcos-catalog catalog <file> --assets ../../../my-assets --palace ../../../my-palace --dry-run
```

> **Windows PowerShell Note**: Invoke `node ...` or `npm.cmd ...` directly to avoid `ExecutionPolicy` blocks on `npm.ps1`.

---

## One-Click Multi-Host MCP Setup & Issue Diagnostics

Use the interactive [Showcase Portal](https://damonless.github.io/palacekernel/) or run `mcp-config` locally to generate OS-safe JSON / Codex TOML snippets, single-line CLI commands, and native IDE deeplinks without hand-editing backslash escapes:

```bash
# 1. Generate OS-safe MCP config (handles spaces & Windows cmd /c npx)
npx -y palacekernel mcp-config --host <cursor|vscode|claude-code|claude-desktop|codex|windsurf|antigravity|generic> --palace ./my-palace

# 2. Emit native 1-click IDE deeplink (Cursor Base64 or VS Code URL-encoded schema)
npx -y palacekernel mcp-config --host cursor --palace ./my-palace --deeplink
npx -y palacekernel mcp-config --host vscode --palace ./my-palace --deeplink

# 3. From-source mode (points directly to packages/mcp-server/dist/cli-entry.js)
node packages/cli/dist/bin.js mcp-config --host cursor --mode source --palace ../my-palace

# 4. Persist machine-local ecosystem profile in .pcos/local.yaml (core | obsidian | full)
npx -y palacekernel init --dir ./my-palace --profile core

# 5. Redacted zero-leak diagnostics ready to paste into a GitHub Issue
npx -y palacekernel doctor --palace ./my-palace --issue-report
```

- `install_profile` is stored strictly in git-ignored `.pcos/local.yaml` (`core` by default) so `palace.yaml` stays portable across machines and `doctor --issue-report` suppresses warnings for uninstalled optional Layer B/C toolchains.
- `doctor --issue-report` reuses `@pcos/gatekeeper` secret/PII scrubbing rules and strips machine-local paths, homedir, username, hostname, and `local.yaml` bindings before printing.

---

## Direct From-Source MCP Registration

Register the 5-tool stdio Meta-MCP server directly in **Claude Code**, **Claude Desktop**, **Cursor**, **Windsurf**, **Antigravity**, **Codex**, or **VS Code** without `npx`.

**Claude Code, Claude Desktop, Cursor, Windsurf, or Antigravity (`mcpServers` JSON):**

```json
{
  "mcpServers": {
    "palacekernel": {
      "command": "node",
      "args": [
        "/absolute/path/to/palacekernel/packages/mcp-server/dist/cli-entry.js",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

**VS Code (`.vscode/mcp.json` — uses `"servers"` and `"type": "stdio"`, not `"mcpServers"`):**

```json
{
  "servers": {
    "palacekernel": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/absolute/path/to/palacekernel/packages/mcp-server/dist/cli-entry.js",
        "--palace",
        "/absolute/path/to/my-palace"
      ]
    }
  }
}
```

Replace both placeholder paths with your local absolute paths. Never commit machine-local paths to this repository. For **Codex**, which uses `~/.codex/config.toml` (TOML), generate the config with `npx -y palacekernel mcp-config --host codex --mode source --palace ../my-palace`.

---

## External Dependencies by Layer

| Layer | Component | Runtime & Packaging | Policy |
| :--- | :--- | :--- | :--- |
| **Layer A** | Core Microkernel (`packages/*` / `palacekernel`) | Node `>= 22.5` ESM (`node:sqlite`, `node:test`) | **0 third-party runtime npm dependencies** (`typescript` & `@types/node` are dev-only). |
| **Layer B** | Obsidian Workbench (`integrations/obsidian/`) | Obsidian `v1.15.1` + 4 locked community plugins | Optional human GUI surface (`Bases`, `Canvas`, `Properties`, `CSS Snippets`, `dataview`, `obsidian-git`, `omnisearch`, `templater-obsidian`). |
| **Layer C** | Cataloging Workbench (`integrations/cataloging-workbench/`) | Python `>=3.11,<3.14`, `uv` + `uv.lock` | Optional heterogeneous intake: L1 pure-CPU (`markitdown`, `pymupdf`, `pdfplumber`, `openpyxl`, `xlrd`, CAD parser); L2 host multimodal `read_file`; L3 optional `heavy-ocr` (`docling`, `mineru`). |

---

## Next Steps & Verification

1. Run `node packages/cli/dist/bin.js search --palace ../my-palace --level L0` to verify `L0 Atlas` retrieval.
2. Run `npm run bench` (or `npm.cmd run bench` on Windows) to reproduce the 10,000-doc SLA suite in `os.tmpdir()`.
3. Review component guides:
   - [`../integrations/README.md`](../integrations/README.md) — Optional integrations overview
   - [`../integrations/obsidian/README.md`](../integrations/obsidian/README.md) — Obsidian Workbench presets & skills
   - [`../integrations/cataloging-workbench/README.md`](../integrations/cataloging-workbench/README.md) — L1/L2/L3 cataloging pipeline
   - [`10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) — Four-layer ecosystem blueprint
   - [`../benchmarks/README.md`](../benchmarks/README.md) — Verified `v1.6.0` SLA & `EXT-003` recall benchmarks
