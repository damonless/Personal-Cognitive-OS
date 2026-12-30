import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, it } from 'node:test';
import {
  FAILURE_RECALL_TOKEN_BUDGET,
  buildSafeFts5OrQuery,
  computeFailureFingerprint,
  escapeFts5PhraseToken,
  estimateHookTokens,
  extractFailureRecallTokens,
  extractFailureTextFromPayload,
  formatFailureRecallMessage,
  handleHookInvocation,
  recallFailurePitfalls,
} from '@pcos/host-sync';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface MockDoc {
  docKey: string;
  mountId?: string;
  docId?: string;
  relPath: string;
  type?: string;
  title: string;
  status?: string;
  summary: string;
  effectiveRing?: string;
  codeAnchors?: unknown[];
  ext?: Record<string, unknown>;
  tags?: string;
  body: string;
  triBody?: string;
}

function writePalaceYaml(dir: string, extraYaml = ''): void {
  const yaml = [
    'schema_version: 1',
    'palace_id: test-recall-palace',
    'owner_ring: ring-0',
    'asset_policy:',
    '  employer_allowed_schemes:',
    '    - local',
    '  personal_allowed_schemes:',
    '    - local',
    '  max_git_file_bytes: 2097152',
    extraYaml || 'mounts: []',
    'indexing:',
    '  auto_hydrate_human_notes: true',
    '  strict_validate_agent_writes: true',
    '  trash_retention_days: 30',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'palace.yaml'), yaml, 'utf8');
}

