import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_BENCHMARK_SEED = 20261202;

const RING0_ZONES = [
  '00-Index',
  '05-Inbox',
  '05-Inbox/incoming',
  '10-Self',
  '20-Strategy',
  '30-Product',
  '40-Architecture',
  '50-Research',
  '60-Learning',
  '70-Projects',
  '80-Domains',
  '90-Capabilities',
  '99-Archive',
];

const RING0_CONTENT_ZONES = [
  '30-Product',
  '40-Architecture',
  '50-Research',
  '60-Learning',
  '70-Projects',
  '80-Domains',
  '90-Capabilities',
];

const NEEDLE_DOCS = [
  { id: 'needle-cjk2-vendor-beta', title: '供应商乙蓄电池选型笔记', summary: '供应商乙 12V 蓄电池浮充参数与温度补偿记录。', tags: ['battery', '供应商乙'], body: '供应商乙蓄电池在备电系统中的均充与浮充曲线测试记录。' },
  { id: 'needle-cjk2-fan', title: '风扇调速曲线校验', summary: '风扇 PWM 占空比与温升闭环控制基准。', tags: ['thermal', '风扇'], body: '风扇在不同负载率下的噪声与风量实测记录。' },
  { id: 'needle-cjk2-bus', title: '母线稳压阈值说明', summary: '直流母线过压与欠压保护阈值标定记录。', tags: ['power', '母线'], body: '母线电压采样滤波时间常数与软启动斜率说明。' },
  { id: 'needle-cjk3-sps', title: '辅源激活时序分析', summary: '辅源激活瞬间浪涌电流与欠压锁定排查。', tags: ['sps', '辅源激活'], body: '辅源激活阶段控制芯片供电建立时序与示波器波形核验。' },
  { id: 'needle-cjk3-cap', title: '母线电容寿命评估', summary: '母线电容纹波电流与 ESR 温升加速寿命模型。', tags: ['capacitor', '母线电容'], body: '母线电容并联均流与电解液干涸降额曲线。' },
  { id: 'needle-cjk3-therm', title: '热管理风道仿真', summary: '高功率密度机箱热管理风道与散热器优化。', tags: ['thermal', '热管理'], body: '热管理传感器布局与降额保护点校准。' },
  { id: 'needle-sym-cbus', title: 'Fault-01 cBusSoftFault Root Cause', summary: 'Diagnose cBusSoftFault trigger during soft-start ramp.', tags: ['fault', 'cBusSoftFault'], body: 'Verify ADC offset before clearing cBusSoftFault state flag.' },
  { id: 'needle-sym-lcd70', title: 'LCD-70 Alarm Handling Guide', summary: 'Recover LCD-70 battery SPS alarm under cold start.', tags: ['alarm', 'LCD-70'], body: 'Check auxiliary supply rail when LCD-70 persists past 500ms.' },
  { id: 'needle-sym-sync', title: 'SyncEngineController State Machine', summary: 'Deterministic transition table for SyncEngineController.', tags: ['architecture', 'SyncEngineController'], body: 'SyncEngineController guards incremental WAL flush and dirty queue.' },
  { id: 'needle-lex-timeout', title: 'Timeout and Anti-Drift Guardrails', summary: 'Enforce timeout budgets and 防漂移 limits in sandbox execution.', tags: ['timeout', '防漂移'], body: 'Bounded timeout prevents orphan process trees and context drift.' },
  { id: 'needle-lex-cache', title: 'Cache Invalidation Strategy', summary: 'Lazy stat cache and 缓存一致性 validation rules.', tags: ['cache', '缓存'], body: 'Invalidate directory cache immediately when mtime diverges.' },
];

