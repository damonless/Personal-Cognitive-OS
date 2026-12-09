import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OBSIDIAN_ROOT = path.resolve(SCRIPT_DIR, '..');
const SNIPPET_NAME = 'pcos-palace-workbench';

function toLf(text) {
  return text.replace(/\r\n/g, '\n');
}

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
}

function writeText(absPath, content, dryRun, changes, rootDir) {
  const normalized = toLf(content);
  const exists = fs.existsSync(absPath);
  const prev = exists ? toLf(fs.readFileSync(absPath, 'utf8')) : null;
  const rel = path.relative(rootDir, absPath).replace(/\\/g, '/');
  if (prev === normalized) {
    changes.push({ path: rel, status: 'unchanged' });
    return;
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, normalized, 'utf8');
  }
  changes.push({ path: rel, status: exists ? 'updated' : 'created' });
}

function writeJson(absPath, data, dryRun, changes, rootDir) {
  writeText(absPath, `${JSON.stringify(data, null, 2)}\n`, dryRun, changes, rootDir);
}

function mergeArrayUnique(existing, required) {
  const result = Array.isArray(existing) ? [...existing] : [];
  for (const item of required) {
    if (!result.includes(item)) result.push(item);
  }
  return result;
}

function applyVaultConfigs(palaceDir, dryRun, forceGraph, changes) {
  const presetsDir = path.join(OBSIDIAN_ROOT, 'presets');
  const vaultDir = path.join(palaceDir, '.obsidian');

  const presetApp = readJson(path.join(presetsDir, 'app.json'));
  const curApp = readJson(path.join(vaultDir, 'app.json'), {});
  const nextApp = {
    ...curApp,
    userIgnoreFilters: mergeArrayUnique(curApp.userIgnoreFilters, presetApp.userIgnoreFilters),
    promptDelete: presetApp.promptDelete,
  };
  writeJson(path.join(vaultDir, 'app.json'), nextApp, dryRun, changes, palaceDir);

  const presetCore = readJson(path.join(presetsDir, 'core-plugins.json'));
  const curCore = readJson(path.join(vaultDir, 'core-plugins.json'), {});
  const nextCore = {
    ...curCore,
    ...presetCore,
    templates: false,
    sync: false,
    'daily-notes': false,
    bases: true,
    canvas: true,
    properties: true,
    bookmarks: true,
  };
  writeJson(path.join(vaultDir, 'core-plugins.json'), nextCore, dryRun, changes, palaceDir);

  const presetComm = readJson(path.join(presetsDir, 'community-plugins.json'));
  const curComm = readJson(path.join(vaultDir, 'community-plugins.json'), []);
  writeJson(
    path.join(vaultDir, 'community-plugins.json'),
    mergeArrayUnique(curComm, presetComm),
    dryRun,
    changes,
    palaceDir,
  );

  const curAppear = readJson(path.join(vaultDir, 'appearance.json'), {});
  const nextAppear = {
    ...curAppear,
    enabledCssSnippets: mergeArrayUnique(curAppear.enabledCssSnippets, [SNIPPET_NAME]),
  };
  writeJson(path.join(vaultDir, 'appearance.json'), nextAppear, dryRun, changes, palaceDir);

  const snippetSrc = path.join(OBSIDIAN_ROOT, 'css-snippets', `${SNIPPET_NAME}.css`);
  const snippetDest = path.join(vaultDir, 'snippets', `${SNIPPET_NAME}.css`);
  writeText(snippetDest, fs.readFileSync(snippetSrc, 'utf8'), dryRun, changes, palaceDir);

  const templaterDir = path.join(vaultDir, 'plugins', 'templater-obsidian');
  if (fs.existsSync(templaterDir) && fs.statSync(templaterDir).isDirectory()) {
    const presetTpl = readJson(path.join(presetsDir, 'templater-data.json'));
    const curTpl = readJson(path.join(templaterDir, 'data.json'), {});
    writeJson(path.join(templaterDir, 'data.json'), { ...curTpl, ...presetTpl }, dryRun, changes, palaceDir);
  }

  const graphDest = path.join(vaultDir, 'graph.json');
  const curGraph = readJson(graphDest, null);
  const needsGraph =
    forceGraph || !curGraph || !Array.isArray(curGraph.colorGroups) || curGraph.colorGroups.length === 0;
  if (needsGraph) {
    const presetGraph = fs.readFileSync(path.join(presetsDir, 'graph-preset.json'), 'utf8');
    writeText(graphDest, presetGraph, dryRun, changes, palaceDir);
  } else {
    changes.push({ path: '.obsidian/graph.json', status: 'preserved' });
  }
}

function applyAtlasAndGitignore(palaceDir, dryRun, changes) {
  const basesDir = path.join(OBSIDIAN_ROOT, 'bases');
  for (const name of ['palace-dashboard.base', 'palace-overview.canvas']) {
    const src = fs.readFileSync(path.join(basesDir, name), 'utf8');
    writeText(path.join(palaceDir, '00-Atlas', name), src, dryRun, changes, palaceDir);
  }

  const giPath = path.join(palaceDir, '.gitignore');
  const raw = fs.existsSync(giPath) ? toLf(fs.readFileSync(giPath, 'utf8')) : '';
  const lines = raw.length > 0 ? raw.replace(/\n$/, '').split('\n') : [];
  const lineSet = new Set(lines.map((line) => line.trim()));
  const hasWildcardWs = lineSet.has('.obsidian/workspace*.json');
  const required = ['.obsidian/graph.json'];
  if (!hasWildcardWs) {
    required.push('.obsidian/workspace.json', '.obsidian/workspace-mobile.json');
  }
  const additions = required.filter((entry) => !lineSet.has(entry));
  if (additions.length === 0) {
    changes.push({ path: '.gitignore', status: 'unchanged' });
    return;
  }
  const nextLines = [...lines, ...additions];
  writeText(giPath, `${nextLines.join('\n')}\n`, dryRun, changes, palaceDir);
}

export function applyObsidianPreset(options = {}) {
  const palaceInput = options.palace;
  if (!palaceInput || typeof palaceInput !== 'string') {
    throw new Error('Missing required option: --palace <dir>');
  }
  const palaceDir = path.resolve(palaceInput);
  if (!fs.existsSync(palaceDir) || !fs.statSync(palaceDir).isDirectory()) {
    throw new Error(`Target palace directory does not exist: ${palaceDir}`);
  }
  const dryRun = Boolean(options.dryRun);
  const forceGraph = Boolean(options.forceGraph);
  const changes = [];

  applyVaultConfigs(palaceDir, dryRun, forceGraph, changes);
  applyAtlasAndGitignore(palaceDir, dryRun, changes);

  return { palaceDir, dryRun, forceGraph, changes };
}

function parseCliArgs(argv) {
  const opts = { palace: '', dryRun: false, forceGraph: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--palace') opts.palace = argv[++i] ?? '';
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--force-graph') opts.forceGraph = true;
    else if (arg === '--json') opts.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = applyObsidianPreset(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      for (const item of result.changes) {
        process.stdout.write(`[${item.status}] ${item.path}\n`);
      }
    }
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
