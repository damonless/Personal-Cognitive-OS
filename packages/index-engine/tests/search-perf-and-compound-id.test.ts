import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  IndexEngine,
  clearToolRecommenderCache,
  recommendToolsForQuery,
} from '@pcos/index-engine';
import { pruneHighConfidenceTail } from '../dist/search-cutoff.js';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMinimalPalace(): string {
  const root = mkTmp('pcos-w3-search-');
  fs.mkdirSync(path.join(root, '80-Domains'), { recursive: true });
  fs.mkdirSync(path.join(root, '70-Projects', 'proj-a'), { recursive: true });
  fs.mkdirSync(path.join(root, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: w3-search-test',
      'owner_ring: ring-0',
      'mounts: []',
      'asset_policy:',
      '  employer_allowed_schemes: [local]',
      '  personal_allowed_schemes: [local]',
      '  max_git_file_bytes: 2097152',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  return root;
}

function writeCard(
  palaceRoot: string,
  relPath: string,
  fields: {
    id: string;
    title: string;
    summary: string;
    body: string;
    type?: string;
    status?: string;
    tags?: string[];
  }
): void {
  const full = path.join(palaceRoot, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(
    full,
    [
      '---',
      `id: ${fields.id}`,
      `type: ${fields.type ?? 'domain'}`,
      `title: "${fields.title}"`,
      `status: ${fields.status ?? 'active'}`,
      'updated: 2026-12-25',
      `summary: "${fields.summary}"`,
      ...(fields.tags ? [`tags: [${fields.tags.join(', ')}]`] : []),
      '---',
      fields.body,
      '',
    ].join('\n'),
    'utf8'
  );
}

afterEach(() => {
  clearToolRecommenderCache();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('EXT-007: tool-recommender TTL, dir-mtime, empty-dir, and bounded cache', () => {
  it('avoids fs syscalls within TTL, skips readdir when dir mtime is unchanged, and reloads on edits or additions', () => {
    const toolDir = mkTmp('pcos-tool-cache-');
    const emptyDir = mkTmp('pcos-tool-empty-');
    const missingDir = path.join(toolDir, 'does-not-exist');
    const jsonPath = path.join(toolDir, 'schema.json');
    fs.writeFileSync(jsonPath, JSON.stringify({ thermalFluxProbe: 'active' }), 'utf8');

    const origStat = fs.statSync;
    const origReaddir = fs.readdirSync;
    const origReadFile = fs.readFileSync;
    let statCalls = 0;
    let readdirCalls = 0;
    let readFileCalls = 0;
    const resetCounters = (): void => {
      statCalls = 0;
      readdirCalls = 0;
      readFileCalls = 0;
    };

    const fsMut = fs as unknown as {
      statSync: typeof fs.statSync;
      readdirSync: typeof fs.readdirSync;
      readFileSync: typeof fs.readFileSync;
    };
    fsMut.statSync = ((...args: Parameters<typeof fs.statSync>) => {
      statCalls += 1;
      return origStat(...args);
    }) as typeof fs.statSync;
    fsMut.readdirSync = ((...args: Parameters<typeof fs.readdirSync>) => {
      readdirCalls += 1;
      return origReaddir(...args);
    }) as typeof fs.readdirSync;
    fsMut.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
      readFileCalls += 1;
      return origReadFile(...args);
    }) as typeof fs.readFileSync;

    try {
      const tools = [
        { tool_id: 'probe-tool', description: 'Probe runner', rootDir: toolDir },
        { tool_id: 'empty-tool', description: 'Empty runner', rootDir: emptyDir },
        { tool_id: 'missing-tool', description: 'Missing runner', rootDir: missingDir },
      ];

      // 1. Cold call populates cache (including empty & missing dirs)
      const hit1 = recommendToolsForQuery('thermalFluxProbe', tools, [], 3, { cacheTtlMs: 2000, nowMs: 10_000 });
      assert.equal(hit1[0]?.tool_id, 'probe-tool');
      assert.ok(readdirCalls >= 2);
      assert.equal(readFileCalls, 1);

      // 2. Repeated calls within TTL execute ZERO fs syscalls across all 3 tools
      resetCounters();
      const hit2 = recommendToolsForQuery('thermalFluxProbe', tools, [], 3, { cacheTtlMs: 2000, nowMs: 11_500 });
      assert.equal(hit2[0]?.tool_id, 'probe-tool');
      assert.equal(statCalls, 0);
      assert.equal(readdirCalls, 0);
      assert.equal(readFileCalls, 0);

      // 3. After TTL expires with unchanged dir/file mtime: 0 readdirSync, 0 readFileSync
      resetCounters();
      const hit3 = recommendToolsForQuery('thermalFluxProbe', tools, [], 3, { cacheTtlMs: 2000, nowMs: 12_500 });
      assert.equal(hit3[0]?.tool_id, 'probe-tool');
      assert.equal(readdirCalls, 0);
      assert.equal(readFileCalls, 0);
      assert.ok(statCalls > 0);

      // 4. In-place JSON edit detected after TTL without calling readdirSync
      fs.writeFileSync(jsonPath, JSON.stringify({ cryogenicSensorKey: 'enabled', thermalFluxProbe: 'active' }), 'utf8');
      const future = new Date(Date.now() + 5000);
      fs.utimesSync(jsonPath, future, future);
      resetCounters();
      const hit4 = recommendToolsForQuery('cryogenicSensorKey', tools, [], 3, { cacheTtlMs: 2000, nowMs: 15_000 });
      assert.equal(hit4[0]?.tool_id, 'probe-tool');
      assert.equal(readdirCalls, 0);
      assert.equal(readFileCalls, 1);

      // 5. Adding a new JSON file bumps dir mtime -> readdirSync picks it up after TTL
      const addedPath = path.join(toolDir, 'extra.json');
      fs.writeFileSync(addedPath, JSON.stringify({ magneticShieldMatrix: 'v2' }), 'utf8');
      const dirFuture = new Date(Date.now() + 10_000);
      fs.utimesSync(toolDir, dirFuture, dirFuture);
      resetCounters();
      const hit5 = recommendToolsForQuery('magneticShieldMatrix', tools, [], 3, { cacheTtlMs: 2000, nowMs: 18_000 });
      assert.equal(hit5[0]?.tool_id, 'probe-tool');
      assert.ok(readdirCalls >= 1);
      assert.ok(readFileCalls >= 1);
    } finally {
      fsMut.statSync = origStat;
      fsMut.readdirSync = origReaddir;
      fsMut.readFileSync = origReadFile;
    }
  });

  it('caps cache growth at 256 entries by evicting oldest entries', () => {
    const base = mkTmp('pcos-tool-cap-');
    const dirs: string[] = [];
    for (let i = 0; i < 260; i += 1) {
      const d = path.join(base, `t-${i}`);
      dirs.push(d);
      recommendToolsForQuery('alpha', [{ tool_id: `tool-${i}`, description: 'alpha', rootDir: d }], [], 1, {
        cacheTtlMs: 60_000,
        nowMs: 1000,
      });
    }
    // Entry 0 was evicted once size exceeded 256 -> re-querying it within TTL must stat again
    const fsMut = fs as unknown as { statSync: typeof fs.statSync };
    const origStat = fs.statSync;
    let statsOnEvicted = 0;
    let statsOnRecent = 0;
    fsMut.statSync = ((...args: Parameters<typeof fs.statSync>) => {
      const p = String(args[0]);
      if (p.includes('t-0')) statsOnEvicted += 1;
      if (p.includes('t-259')) statsOnRecent += 1;
      return origStat(...args);
    }) as typeof fs.statSync;
    try {
      recommendToolsForQuery('alpha', [{ tool_id: 'tool-259', description: 'alpha', rootDir: dirs[259]! }], [], 1, {
        cacheTtlMs: 60_000,
        nowMs: 1500,
      });
      recommendToolsForQuery('alpha', [{ tool_id: 'tool-0', description: 'alpha', rootDir: dirs[0]! }], [], 1, {
        cacheTtlMs: 60_000,
        nowMs: 1500,
      });
      assert.equal(statsOnRecent, 0);
      assert.ok(statsOnEvicted >= 1);
    } finally {
      fsMut.statSync = origStat;
    }
  });
});

describe('EXT-007: short CJK scan gating and high-confidence tail cliff cutoff', () => {
  it('skips instr() full-table scan on 2-char CJK FTS hits while still recalling 1-char CJK substrings', async () => {
    const palaceRoot = createMinimalPalace();
    writeCard(palaceRoot, '80-Domains/fan-guide.md', {
      id: 'fan-guide',
      title: '风扇调速曲线',
      summary: '风扇占空比与温升记录。',
      tags: ['风扇'],
      body: '风扇低载区间采用滞回控制策略。',
    });
    writeCard(palaceRoot, '80-Domains/cell-guide.md', {
      id: 'cell-guide',
      title: '电芯浮充参数',
      summary: '电芯常温补偿斜率。',
      tags: ['电芯'],
      body: '电芯串并联均衡控制。',
    });

    const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
    try {
      await engine.sync({ fullScan: true });
      const preparedSql: string[] = [];
      const origPrepare = engine.db.sqlite.prepare.bind(engine.db.sqlite);
      engine.db.sqlite.prepare = ((sql: string) => {
        preparedSql.push(sql);
        return origPrepare(sql);
      }) as typeof engine.db.sqlite.prepare;

      // 2-char CJK queries hit docs_fts_u61 bigrams directly -> ZERO instr() scans
      const fanRes = await engine.search({ level: 'L1', query: '风扇', limit: 10 });
      assert.equal(fanRes.results[0]?.['doc_key'], 'ring0:fan-guide');
      const cellRes = await engine.search({ level: 'L1', query: '电芯', limit: 10 });
      assert.equal(cellRes.results[0]?.['doc_key'], 'ring0:cell-guide');
      assert.equal(
        preparedSql.some((s) => s.includes('instr(')),
        false,
        '2-char CJK FTS hits must not execute instr() full-table scans'
      );

      // Genuine 1-char CJK substring still falls back to instr() and recalls '风扇' doc
      preparedSql.length = 0;
      const oneChar = await engine.search({ level: 'L1', query: '扇', limit: 10 });
      assert.ok(oneChar.results.some((r) => r['doc_key'] === 'ring0:fan-guide'));
      assert.equal(
        preparedSql.some((s) => s.includes('instr(')),
        true,
        '1-char CJK query must fall back to targeted instr() scan'
      );
    } finally {
      engine.close();
    }
  });

  it('prunes weak tail noise on high-confidence Top-1 while preserving high-base superseded/ring-3/bilingual docs and empty-query browse', async () => {
    // Unit-level cutoff invariant check
    const cut = pruneHighConfidenceTail([
      { doc: 'gold-active', score: 1.0, base: 0.94, lexScore: 0 },
      { doc: 'gold-superseded', score: 0.18, base: 0.9, lexScore: 0 },
      { doc: 'gold-ring3', score: 0.61, base: 0.85, lexScore: 0 },
      { doc: 'strong-bilingual', score: 0.35, base: 0.35, lexScore: 1.0 },
      { doc: 'bilingual-090', score: 0.315, base: 0.315, lexScore: 0.9 },
      { doc: 'weak-tail-noise', score: 0.24, base: 0.24, lexScore: 0 },
      { doc: 'weak-lex-noise', score: 0.18, base: 0.18, lexScore: 0.5 },
    ]);
    assert.deepEqual(
      cut.map((x) => x.doc),
      ['gold-active', 'gold-superseded', 'gold-ring3', 'strong-bilingual', 'bilingual-090']
    );

    // End-to-end search check: high-confidence Top-1 prunes tangential noise but preserves superseded & empty browse
    const palaceRoot = createMinimalPalace();
    writeCard(palaceRoot, '80-Domains/zephyr-v2.md', {
      id: 'zephyr-v2',
      title: 'Zephyr Resonator Protocol v2',
      summary: 'Zephyr resonator calibration protocol and thermal lock sequence.',
      tags: ['zephyr', 'resonator', 'protocol'],
      body: 'Primary zephyr resonator protocol specification with full calibration table.',
    });
    writeCard(palaceRoot, '80-Domains/zephyr-v1.md', {
      id: 'zephyr-v1',
      status: 'superseded',
      title: 'Zephyr Resonator Protocol v1',
      summary: 'Superseded zephyr resonator calibration protocol baseline.',
      tags: ['zephyr', 'resonator', 'protocol'],
      body: 'Legacy zephyr resonator protocol steps superseded by v2.',
    });
    writeCard(palaceRoot, '80-Domains/noise-mention.md', {
      id: 'noise-mention',
      title: 'General Chassis Inventory',
      summary: 'Enclosure fastener checklist and shipping label rules.',
      tags: ['chassis', 'shipping'],
      body: 'Pack mounting rails and washers. One footnote mentions zephyr once; ignore protocol.',
    });

    const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
    try {
      await engine.sync({ fullScan: true });
      const res = await engine.search({ level: 'L1', query: 'zephyr resonator protocol', limit: 10 });
      const keys = res.results.map((r) => String(r['doc_key']));
      assert.equal(keys[0], 'ring0:zephyr-v2');
      assert.ok(keys.includes('ring0:zephyr-v1'), 'high-base superseded card must be preserved');
      assert.equal(keys.includes('ring0:noise-mention'), false, 'weak tangential tail card must be pruned');

      // Empty-query browse must stay untouched
      const browse = await engine.search({ level: 'L1', limit: 10 });
      assert.equal(browse.results.length, 3);
    } finally {
      engine.close();
    }
  });
});

describe('DEF-039: compound identifier single-subword false-positive elimination', () => {
  it('blocks single-subword false positives for camelCase/snake_case while recalling multi-part co-occurrence and non-compound queries', async () => {
    const palaceRoot = createMinimalPalace();
    writeCard(palaceRoot, '80-Domains/valve-only.md', {
      id: 'valve-only',
      title: 'Check Valve Maintenance',
      summary: 'Routine brass valve spring inspection schedule.',
      tags: ['valve'],
      body: 'Replace worn valve seals during annual outage.',
    });
    writeCard(palaceRoot, '80-Domains/watchdog-parts.md', {
      id: 'watchdog-parts',
      title: 'Controller Recovery Sequence',
      summary: 'Ensure hardware watchdog guards deterministic firmware boot.',
      tags: ['watchdog', 'firmware'],
      body: 'Verify firmware image hash before the watchdog enables normal run state.',
    });
    writeCard(palaceRoot, '80-Domains/watchdog-zh.md', {
      id: 'watchdog-zh',
      title: '看门狗异常固件流程',
      summary: '看门狗超时触发固件恢复与快照落盘。',
      tags: ['看门狗', '固件'],
      body: '核查看门狗喂狗窗口与固件引导校验寄存器。',
    });
    writeCard(palaceRoot, '80-Domains/hyperion-valve.md', {
      id: 'hyperion-valve',
      title: 'Hyperion Intake Valve Actuator',
      summary: 'Control law for hyperion intake valve opening ramp.',
      tags: ['hyperion', 'valve'],
      body: 'Monitor hyperion pressure differential across the intake valve.',
    });
    writeCard(palaceRoot, '80-Domains/telemetry-note.md', {
      id: 'telemetry-note',
      title: 'Telemetry Stream Format',
      summary: 'Structured telemetry frame layout and 故障 diagnostics.',
      tags: ['telemetry', '故障'],
      body: 'Emit compact telemetry packets on every 故障 event.',
    });

    const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
    try {
      await engine.sync({ fullScan: true });

      // 1. Single-subword compound queries (including short subwords & single-char affixes) must NOT false-positive on valve-only doc
      for (const query of [
        'hyperionWarpValve', 'bogusValve', 'hyperion_warp_valve', 'bogus_valve',
        'ioValve', 'acValve', 'on_valve', 'in_valve', 'ringValve',
        'cValve', 'm_valve', 'g_valve', 'valveX',
      ]) {
        const res = await engine.search({ level: 'L1', query, limit: 10 });
        const keys = res.results.map((r) => String(r['doc_key']));
        assert.equal(keys.includes('ring0:valve-only'), false, `"${query}" must not match valve-only`);
      }

      // 2. 2-part bogus compounds return 0 hits globally when only 1 part exists
      for (const query of ['bogusValve', 'bogus_valve', 'phantomNebulaValve', 'phantom_nebula_valve']) {
        const res = await engine.search({ level: 'L1', query, limit: 10 });
        assert.equal(res.results.length, 0, `"${query}" must return 0 hits`);
      }

      // 3. 2/3 co-occurrence ('hyperion' + 'valve') DOES match hyperionWarpValve / hyperion_warp_valve
      for (const query of ['hyperionWarpValve', 'hyperion_warp_valve']) {
        const res = await engine.search({ level: 'L1', query, limit: 10 });
        assert.deepEqual(
          res.results.map((r) => String(r['doc_key'])),
          ['ring0:hyperion-valve']
        );
      }

      // 4. 2/2 co-occurrence ('watchdog' + 'firmware', and Chinese synonyms) matches watchdogFirmware & watchdog_firmware
      for (const query of ['watchdogFirmware', 'watchdog_firmware']) {
        const res = await engine.search({ level: 'L1', query, limit: 10 });
        const keys = res.results.map((r) => String(r['doc_key']));
        assert.ok(keys.includes('ring0:watchdog-parts'), `"${query}" must match watchdog-parts`);
        assert.ok(keys.includes('ring0:watchdog-zh'), `"${query}" must match bilingual watchdog-zh`);
      }

      // 5. Single non-compound word queries remain completely unaffected
      const valveRes = await engine.search({ level: 'L1', query: 'valve', limit: 10 });
      assert.ok(valveRes.results.some((r) => r['doc_key'] === 'ring0:valve-only'));
      const telRes = await engine.search({ level: 'L1', query: 'telemetry', limit: 10 });
      assert.ok(telRes.results.some((r) => r['doc_key'] === 'ring0:telemetry-note'));
      const faultRes = await engine.search({ level: 'L1', query: '故障', limit: 10 });
      assert.ok(faultRes.results.some((r) => r['doc_key'] === 'ring0:telemetry-note'));
    } finally {
      engine.close();
    }
  });
});

describe('BUG-002: physical micro-tool deduplication across mount-qualified and bare aliases', () => {
  it('deduplicates bare and qualified aliases sharing the same rootDir (without mount_id) into 1 slot while keeping distinct rootDirs separate', () => {
    const rootA = mkTmp('pcos-tool-phys-a-');
    const rootB = mkTmp('pcos-tool-phys-b-');
    const rootOther1 = mkTmp('pcos-tool-other-1-');
    const rootOther2 = mkTmp('pcos-tool-other-2-');

    // 1. Same rootDir, no mount_id: whether bare or qualified comes first, occupies 1 slot and prefers qualified/higher-score hit
    const qualifiedEntry = {
      tool_id: 'pack-a/analog-calc',
      description: 'Analog filter impedance calculator',
      rootDir: rootA,
    };
    const bareEntry = {
      tool_id: 'analog-calc',
      description: 'Analog filter impedance calculator',
      rootDir: rootA,
    };
    const filler1 = { tool_id: 'pack-c/filter-plot', description: 'Analog filter bode plot', rootDir: rootOther1 };
    const filler2 = { tool_id: 'pack-d/filter-sim', description: 'Analog filter step response', rootDir: rootOther2 };

    for (const ordered of [
      [qualifiedEntry, bareEntry, filler1, filler2],
      [bareEntry, qualifiedEntry, filler1, filler2],
    ]) {
      const hits = recommendToolsForQuery('analog filter', ordered, [], 3);
      assert.equal(hits.length, 3, 'duplicate alias must not consume a second slot');
      assert.equal(
        hits.filter((h) => h.tool_id.endsWith('analog-calc')).length,
        1,
        'same physical tool must occupy at most 1 slot'
      );
      assert.equal(hits[0]?.tool_id, 'pack-a/analog-calc', 'must prefer mount-qualified ID on tie or higher score');
    }

    // 2. Bare alias appears first and misses mount token in query -> qualified entry still wins and is not dropped
    const mountQueryHits = recommendToolsForQuery('pack-a impedance', [bareEntry, qualifiedEntry], [], 3);
    assert.deepEqual(
      mountQueryHits.map((h) => h.tool_id),
      ['pack-a/analog-calc']
    );

    // 3. Different rootDirs with identical bare name ('calc') remain independent physical tools
    const distinctHits = recommendToolsForQuery(
      'voltage calc',
      [
        { tool_id: 'pack-a/calc', description: 'Voltage divider calc for pack A', rootDir: rootA },
        { tool_id: 'calc', description: 'Voltage divider calc for pack A', rootDir: rootA },
        { tool_id: 'pack-b/calc', description: 'Voltage divider calc for pack B', rootDir: rootB },
      ],
      [],
      3
    );
    assert.deepEqual(
      distinctHits.map((h) => h.tool_id),
      ['pack-a/calc', 'pack-b/calc']
    );
  });
});