export function createSeededRng(seed = DEFAULT_BENCHMARK_SEED) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPalaceYaml() {
  return [
    'schema_version: 1',
    'palace_id: pcos-bench-10k',
    'owner_ring: ring-0',
    'asset_policy:',
    '  employer_allowed_schemes:',
    '    - local',
    '    - feishu',
    '  personal_allowed_schemes:',
    '    - local',
    '    - feishu',
    '    - gdrive',
    '  public_allowed_schemes:',
    '    - local',
    '    - feishu',
    '    - gdrive',
    '  max_git_file_bytes: 2097152',
    '  federated_search_backends: []',
    'mounts:',
    '  - id: ring2-employer',
    '    ring: ring-2',
    '    mode: ro',
    '    enabled: true',
    '    local_binding_key: ring2_employer_path',
    '    visibility: employer',
    '  - id: ring2-personal',
    '    ring: ring-2',
    '    mode: ro',
    '    enabled: true',
    '    local_binding_key: ring2_personal_path',
    '    visibility: personal',
    '    schema_adapter_ref: legacy-kb-v1',
    'schema_adapters:',
    '  legacy-kb-v1:',
    '    id_field: id',
    '    type_field: type',
    '    type_default: domain',
    '    preserve_raw_type_in_ext: true',
    '    title_fallback: h1_or_filename',
    '    status_field: status',
    '    status_default: active',
    '    updated_fallback: file_mtime',
    '    summary_fallback: first_paragraph_120',
    '    tags_field: tags',
    '    editable_field: editable',
    '    editable_default: human-owned',
    '    ext_namespace: ext.embedded_power',
    'indexing:',
    '  auto_hydrate_human_notes: true',
    '  strict_validate_agent_writes: true',
    '  trash_retention_days: 30',
    '  decay_audit_days: 180',
    '  lazy_sync_budget_ms: 5',
    '',
  ].join('\n');
}

function buildLocalYaml(employerDir, personalDir, hostGeminiPath) {
  const esc = (p) => p.replace(/\\/g, '\\\\');
  return [
    'schema_version: 1',
    'machine_id: bench-machine',
    'bindings:',
    `  ring2_employer_path: "${esc(employerDir)}"`,
    `  ring2_personal_path: "${esc(personalDir)}"`,
    'host_targets:',
    `  antigravity: "${esc(hostGeminiPath)}"`,
    '',
  ].join('\n');
}

function makeStructuredDoc(index, totalDocs, rng, visibility = 'personal', status = 'active') {
  const id = `bench-doc-${String(index).padStart(5, '0')}`;
  const l1 = `ring0:bench-doc-${String((index + 1) % totalDocs).padStart(5, '0')}`;
  const l2 = `ring0:bench-doc-${String((index + 7) % totalDocs).padStart(5, '0')}`;
  const l3 = `ring0:bench-doc-${String((index + 13) % totalDocs).padStart(5, '0')}`;
  const c1 = `ring0:bench-doc-${String((index + 29) % totalDocs).padStart(5, '0')}`;
  const day = String(1 + (index % 28)).padStart(2, '0');
  const topic = Math.floor(rng() * 100);
  return [
    '---',
    `id: ${id}`,
    'type: domain',
    `title: Synthetic Knowledge Card ${index} Topic ${topic}`,
    `status: ${status}`,
    `visibility: ${visibility}`,
    'editable: human-owned',
    `updated: 2026-11-${day}`,
    `summary: Deterministic benchmark card ${index} covering incremental indexing and FTS5 retrieval.`,
    `tags: [bench, topic-${topic}, ring-test]`,
    `links: [${l1}, ${l2}, ${l3}]`,
    `caused_by: [${c1}]`,
    '---',
    `# Synthetic Knowledge Card ${index}`,
    '',
    '## Context',
    `Deterministic corpus paragraph ${index} for topic-${topic} validation and graph traversal.`,
    '',
    '## Notes',
    `Cross-reference [[${l1}]] and [[${c1}]] with camelCaseToken${index % 50}.`,
    '',
  ].join('\n');
}

function makeHandwrittenDoc(index) {
  return [
    `# Handwritten Field Note ${index}`,
    '',
    `Unstructured engineer note ${index} verifying zero-friction Auto-Hydration on cold rebuild.`,
    '',
  ].join('\n');
}