function createPalaceDb(dir: string, docs: readonly MockDoc[], journalMode: 'WAL' | 'DELETE' = 'WAL'): string {
  const pcosDir = path.join(dir, '.pcos');
  fs.mkdirSync(pcosDir, { recursive: true });
  const dbPath = path.join(pcosDir, 'palace.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = ${journalMode};
      CREATE TABLE documents (
        doc_key TEXT PRIMARY KEY,
        mount_id TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        effective_ring TEXT NOT NULL,
        code_anchors_json TEXT NOT NULL,
        ext_json TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE docs_fts_u61 USING fts5(
        doc_key UNINDEXED, title, summary, tags_text, body,
        tokenize = 'unicode61 remove_diacritics 2'
      );
      CREATE VIRTUAL TABLE docs_fts_tri USING fts5(
        doc_key UNINDEXED, title, summary, body,
        tokenize = 'trigram'
      );
    `);
    const insDoc = db.prepare('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insU61 = db.prepare('INSERT INTO docs_fts_u61 (rowid, doc_key, title, summary, tags_text, body) VALUES (?, ?, ?, ?, ?, ?)');
    const insTri = db.prepare('INSERT INTO docs_fts_tri (rowid, doc_key, title, summary, body) VALUES (?, ?, ?, ?, ?)');
    db.exec('BEGIN');
    docs.forEach((doc, idx) => {
      const rowid = idx + 1;
      const mountId = doc.mountId ?? 'ring0';
      const docId = doc.docId ?? doc.docKey.split(':')[1] ?? `doc-${rowid}`;
      insDoc.run(
        doc.docKey,
        mountId,
        docId,
        doc.relPath,
        doc.type ?? 'memory',
        doc.title,
        doc.status ?? 'active',
        doc.summary,
        doc.effectiveRing ?? 'ring-2',
        JSON.stringify(doc.codeAnchors ?? []),
        JSON.stringify(doc.ext ?? {})
      );
      insU61.run(rowid, doc.docKey, doc.title, doc.summary, doc.tags ?? '', doc.body);
      insTri.run(rowid, doc.docKey, doc.title, doc.summary, doc.triBody ?? doc.body.split('\0')[0] ?? '');
    });
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  return dbPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('PostToolUseFailure zero-daemon recall (AC-27)', () => {
  it('extracts heterogeneous payloads, obeys interrupt/exit-0 suppression, and slices tail-first', () => {
    assert.equal(extractFailureTextFromPayload({ is_interrupt: true, tool_response: 'SQLITE_BUSY' }), '');
    assert.equal(extractFailureTextFromPayload({ interrupted: true, stderr: 'ENOENT' }), '');
    assert.equal(extractFailureTextFromPayload({ exit_code: 0, stdout: 'SQLITE_BUSY warning text' }), '');
    assert.equal(
      extractFailureTextFromPayload({ stdout: 'ok', tool_response: { exit_code: 0, stdout: 'TS2322 ignored' } }),
      ''
    );
    assert.ok(
      extractFailureTextFromPayload({ exit_code: 0, isError: true, stderr: 'SQLITE_BUSY real error' }).includes('SQLITE_BUSY')
    );

    const nestedJson = JSON.stringify(JSON.stringify({ stderr: 'Fatal TS2322 mismatch' }));
    assert.ok(extractFailureTextFromPayload({ tool_response: nestedJson }).includes('TS2322'));
    assert.ok(
      extractFailureTextFromPayload({
        tool_result: { content: [{ type: 'text', text: 'MCP PCOS_ERR_CONFLICT_SHA256 failed' }] },
      }).includes('PCOS_ERR_CONFLICT_SHA256')
    );
    assert.ok(
      extractFailureTextFromPayload({
        tool_response: '{"ok":false,"code":"PCOS_ERR_CONFLICT_SHA256","detail":"mismatch"}',
      }).includes('PCOS_ERR_CONFLICT_SHA256')
    );
    assert.ok(
      extractFailureTextFromPayload({
        tool_response: '["Error: SQLITE_BUSY"]',
      }).includes('SQLITE_BUSY')
    );

    const huge = `HEAD_MARKER ${'BANNER_NOISE '.repeat(1200)}\nFatal: PCOS_ERR_CONFLICT_SHA256 at bottom`;
    const extracted = extractFailureTextFromPayload({ tool_response: huge });
    assert.ok(extracted.includes('PCOS_ERR_CONFLICT_SHA256'));
    assert.ok(extracted.includes('HEAD_MARKER'));
    assert.ok(extracted.indexOf('PCOS_ERR_CONFLICT_SHA256') < extracted.indexOf('HEAD_MARKER'));
  });

  it('escapes malicious FTS5 punctuation/booleans/NUL/surrogates and strips \\0 bigram tails', () => {
    const palaceDir = makeTempDir('pcos-fr-fts-');
    writePalaceYaml(palaceDir);
    createPalaceDb(palaceDir, [
      {
        docKey: 'ring0:pit-sqlite',
        relPath: '80-Domains/pit-sqlite.md',
        title: 'Handle SQLITE_BUSY\0secret_tail',
        summary: 'Use readOnly timeout\0hidden_aug',
        body: 'Always set busy_timeout for SQLITE_BUSY.\0sqlite busy bigram aug',
      },
    ]);

    assert.equal(escapeFts5PhraseToken('""" ))) ((( \0 \uD800'), '');
    assert.equal(buildSafeFts5OrQuery(['AND', 'OR', 'NOT', 'a"b']), '"AND" OR "OR" OR "NOT" OR "a""b"');

    const pureNoise = recallFailurePitfalls(palaceDir, {
      tool_name: 'bash',
      tool_response: '"" ))) ((( AND OR NOT NEAR *** : ^ \x00 \uD800',
    });
    assert.equal(pureNoise.hitCount, 0);
    assert.equal(pureNoise.message, '');

    const res = recallFailurePitfalls(palaceDir, {
      tool_name: 'bash',
      tool_response: '"" ))) ((( AND OR NOT NEAR *** SQLITE_BUSY\x00\uD800 : ^',
    });
    assert.equal(res.hitCount, 1);
    assert.deepEqual(res.docKeys, ['ring0:pit-sqlite']);
    assert.ok(!res.message.includes('\0'));
    assert.ok(!res.message.includes('bigram aug'));
    assert.ok(!res.message.includes('hidden_aug'));
    assert.ok(!res.message.includes('secret_tail'));
    assert.ok(Number.isFinite(res.tokens) && res.tokens > 0);
  });

  it('balances token buckets and supports CJK connector splitting + selective trigram fallback', () => {
    const tokens = extractFailureRecallTokens(
      'CMAKE_BUILD_TYPE=Release GITHUB_TOKEN=x RUNNER_TEMP=y TS2322 DEF-043 win-x64 1234abcd-ef01-2345 TypeError resolveMountForRepoId failure-recall.ts 数据库与连接池的死锁超时'
    );
    assert.ok(!tokens.u61Tokens.some((t) => /^(?:CMAKE|GITHUB|RUNNER)_/i.test(t)));
    assert.ok(!tokens.u61Tokens.some((t) => t.toLowerCase() === 'win-x64'));
    assert.ok(tokens.u61Tokens.includes('TS2322'));
    assert.ok(tokens.u61Tokens.includes('DEF-043'));
    assert.ok(tokens.u61Tokens.includes('TypeError'));
    assert.ok(tokens.u61Tokens.includes('数据') === false);
    assert.ok(tokens.u61Tokens.some((t) => t === '连接' || t === '死锁'));
    assert.ok(tokens.u61Tokens.length <= 10);
    assert.ok(tokens.triTokens.length <= 4);
    const cjkOnly = extractFailureRecallTokens('数据库与连接池的死锁超时');
    assert.ok(cjkOnly.triTokens.some((t) => t.includes('连接') || t.includes('死锁')));

    const fallback = extractFailureRecallTokens('Connection timeout during handshake');
    assert.ok(fallback.u61Tokens.includes('connection'));
    assert.ok(fallback.u61Tokens.includes('handshake'));
    assert.ok(!fallback.u61Tokens.includes('during'));

    const palaceDir = makeTempDir('pcos-fr-tri-');
    writePalaceYaml(palaceDir);
    createPalaceDb(palaceDir, [
      {
        docKey: 'ring0:pit-cjk',
        relPath: '80-Domains/pit-cjk.md',
        title: '连接池死锁排查',
        summary: '检查连接池释放顺序以防死锁超时',
        body: '发生死锁超时请立即释放事务句柄。',
      },
    ]);
    const res = recallFailurePitfalls(palaceDir, { tool_name: 'run_command', tool_response: '连接池死锁超时错误' });
    assert.equal(res.hitCount, 1);
    assert.deepEqual(res.docKeys, ['ring0:pit-cjk']);
  });

  it('excludes non-active documents and runtime ledger docs', () => {
    const palaceDir = makeTempDir('pcos-fr-filter-');
    writePalaceYaml(palaceDir);
    createPalaceDb(palaceDir, [
      { docKey: 'ring0:d1', relPath: '80-Domains/d1.md', status: 'draft', title: 'SQLITE_BUSY draft', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:d2', relPath: '80-Domains/d2.md', status: 'inbox', title: 'SQLITE_BUSY inbox', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:d3', relPath: '80-Domains/d3.md', status: 'superseded', title: 'SQLITE_BUSY old', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:d4', relPath: '80-Domains/d4.md', status: 'archived', title: 'SQLITE_BUSY arch', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:l1', relPath: '80-Domains/state.md', type: 'project-state', title: 'SQLITE_BUSY state', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:l2', relPath: '70-Projects/DEFECTS.md', title: 'SQLITE_BUSY defects', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:l3', relPath: '70-Projects/BACKLOG.md', title: 'SQLITE_BUSY backlog', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:l4', relPath: 'README.md', title: 'SQLITE_BUSY readme', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:l5', relPath: '00-Atlas/HOME.md', title: 'SQLITE_BUSY home', summary: 'SQLITE_BUSY', body: 'SQLITE_BUSY' },
      { docKey: 'ring0:ok', relPath: '80-Domains/ok.md', title: 'SQLITE_BUSY pitfall', summary: 'Active fix for SQLITE_BUSY', body: 'Apply timeout 35ms.' },
    ]);

    const res = recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_BUSY' });
    assert.deepEqual(res.docKeys, ['ring0:ok']);
  });

  it('blocks soft-unmounted mounts even when payload spoofs activeMountIds (D2)', () => {
    const palaceDir = makeTempDir('pcos-fr-mount-');
    const packDir = path.join(palaceDir, 'packs', 'disabled-pack');
    fs.mkdirSync(packDir, { recursive: true });
    writePalaceYaml(
      palaceDir,
      [
        'mounts:',
        '  - id: disabled-pack',
        '    ring: ring-2',
        '    mode: ro',
        '    enabled: false',
        '    rel_path: packs/disabled-pack',
        '    visibility: personal',
      ].join('\n')
    );
    createPalaceDb(palaceDir, [
      {
        docKey: 'disabled-pack:ghost',
        mountId: 'disabled-pack',
        relPath: 'notes/ghost.md',
        title: 'SQLITE_BUSY ghost mount',
        summary: 'Must stay hidden',
        body: 'SQLITE_BUSY ghost data',
      },
    ]);

    const spoofed = recallFailurePitfalls(palaceDir, {
      tool_name: 'bash',
      tool_response: 'SQLITE_BUSY',
      activeMountIds: ['ring0', 'disabled-pack'],
    });
    assert.equal(spoofed.hitCount, 0);
    assert.equal(spoofed.message, '');

    const emptyMounts = recallFailurePitfalls(palaceDir, {
      tool_name: 'bash',
      tool_response: 'SQLITE_BUSY',
      activeMountIds: [],
    });
    assert.equal(emptyMounts.hitCount, 0);

    // CTE Top-64 domination fallback: 70 disabled-pack hits must not drown out 1 active ring0 hit
    const domDir = makeTempDir('pcos-fr-dom-');
    fs.mkdirSync(path.join(domDir, 'packs', 'disabled-pack'), { recursive: true });
    writePalaceYaml(
      domDir,
      ['mounts:', '  - id: disabled-pack', '    ring: ring-2', '    mode: ro', '    enabled: false', '    rel_path: packs/disabled-pack', '    visibility: personal'].join('\n')
    );
    const domDocs: MockDoc[] = Array.from({ length: 70 }, (_, i) => ({
      docKey: `disabled-pack:d-${i}`,
      mountId: 'disabled-pack',
      relPath: `notes/d-${i}.md`,
      title: `SQLITE_DOM_CODE ghost ${i}`,
      summary: 'SQLITE_DOM_CODE',
      body: 'SQLITE_DOM_CODE ghost',
    }));
    domDocs.push({
      docKey: 'ring0:real-hit',
      mountId: 'ring0',
      relPath: '80-Domains/real-hit.md',
      title: 'SQLITE_DOM_CODE real pitfall',
      summary: 'Longer real summary ensuring bm25 ranks after short disabled rows SQLITE_DOM_CODE',
      body: 'Detailed active remediation note for SQLITE_DOM_CODE in ring0 mount.',
    });
    createPalaceDb(domDir, domDocs);
    const domRes = recallFailurePitfalls(domDir, { tool_name: 'bash', tool_response: 'SQLITE_DOM_CODE' });
    assert.deepEqual(domRes.docKeys, ['ring0:real-hit']);
  });

  it('enforces anchored workspace repo_id resolution and unanimous-veto ring-3 isolation (D1/D2)', () => {
    const palaceDir = makeTempDir('pcos-fr-iso-');
    const wsRoot = makeTempDir('pcos-fr-ws-');
    const repoAlpha = path.join(wsRoot, 'my.repo_alpha');
    const repoBeta = path.join(wsRoot, 'repo-beta');
    const unanchoredDir = path.join(wsRoot, 'backend');
    fs.mkdirSync(path.join(repoAlpha, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repoBeta, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(repoBeta, '.agents', 'PROFILE.md'), '# Project Profile: repo-beta\n', 'utf8');
    fs.mkdirSync(unanchoredDir, { recursive: true });

    writePalaceYaml(
      palaceDir,
      [
        'ring_routes:',
        '  - "custom-proj=ring-3"',
        '  - "custom/repo-alpha=ring-3"',
        'mounts: []',
      ].join('\n')
    );
    createPalaceDb(palaceDir, [
      { docKey: 'ring0:alpha-ok', relPath: '70-Projects/my.repo_alpha/ok.md', effectiveRing: 'ring-3', title: 'SQLITE_ALPHA_OK', summary: 'Alpha fix', body: 'SQLITE_ALPHA_OK alpha' },
      { docKey: 'ring0:alpha-url', relPath: '70-Projects/repo-alpha/url.md', effectiveRing: 'ring-3', ext: { repo: 'https://github.com/org/repo-beta' }, title: 'SQLITE_ALPHA_URL', summary: 'URL must not veto', body: 'SQLITE_ALPHA_URL' },
      { docKey: 'ring0:beta-only', relPath: '70-Projects/repo-beta/beta.md', effectiveRing: 'ring-3', title: 'SQLITE_BETA_ONLY', summary: 'Beta fix', body: 'SQLITE_BETA_ONLY' },
      { docKey: 'ring0:conflict', relPath: '70-Projects/repo-beta/conflict.md', effectiveRing: 'ring-3', ext: { repo_id: 'repo-alpha' }, title: 'SQLITE_CONFLICT_MARKER', summary: 'Path vs ext conflict', body: 'SQLITE_CONFLICT_MARKER' },
      { docKey: 'ring0:route-beta', relPath: 'custom-proj/repo-beta/note.md', effectiveRing: 'ring-3', title: 'SQLITE_ROUTE_BETA', summary: 'Custom route beta', body: 'SQLITE_ROUTE_BETA' },
      { docKey: 'ring0:route-alpha', relPath: 'custom/repo-alpha/note.md', effectiveRing: 'ring-3', title: 'SQLITE_ROUTE_ALPHA', summary: 'Pinned route alpha', body: 'SQLITE_ROUTE_ALPHA' },
      { docKey: 'ring0:route-alpha-sub', relPath: 'custom/repo-alpha/backend/auth.md', effectiveRing: 'ring-3', title: 'SQLITE_PINNED_SUB', summary: 'Pinned nested route alpha', body: 'SQLITE_PINNED_SUB' },
      { docKey: 'ring0:shared-r2', relPath: '80-Domains/shared.md', effectiveRing: 'ring-2', title: 'SQLITE_SHARED_R2', summary: 'Shared guidance', body: 'SQLITE_SHARED_R2' },
    ]);

    const dottedGitRes = recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_ALPHA_OK', cwd: repoAlpha });
    assert.equal(dottedGitRes.workspaceRepoId, 'my.repo_alpha');
    assert.deepEqual(dottedGitRes.docKeys, ['ring0:alpha-ok']);
    assert.equal(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_BETA_ONLY', cwd: repoAlpha }).hitCount, 0);
    assert.equal(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_CONFLICT_MARKER', cwd: repoAlpha }).hitCount, 0);

    assert.deepEqual(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_ALPHA_URL', repo_id: 'repo-alpha' }).docKeys, ['ring0:alpha-url']);
    assert.deepEqual(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_ROUTE_ALPHA', repo_id: 'repo-alpha' }).docKeys, ['ring0:route-alpha']);
    assert.deepEqual(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_PINNED_SUB', repo_id: 'repo-alpha' }).docKeys, ['ring0:route-alpha-sub']);
    assert.equal(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_PINNED_SUB', repo_id: 'backend' }).hitCount, 0);
    assert.equal(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_CONFLICT_MARKER', repo_id: 'repo-alpha' }).hitCount, 0);
    assert.equal(recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_ROUTE_BETA', repo_id: 'repo-alpha' }).hitCount, 0);

    // HIGH-1 regression: 65 repo-beta ring-3 active docs + 2 ledgers must not drown out #68 repo-alpha hit
    const floodDir = makeTempDir('pcos-fr-flood-');
    writePalaceYaml(floodDir);
    const floodDocs: MockDoc[] = [
      ...Array.from({ length: 65 }, (_, i) => ({
        docKey: `ring0:flood-beta-${i}`,
        relPath: `70-Projects/repo-beta/b-${i}.md`,
        effectiveRing: 'ring-3',
        title: 'SQLITE_FLOOD_ERR',
        summary: 'SQLITE_FLOOD_ERR',
        body: 'SQLITE_FLOOD_ERR',
      })),
      { docKey: 'ring0:flood-defects', relPath: '70-Projects/DEFECTS.md', title: 'SQLITE_FLOOD_ERR', summary: 'SQLITE_FLOOD_ERR', body: 'SQLITE_FLOOD_ERR' },
      { docKey: 'ring0:flood-backlog', relPath: '70-Projects/BACKLOG.md', title: 'SQLITE_FLOOD_ERR', summary: 'SQLITE_FLOOD_ERR', body: 'SQLITE_FLOOD_ERR' },
      { docKey: 'ring0:flood-alpha-ok', relPath: '70-Projects/repo-alpha/ok.md', effectiveRing: 'ring-3', title: 'SQLITE_FLOOD_ERR alpha hit', summary: 'Longer alpha summary ranked at #68 SQLITE_FLOOD_ERR', body: 'Active alpha remediation guide for SQLITE_FLOOD_ERR in repo-alpha.' },
    ];
    createPalaceDb(floodDir, floodDocs);
    const floodRes = recallFailurePitfalls(floodDir, { tool_name: 'bash', tool_response: 'SQLITE_FLOOD_ERR', repo_id: 'repo-alpha' });
    assert.deepEqual(floodRes.docKeys, ['ring0:flood-alpha-ok']);

    const betaRes = recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_CONFLICT_MARKER', cwd: repoBeta });
    assert.equal(betaRes.workspaceRepoId, 'repo-beta');
    assert.equal(betaRes.hitCount, 0);

    const unanchoredR3 = recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_ALPHA_OK', cwd: unanchoredDir }, { fallbackCwd: repoAlpha });
    assert.equal(unanchoredR3.workspaceRepoId, null);
    assert.equal(unanchoredR3.hitCount, 0);
    const unanchoredR2 = recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: 'SQLITE_SHARED_R2', cwd: unanchoredDir }, { fallbackCwd: repoAlpha });
    assert.equal(unanchoredR2.workspaceRepoId, null);
    assert.deepEqual(unanchoredR2.docKeys, ['ring0:shared-r2']);
  });

  it('deduplicates repeated failures per conversation with timestamp/temp normalization (D4)', async () => {
    const palaceDir = makeTempDir('pcos-fr-cool-');
    writePalaceYaml(palaceDir);
    createPalaceDb(palaceDir, [
      { docKey: 'ring0:pit-1', relPath: '80-Domains/pit-1.md', title: 'SQLITE_BUSY lock', summary: 'Retry safely', body: 'SQLITE_BUSY recovery.' },
    ]);
    const statePath = path.join(palaceDir, 'hook-state.json');

    const fp1 = computeFailureFingerprint(
      'run_command',
      'repo-alpha',
      '2026-12-30T10:00:00Z (node:1111) pid=42 SQLITE_BUSY in 12.5ms at /tmp/run-1/db',
      extractFailureRecallTokens('SQLITE_BUSY')
    );
    const fp2 = computeFailureFingerprint(
      'run_command',
      'repo-alpha',
      '2026-12-30T10:05:11Z (node:9999) pid=88 SQLITE_BUSY in 89ms at /tmp/run-9/db',
      extractFailureRecallTokens('SQLITE_BUSY')
    );
    assert.equal(fp1, fp2);

    const first = await handleHookInvocation(
      'PostToolUseFailure',
      { palaceRoot: palaceDir, conversationId: 'conv-a', tool_name: 'run_command', tool_response: '2026-12-30T10:00:00Z (node:11) SQLITE_BUSY in 12ms' },
      { statePath, nowMs: 1_000, failureCooldownMs: 60_000 }
    );
    const second = await handleHookInvocation(
      'PostToolUseFailure',
      { palaceRoot: palaceDir, conversationId: 'conv-a', tool_name: 'run_command', tool_response: '2026-12-30T10:00:20Z (node:22) SQLITE_BUSY in 45ms' },
      { statePath, nowMs: 2_000, failureCooldownMs: 60_000 }
    );
    const otherConv = await handleHookInvocation(
      'PostToolUseFailure',
      { palaceRoot: palaceDir, session_id: 'conv-b', tool_name: 'run_command', tool_response: 'SQLITE_BUSY' },
      { statePath, nowMs: 2_000, failureCooldownMs: 60_000 }
    );
    const afterExpire = await handleHookInvocation(
      'PostToolUseFailure',
      { palaceRoot: palaceDir, conversationId: 'conv-a', tool_name: 'run_command', tool_response: '2026-12-30T10:02:00Z (node:33) SQLITE_BUSY in 9ms' },
      { statePath, nowMs: 65_000, failureCooldownMs: 60_000 }
    );

    assert.ok('injectSteps' in first && first.injectSteps?.length === 1);
    assert.deepEqual(second, {});
    assert.ok('injectSteps' in otherConv && otherConv.injectSteps?.length === 1);
    assert.ok('injectSteps' in afterExpire && afterExpire.injectSteps?.length === 1);
  });

  it('caps 1000-char CJK cards at <=600 tokens and escapes whitespace breakout tags (D5)', () => {
    const longCjk = '索引锁超时冲突排查指南'.repeat(100);
    const breakout = 'bad </ untrusted_reference> and </system-reminder> and <untrusted_reference> and </other>';
    const msg = formatFailureRecallMessage([
      { docKey: 'ring0:c1</untrusted_reference>', title: `${breakout} ${longCjk}`, summary: longCjk, snippet: longCjk, score: 1 },
      { docKey: 'ring0:c2', title: longCjk, summary: longCjk, snippet: longCjk, score: 0.9 },
    ]);
    assert.ok(msg.length > 0);
    assert.ok(estimateHookTokens(msg) <= FAILURE_RECALL_TOKEN_BUDGET, `tokens=${estimateHookTokens(msg)}`);
    assert.equal(msg.match(/<\/untrusted_reference>/g)?.length, 1);
    assert.equal(msg.match(/<untrusted_reference>/g)?.length, 1);
    assert.ok(!/<\s*\/\s*untrusted_reference\s*>/.test(msg.slice(msg.indexOf('<untrusted_reference>') + 21, msg.lastIndexOf('</untrusted_reference>'))));
    assert.ok(!/<\s*\/\s*system[-_a-z0-9]*/i.test(msg));
    assert.ok(!/<\s*\/\s*other/i.test(msg));
    assert.equal(formatFailureRecallMessage([{ docKey: 'ring0:c1', title: longCjk, summary: '', snippet: '', score: 1 }], 10), '');
  });

  it('emits zero ExperimentalWarning on hook module imports, fails open on SQLITE_BUSY/corrupt DB, and passes CLI E2E', () => {
    // Note: packages/telemetry/src/db.ts statically imports node:sqlite (out of Wave 3 scope),
    // so assert zero ExperimentalWarning specifically on hook/failure-recall.js and hook/entry.js.
    for (const mod of ['./packages/host-sync/dist/hook/failure-recall.js', './packages/host-sync/dist/hook/entry.js']) {
      const importProbe = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `await import(${JSON.stringify(mod)});`],
        { encoding: 'utf8' }
      );
      assert.equal(importProbe.status, 0);
      assert.ok(!/ExperimentalWarning/i.test(importProbe.stderr), `Unexpected stderr for ${mod}: ${importProbe.stderr}`);
    }

    const badYamlDir = makeTempDir('pcos-fr-badyaml-');
    fs.writeFileSync(path.join(badYamlDir, 'palace.yaml'), 'not: [valid', 'utf8');
    fs.mkdirSync(path.join(badYamlDir, '.pcos'), { recursive: true });
    fs.writeFileSync(path.join(badYamlDir, '.pcos', 'palace.db'), 'not a sqlite db', 'utf8');
    assert.equal(recallFailurePitfalls(badYamlDir, { tool_name: 'bash', tool_response: 'SQLITE_BUSY' }).hitCount, 0);

    const corruptDbDir = makeTempDir('pcos-fr-corrupt-');
    writePalaceYaml(corruptDbDir);
    fs.mkdirSync(path.join(corruptDbDir, '.pcos'), { recursive: true });
    fs.writeFileSync(path.join(corruptDbDir, '.pcos', 'palace.db'), 'corrupt bytes', 'utf8');
    assert.equal(recallFailurePitfalls(corruptDbDir, { tool_name: 'bash', tool_response: 'SQLITE_BUSY' }).hitCount, 0);

    const noFtsDir = makeTempDir('pcos-fr-nofts-');
    writePalaceYaml(noFtsDir);
    fs.mkdirSync(path.join(noFtsDir, '.pcos'), { recursive: true });
    const emptyDb = new DatabaseSync(path.join(noFtsDir, '.pcos', 'palace.db'));
    emptyDb.exec('CREATE TABLE documents (doc_key TEXT PRIMARY KEY);');
    emptyDb.close();
    assert.equal(recallFailurePitfalls(noFtsDir, { tool_name: 'bash', tool_response: 'SQLITE_BUSY' }).hitCount, 0);

    const lockedDir = makeTempDir('pcos-fr-lock-');
    writePalaceYaml(lockedDir);
    const lockedDbPath = createPalaceDb(lockedDir, [
      { docKey: 'ring0:l1', relPath: '80-Domains/l1.md', title: 'SQLITE_BUSY', summary: 'Locked test', body: 'SQLITE_BUSY' },
    ], 'DELETE');
    const lockHolder = new DatabaseSync(lockedDbPath);
    try {
      lockHolder.exec('BEGIN EXCLUSIVE');
      const busyRes = recallFailurePitfalls(lockedDir, { tool_name: 'bash', tool_response: 'SQLITE_BUSY' });
      assert.equal(busyRes.hitCount, 0);
      assert.equal(busyRes.message, '');
    } finally {
      try { lockHolder.exec('ROLLBACK'); } catch {}
      lockHolder.close();
    }

    const cliDir = makeTempDir('pcos-fr-cli-');
    writePalaceYaml(cliDir);
    createPalaceDb(cliDir, [
      { docKey: 'ring0:cli-1', relPath: '80-Domains/cli-1.md', title: 'TS2322 type mismatch', summary: 'Check exactOptionalPropertyTypes', body: 'Fix TS2322 narrowing.' },
    ]);
    const entryJs = path.resolve(process.cwd(), 'packages', 'host-sync', 'dist', 'hook', 'entry.js');
    const statePath = path.join(cliDir, 'cli-state.json');
    const env = { ...process.env, PCOS_HOOK_STATE_PATH: statePath };
    const cli1 = spawnSync(process.execPath, [entryJs, 'PostToolUseFailure', '--palace', cliDir], {
      input: JSON.stringify({ conversationId: 'cli-conv', tool_name: 'bash', tool_response: 'error TS2322: Type string is not assignable' }),
      encoding: 'utf8',
      env,
    });
    assert.equal(cli1.status, 0);
    assert.equal(cli1.stderr.trim(), '');
    const parsed1 = JSON.parse(cli1.stdout) as { injectSteps?: Array<{ systemMessage: string }> };
    assert.ok(parsed1.injectSteps?.[0]?.systemMessage.includes('ring0:cli-1'));

    const cli2 = spawnSync(process.execPath, [entryJs, 'PostToolUseFailure', '--palace', cliDir], {
      input: JSON.stringify({ conversationId: 'cli-conv', tool_name: 'bash', tool_response: 'error TS2322: Type string is not assignable' }),
      encoding: 'utf8',
      env,
    });
    assert.equal(cli2.status, 0);
    assert.deepEqual(JSON.parse(cli2.stdout), {});
  });

  it('meets P95 <= 50ms latency SLA across 40 queries on 10,000 documents', () => {
    const palaceDir = makeTempDir('pcos-fr-10k-');
    writePalaceYaml(palaceDir);
    const docs: MockDoc[] = Array.from({ length: 10_000 }, (_, i) => {
      const isAlpha = i % 2 === 0;
      const code = i % 250 === 0 ? `PCOS_ERR_SLOT_${i}` : `CODE_${i % 120}`;
      return {
        docKey: `ring0:bulk-${i}`,
        relPath: i % 3 === 0 ? `70-Projects/${isAlpha ? 'repo-alpha' : 'repo-beta'}/doc-${i}.md` : `80-Domains/doc-${i}.md`,
        title: `Diagnostic note ${i} ${code}`,
        summary: `Summary for ${code} handling in ${isAlpha ? 'repo-alpha' : 'repo-beta'} 连接池`,
        effectiveRing: i % 3 === 0 ? 'ring-3' : 'ring-2',
        body: `Detailed remediation steps for ${code}, TypeError, and 死锁超时 on worker ${i}.`,
      };
    });
    createPalaceDb(palaceDir, docs);

    const queries = [
      'PCOS_ERR_SLOT_250 failed',
      'PCOS_ERR_SLOT_5000 error',
      'TS2322 TypeError CODE_42',
      '连接池死锁超时错误',
      'SQLITE_BUSY timeout during transaction',
    ];
    for (let w = 0; w < 3; w += 1) {
      recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: queries[w % queries.length], repo_id: 'repo-alpha' });
    }
    const timings: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const t0 = performance.now();
      recallFailurePitfalls(palaceDir, { tool_name: 'bash', tool_response: queries[i % queries.length], repo_id: 'repo-alpha' });
      timings.push(performance.now() - t0);
    }
    timings.sort((a, b) => a - b);
    const p50 = timings[Math.floor(timings.length * 0.5)] ?? 999;
    const p95 = timings[Math.floor(timings.length * 0.95)] ?? 999;
    process.stdout.write(`10k failure-recall benchmark: P50=${p50.toFixed(2)}ms P95=${p95.toFixed(2)}ms\n`);
    assert.ok(p95 <= 50, `Expected P95 <= 50ms on 10k docs, got ${p95.toFixed(2)}ms`);
  });
});
