import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PcosError, type CodeAnchor } from '@pcos/contracts';
import { CuratorEngine, verifyCodeAnchors } from '@pcos/curator';
import { recallFailurePitfalls } from '@pcos/host-sync';
import { stringifyPcosYaml } from '@pcos/palace-fs';
import type { FlagValue, ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';

const DEMO_REPO_ID = 'aurora-cache';
const DEMO_DOC_KEY = `ring0:eviction-hot-key-starvation`;
const DEMO_EVICTION_REL = 'src/eviction.ts';
const INITIAL_EVICTION_HASH = 'cf3c60bc2662dc74';
const INITIAL_LINE_START = 8;
const INITIAL_LINE_END = 19;
const DEMO_UPDATED = '2026-12-01';

const INITIAL_EVICTION_SOURCE = `export interface CacheEntry {
  key: string;
  expiresAtMs: number;
  lastTouchMs: number;
  priority: number;
}

export function selectEvictionVictim(entries: CacheEntry[], nowMs: number): string | null {
  let oldestKey: string | null = null;
  let oldestTouch = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (entry.expiresAtMs <= nowMs) return entry.key;
    if (entry.lastTouchMs < oldestTouch) {
      oldestTouch = entry.lastTouchMs;
      oldestKey = entry.key;
    }
  }
  return oldestKey;
}
`;

const MUTATED_EVICTION_SOURCE = INITIAL_EVICTION_SOURCE.replace(
  'nowMs: number): string | null {',
  'nowMs: number, priorityFloor: number): string | null {'
).replace(
  '    if (entry.lastTouchMs < oldestTouch) {',
  '    if (entry.priority >= priorityFloor) continue;\n    if (entry.lastTouchMs < oldestTouch) {'
);

const DEMO_MEMORY_MARKDOWN = `---
id: eviction-hot-key-starvation
type: memory
title: Hot-Key Eviction Starvation (ERR_EVICT_STARVE_409)
status: active
updated: ${DEMO_UPDATED}
summary: selectEvictionVictim can starve low-priority keys when hot entries refresh on every tick (ERR_EVICT_STARVE_409).
tags: [aurora-cache, eviction, starvation]
visibility: personal
editable: human-owned
code_anchors:
  - repo_id: ${DEMO_REPO_ID}
    file: ${DEMO_EVICTION_REL}
    symbol: selectEvictionVictim
    signature_hash: ${INITIAL_EVICTION_HASH}
    line_start: ${INITIAL_LINE_START}
    line_end: ${INITIAL_LINE_END}
---

# Hot-Key Eviction Starvation (\`ERR_EVICT_STARVE_409\`)

\`selectEvictionVictim\` picks purely by \`lastTouchMs\`. When hot keys refresh every tick, cold low-priority keys never qualify for eviction and trigger \`ERR_EVICT_STARVE_409\`.

Skip entries above the configured priority floor during victim scans, and re-verify the AST anchor.
`;

const DEMO_HOME_MARKDOWN = `---
id: demo-atlas-home
type: atlas
title: Aurora Cache Demo Palace
status: active
updated: ${DEMO_UPDATED}
summary: Minimal isolated palace used by pcos demo to demonstrate retrieval, drift, recall, and gatekeeping.
visibility: personal
editable: human-owned
---

# Aurora Cache Demo Palace

- [[${DEMO_DOC_KEY}]]
`;

interface DemoWorkspace {
  readonly root: string;
  readonly palaceDir: string;
  readonly repoDir: string;
  readonly assetsDir: string;
  readonly keep: boolean;
}

interface DemoActResults {
  readonly act1_retrieval: {
    readonly top_hit: string;
    readonly l0_count: number;
    readonly l1_count: number;
    readonly l0_tokens: number;
    readonly l1_tokens: number;
    readonly l1_elapsed_ms: number;
    readonly lazy_sync_ms: number;
  };
  readonly act2_ast_drift: {
    readonly before_status: string;
    readonly after_status: string;
    readonly has_drift_before: boolean;
    readonly has_drift_after: boolean;
    readonly stale_warning: string;
  };
  readonly act3_failure_recall: {
    readonly hit_count: number;
    readonly doc_keys: readonly string[];
    readonly elapsed_ms: number;
    readonly tokens: number;
  };
  readonly act4_secret_block: {
    readonly status: string;
    readonly blocked_by: readonly string[];
    readonly error_code: string;
    readonly error_message: string;
    readonly file_written: boolean;
  };
}

function buildKeepWorkspaceRoot(rawKeep: FlagValue | undefined, cwd: string): { root: string; keep: boolean } {
  const isFalse = rawKeep === false || (typeof rawKeep === 'string' && rawKeep.trim().toLowerCase() === 'false');
  if (rawKeep === undefined || isFalse) {
    return { root: fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-demo-')), keep: false };
  }
  if (rawKeep === true) {
    return { root: fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-demo-')), keep: true };
  }
  if (typeof rawKeep !== 'string') {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Duplicate --keep flag is not allowed');
  }
  const trimmed = rawKeep.trim();
  if (!trimmed) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', '--keep directory must not be empty');
  }
  const target = path.resolve(cwd, trimmed);
  let stat: fs.Stats | null = null;
  try {
    stat = fs.lstatSync(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  if (stat) {
    if (!stat.isDirectory()) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `--keep target is not a directory: ${target}`);
    if (fs.readdirSync(target).length > 0) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `--keep target directory is not empty: ${target}`);
  } else {
    fs.mkdirSync(target, { recursive: true });
  }
  return { root: target, keep: true };
}

function scaffoldDemoWorkspace(ws: DemoWorkspace): void {
  fs.mkdirSync(path.join(ws.palaceDir, '.pcos', 'trash'), { recursive: true });
  fs.mkdirSync(ws.assetsDir, { recursive: true });
  fs.mkdirSync(path.join(ws.palaceDir, '00-Atlas'), { recursive: true });
  fs.mkdirSync(path.join(ws.palaceDir, '70-Projects', DEMO_REPO_ID), { recursive: true });
  fs.mkdirSync(path.join(ws.repoDir, 'src'), { recursive: true });

  const manifest: Record<string, unknown> = {
    schema_version: 1,
    palace_id: 'aurora-demo-palace',
    owner_ring: 'ring-0',
    asset_policy: {
      employer_allowed_schemes: ['local', 'feishu'],
      personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
      public_allowed_schemes: ['local', 'feishu', 'gdrive'],
      max_git_file_bytes: 2097152,
    },
    kits: [{ id: 'software-engineering', enabled: false }],
    mounts: [],
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
      decay_audit_days: 180,
      lazy_sync_budget_ms: 5,
    },
  };
  const localBinding: Record<string, unknown> = {
    schema_version: 1,
    machine_id: 'demo-runner',
    install_profile: 'core',
    bindings: { ASSETS_ROOT: ws.assetsDir },
    repo_roots: { [DEMO_REPO_ID]: ws.repoDir },
  };
  fs.writeFileSync(path.join(ws.palaceDir, 'palace.yaml'), stringifyPcosYaml(manifest), 'utf8');
  fs.writeFileSync(path.join(ws.palaceDir, '.pcos', 'local.yaml'), stringifyPcosYaml(localBinding), 'utf8');
  fs.writeFileSync(path.join(ws.palaceDir, '00-Atlas', 'Home.md'), DEMO_HOME_MARKDOWN, 'utf8');
  fs.writeFileSync(
    path.join(ws.palaceDir, '70-Projects', DEMO_REPO_ID, 'eviction-hot-key-starvation.md'),
    DEMO_MEMORY_MARKDOWN,
    'utf8'
  );
  fs.writeFileSync(path.join(ws.repoDir, DEMO_EVICTION_REL), INITIAL_EVICTION_SOURCE, 'utf8');
}

async function runAct1Retrieval(curator: CuratorEngine): Promise<DemoActResults['act1_retrieval']> {
  await curator.context.index.sync({ fullScan: true });
  const l0 = await curator.context.index.search({ level: 'L0', limit: 10 });
  const t0 = performance.now();
  const l1 = await curator.context.index.search({
    level: 'L1',
    query: 'ERR_EVICT_STARVE_409 selectEvictionVictim',
    repo_id: DEMO_REPO_ID,
    limit: 5,
  });
  const l1ElapsedMs = Number((performance.now() - t0).toFixed(2));
  const topHit = String(l1.results[0]?.['doc_key'] ?? '');
  if (topHit !== DEMO_DOC_KEY) {
    throw new Error(`Demo Act 1 failed: expected top hit "${DEMO_DOC_KEY}", got "${topHit}"`);
  }
  return {
    top_hit: topHit,
    l0_count: l0.results.length,
    l1_count: l1.results.length,
    l0_tokens: l0.token_estimate,
    l1_tokens: l1.token_estimate,
    l1_elapsed_ms: l1ElapsedMs,
    lazy_sync_ms: l1.lazy_sync_ms,
  };
}

async function runAct2AstDrift(curator: CuratorEngine, repoDir: string): Promise<DemoActResults['act2_ast_drift']> {
  const anchors: CodeAnchor[] = [
    {
      repo_id: DEMO_REPO_ID,
      file: DEMO_EVICTION_REL,
      symbol: 'selectEvictionVictim',
      signature_hash: INITIAL_EVICTION_HASH,
      line_start: INITIAL_LINE_START,
      line_end: INITIAL_LINE_END,
    },
  ];
  const before = await verifyCodeAnchors(curator.context, DEMO_DOC_KEY, anchors, {
    repoRoots: { [DEMO_REPO_ID]: repoDir },
  });
  if (before.overall_status !== 'fresh' || before.has_drift) {
    throw new Error(`Demo Act 2 failed before mutation: status=${before.overall_status}, drift=${before.has_drift}`);
  }
  fs.writeFileSync(path.join(repoDir, DEMO_EVICTION_REL), MUTATED_EVICTION_SOURCE, 'utf8');
  const after = await verifyCodeAnchors(curator.context, DEMO_DOC_KEY, anchors, {
    repoRoots: { [DEMO_REPO_ID]: repoDir },
  });
  if (after.overall_status !== 'stale' || !after.has_drift) {
    throw new Error(`Demo Act 2 failed after mutation: status=${after.overall_status}, drift=${after.has_drift}`);
  }
  return {
    before_status: before.overall_status,
    after_status: after.overall_status,
    has_drift_before: before.has_drift,
    has_drift_after: after.has_drift,
    stale_warning: after.stale_warnings[0] ?? '',
  };
}

function runAct3FailureRecall(palaceDir: string, repoDir: string): DemoActResults['act3_failure_recall'] {
  const recall = recallFailurePitfalls(
    palaceDir,
    {
      tool_name: 'Bash',
      error: 'ERR_EVICT_STARVE_409: selectEvictionVictim starved low-priority cache entries during hot-key churn',
    },
    { cwd: repoDir, repoId: DEMO_REPO_ID }
  );
  if (recall.hitCount < 1 || !recall.docKeys.includes(DEMO_DOC_KEY)) {
    throw new Error(`Demo Act 3 failed: hitCount=${recall.hitCount}, docKeys=${JSON.stringify(recall.docKeys)}`);
  }
  return {
    hit_count: recall.hitCount,
    doc_keys: recall.docKeys,
    elapsed_ms: Number(recall.elapsedMs.toFixed(2)),
    tokens: recall.tokens,
  };
}

async function runAct4SecretBlock(curator: CuratorEngine, palaceDir: string): Promise<DemoActResults['act4_secret_block']> {
  const syntheticSecret = `${['sk', 'live'].join('_')}_${['Demo987654', '3210abcdefgh'].join('')}`;
  const blockedRel = `70-Projects/${DEMO_REPO_ID}/leaked-secret-note.md`;
  const blockedAbs = path.join(palaceDir, blockedRel);
  const res = await curator.propose({
    source_channel: 'verified_code_memory',
    op: 'create',
    target_rel_path: blockedRel,
    auto_confirm: true,
    frontmatter: {
      id: 'leaked-secret-note',
      type: 'memory',
      title: 'Demo Secret Block Probe',
      status: 'active',
      updated: DEMO_UPDATED,
      summary: 'Synthetic secret write probe that Gatekeeper must block before disk write.',
      code_anchors: [{ repo_id: DEMO_REPO_ID, file: DEMO_EVICTION_REL, symbol: 'selectEvictionVictim' }],
      ext: { memory: { evidence: 'Reproduced before priority floor guard; resolved after adding guard.' } },
    },
    body: `Debug note containing synthetic credential: ${syntheticSecret}\n`,
  });
  const fileWritten = fs.existsSync(blockedAbs);
  if (
    res.status !== 'rejected' ||
    res.gate_verdict.passed ||
    res.error?.code !== 'PCOS_ERR_CONFIDENTIALITY_BLOCK' ||
    fileWritten
  ) {
    throw new Error(
      `Demo Act 4 failed: status=${res.status}, code=${res.error?.code ?? ''}, passed=${res.gate_verdict.passed}, written=${fileWritten}`
    );
  }
  return {
    status: res.status,
    blocked_by: res.gate_verdict.blocked_by,
    error_code: res.error?.code ?? '',
    error_message: res.error?.message ?? '',
    file_written: fileWritten,
  };
}

function buildHumanLines(acts: DemoActResults, totalMs: number, ws: DemoWorkspace, cleanedUp: boolean): string[] {
  const workspaceState = ws.keep ? `kept at ${ws.root}` : cleanedUp ? 'temp directory removed' : 'cleanup failed';
  return [
    `[OK] PalaceKernel 4-act demo completed in ${totalMs} ms (${workspaceState})`,
    ...formatAsciiTable(
      ['Act', 'Result', 'Detail'],
      [
        ['1. Retrieval', 'PASS', `${acts.act1_retrieval.top_hit} (${acts.act1_retrieval.l1_elapsed_ms} ms, ${acts.act1_retrieval.l1_tokens} tok)`],
        ['2. AST Drift', 'PASS', `${acts.act2_ast_drift.before_status} -> ${acts.act2_ast_drift.after_status}`],
        ['3. Hook Recall', 'PASS', `${acts.act3_failure_recall.hit_count} hit(s) (${acts.act3_failure_recall.elapsed_ms} ms, ${acts.act3_failure_recall.tokens} tok)`],
        ['4. Secret Block', 'PASS', `${acts.act4_secret_block.error_code} (${acts.act4_secret_block.blocked_by.join(',')}, disk_write=${acts.act4_secret_block.file_written})`],
      ]
    ),
    '',
    'Next steps:',
    '  npx -y palacekernel init --dir ./my-palace --starter',
    '  npx -y palacekernel mcp-config --host cursor --palace ./my-palace',
  ];
}

/**
 * `pcos demo` — run a 4-act real microkernel demo in an isolated temporary workspace.
 */
export async function runDemoCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const started = performance.now();
  const { root, keep } = buildKeepWorkspaceRoot(args.flags['keep'], cwd);
  const ws: DemoWorkspace = {
    root,
    palaceDir: path.join(root, 'palace'),
    repoDir: path.join(root, DEMO_REPO_ID),
    assetsDir: path.join(root, 'palace', '.pcos', 'assets'),
    keep,
  };
  let curator: CuratorEngine | null = null;
  let acts: DemoActResults;
  try {
    scaffoldDemoWorkspace(ws);
    curator = CuratorEngine.open(ws.palaceDir, {
      enableWatcher: false,
      repoRoots: { [DEMO_REPO_ID]: ws.repoDir },
      defaultRepoRoot: ws.repoDir,
    });
    const act1_retrieval = await runAct1Retrieval(curator);
    const act2_ast_drift = await runAct2AstDrift(curator, ws.repoDir);
    const act3_failure_recall = runAct3FailureRecall(ws.palaceDir, ws.repoDir);
    const act4_secret_block = await runAct4SecretBlock(curator, ws.palaceDir);
    acts = { act1_retrieval, act2_ast_drift, act3_failure_recall, act4_secret_block };
  } finally {
    try { curator?.close(); } catch {}
    if (!ws.keep) {
      fs.rmSync(ws.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
  const cleanedUp = !ws.keep && !fs.existsSync(ws.root);
  if (!ws.keep && !cleanedUp) {
    throw new Error(`Demo temp directory cleanup failed: ${ws.root}`);
  }
  const totalMs = Math.round(performance.now() - started);
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos demo',
    code: 'OK',
    data: {
      total_ms: totalMs,
      kept: ws.keep,
      cleaned_up: cleanedUp,
      ...(ws.keep ? { workspace_root: ws.root, palace_root: ws.palaceDir, repo_root: ws.repoDir } : {}),
      acts,
    },
    humanLines: buildHumanLines(acts, totalMs, ws, cleanedUp),
  };
}