export function generateSyntheticPalace(baseDir, opts = {}) {
  const docCount = opts.docCount ?? 10000;
  const seed = opts.seed ?? DEFAULT_BENCHMARK_SEED;
  const rng = createSeededRng(seed);

  const palaceRoot = path.join(baseDir, 'palace');
  const employerDir = path.join(baseDir, 'ring2-employer');
  const personalDir = path.join(baseDir, 'ring2-personal');
  const hostGeminiPath = path.join(baseDir, 'host-antigravity', 'GEMINI.md');

  for (const zone of RING0_ZONES) fs.mkdirSync(path.join(palaceRoot, zone), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '.pcos'), { recursive: true });
  fs.mkdirSync(employerDir, { recursive: true });
  fs.mkdirSync(personalDir, { recursive: true });
  fs.mkdirSync(path.dirname(hostGeminiPath), { recursive: true });

  fs.writeFileSync(path.join(palaceRoot, 'palace.yaml'), buildPalaceYaml(), 'utf8');
  fs.writeFileSync(
    path.join(palaceRoot, '.pcos', 'local.yaml'),
    buildLocalYaml(employerDir, personalDir, hostGeminiPath),
    'utf8'
  );
  fs.writeFileSync(hostGeminiPath, '# Antigravity Benchmark Target\n', 'utf8');

  const prefPath = path.join(palaceRoot, '10-Self', 'pref-bench-style.md');
  fs.writeFileSync(
    prefPath,
    [
      '---',
      'id: pref-bench-style',
      'type: preference',
      'title: Benchmark Output Style',
      'status: active',
      'visibility: personal',
      'editable: agent-managed',
      'policy_level: default-preference',
      'updated: 2026-12-02',
      'summary: Keep benchmark responses concise and deterministic.',
      'tags: [preference, bench]',
      '---',
      '# Benchmark Output Style',
      '',
      'Always keep benchmark outputs deterministic and concise.',
      '',
    ].join('\n'),
    'utf8'
  );

  for (const n of NEEDLE_DOCS) {
    fs.writeFileSync(
      path.join(palaceRoot, '80-Domains', `${n.id}.md`),
      [
        '---',
        `id: ${n.id}`,
        'type: domain',
        `title: ${n.title}`,
        'status: active',
        'visibility: personal',
        'editable: human-owned',
        'updated: 2026-12-02',
        `summary: ${n.summary}`,
        `tags: [${n.tags.join(', ')}]`,
        '---',
        `# ${n.title}`,
        '',
        n.body,
        '',
      ].join('\n'),
      'utf8'
    );
  }

  const fixedCount = 1 + NEEDLE_DOCS.length;
  const remaining = Math.max(0, docCount - fixedCount);
  const employerTarget = Math.floor(docCount * 0.1);
  const personalTarget = Math.floor(docCount * 0.1);
  let hydratedCount = 0;

  for (let i = 0; i < remaining; i += 1) {
    const isHydrated = i % 10 === 9;
    if (isHydrated) hydratedCount += 1;

    if (i < employerTarget) {
      const content = isHydrated
        ? makeHandwrittenDoc(i)
        : makeStructuredDoc(i, docCount, rng, 'employer', 'active');
      fs.writeFileSync(path.join(employerDir, `emp-${i}.md`), content, 'utf8');
    } else if (i < employerTarget + personalTarget) {
      const content = isHydrated
        ? makeHandwrittenDoc(i)
        : makeStructuredDoc(i, docCount, rng, 'personal', 'active');
      fs.writeFileSync(path.join(personalDir, `employer-kb-${i}.md`), content, 'utf8');
    } else {
      const zone = RING0_CONTENT_ZONES[i % RING0_CONTENT_ZONES.length];
      const content = isHydrated
        ? makeHandwrittenDoc(i)
        : makeStructuredDoc(i, docCount, rng, 'personal', i % 7 === 0 ? 'draft' : 'active');
      fs.writeFileSync(path.join(palaceRoot, zone, `doc-${i}.md`), content, 'utf8');
    }
  }

  const targetEditRelPath = path.join('70-Projects', 'live-edit-target.md');
  const firstBenchFile = path.join(palaceRoot, '70-Projects', 'doc-edit-anchor.md');
  if (!fs.existsSync(path.join(palaceRoot, targetEditRelPath))) {
    const existingProjFiles = fs.readdirSync(path.join(palaceRoot, '70-Projects'));
    const chosen = existingProjFiles.find((f) => f.startsWith('doc-'));
    const editRel = chosen ? path.join('70-Projects', chosen) : path.relative(palaceRoot, firstBenchFile);
    if (!chosen) fs.writeFileSync(firstBenchFile, makeHandwrittenDoc(99999), 'utf8');
    return {
      palaceRoot,
      hostGeminiPath,
      targetEditRelPath: editRel,
      expectedDocs: chosen ? docCount : docCount + 1,
      expectedHydratedMin: Math.floor(hydratedCount * 0.9),
      expectedEdgesMin: docCount >= 10000 ? 30000 : Math.floor(remaining * 2),
    };
  }
  return {
    palaceRoot,
    hostGeminiPath,
    targetEditRelPath,
    expectedDocs: docCount,
    expectedHydratedMin: Math.floor(hydratedCount * 0.9),
    expectedEdgesMin: docCount >= 10000 ? 30000 : Math.floor(remaining * 2),
  };
}

export function generateSyntheticGitRepo(repoDir, opts = {}) {
  const commits = opts.commits ?? 305;
  const tags = opts.tags ?? 12;
  const scopes = ['contracts', 'palace', 'index', 'ast', 'gatekeeper', 'telemetry', 'exec', 'curator', 'host-sync', 'mcp', 'cli', 'kits', 'docs', 'tooling'];

  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'PCOS Bench'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'bench@pcos.local'], { cwd: repoDir, stdio: 'ignore' });

  const chunks = [];
  const baseTs = 1760000000;
  let mark = 1;
  const tagInterval = Math.max(1, Math.floor(commits / tags));
  let tagIdx = 1;

  for (let i = 1; i <= commits; i += 1) {
    const scope = scopes[i % scopes.length];
    const isTier2 = i % 3 === 0;
    const msgLines = isTier2
      ? [
          `feat(${scope}): implement deterministic step ${i}`,
          '',
          `Why: advance synthetic benchmark module ${i} under ${scope} boundary.`,
          '',
          `Decision: [bench-decision-${i}] adopt bounded O(1) slice for ${scope} step ${i}.`,
          ...(i % 6 === 0 ? [`Invariant: [bench-inv-${i}] maintain strict layer isolation in ${scope}.`] : []),
          ...(i > 12 && i % 12 === 0 ? [`Supersedes: [bench-decision-${i - 6}] replace earlier slice with step ${i}.`] : []),
          `Verify: synthetic benchmark commit ${i} verified.`,
        ]
      : [
          `fix(${scope}): tighten deterministic check ${i}`,
          '',
          `Why: resolve edge case ${i} in ${scope} validation.`,
          '',
          `Verify: unit vector ${i} passes.`,
        ];
    const msg = `${msgLines.join('\n')}\n`;
    const msgBytes = Buffer.byteLength(msg, 'utf8');
    const fileBody = `export const step${i} = ${i};\n`;
    const fileBytes = Buffer.byteLength(fileBody, 'utf8');
    const commitMark = mark++;

    chunks.push(`commit refs/heads/main\nmark :${commitMark}\nauthor PCOS Bench <bench@pcos.local> ${baseTs + i * 60} +0000\ncommitter PCOS Bench <bench@pcos.local> ${baseTs + i * 60} +0000\ndata ${msgBytes}\n${msg}`);
    chunks.push(`M 100644 inline src/step-${i % 20}.ts\ndata ${fileBytes}\n${fileBody}\n`);

    if (tagIdx <= tags && (i % tagInterval === 0 || i === commits)) {
      const tagMsg = `PCOS Benchmark Milestone v0.${tagIdx}.0\n\nArchitecture: synthetic 11-package benchmark snapshot ${tagIdx}\nKey-Shifts: [bench-tag-${tagIdx}] verified ${i} commits\nActive-Invariants: [600-line-ceiling], [physical-db-isolation]\n`;
      const tagBytes = Buffer.byteLength(tagMsg, 'utf8');
      chunks.push(`tag v0.${tagIdx}.0\nfrom :${commitMark}\ntagger PCOS Bench <bench@pcos.local> ${baseTs + i * 60 + 1} +0000\ndata ${tagBytes}\n${tagMsg}\n`);
      tagIdx += 1;
    }
  }

  const res = spawnSync('git', ['fast-import', '--quiet'], {
    cwd: repoDir,
    input: chunks.join(''),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`git fast-import failed: ${res.stderr}`);
  }
  execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: repoDir, stdio: 'ignore' });
  return { commits, tags: tagIdx - 1 };
}
