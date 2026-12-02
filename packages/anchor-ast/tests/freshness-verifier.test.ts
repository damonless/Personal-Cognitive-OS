import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
  FreshnessCache,
  computeAstHash,
  extractSymbolFingerprint,
  formatFreshnessWarningBanner,
  hasVerifiableCodeAnchors,
  toCodeAnchor,
  verifyCardFreshness,
  verifyCardFreshnessAsync,
  verifyCodeAnchors,
} from '@pcos/anchor-ast';
import { validateMcpToolOutput, type CodeAnchor } from '@pcos/contracts';

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-freshness-test-'));
  return Promise.resolve(fn(dir)).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('signature and body drift detected as stale across TS, C, Python, and Rust', async () => {
  await withTempDir(async (dir) => {
    const tsFile = path.join(dir, 'src', 'calc.ts');
    const cFile = path.join(dir, 'fw', 'ocp.c');
    const pyFile = path.join(dir, 'py', 'model.py');
    const rsFile = path.join(dir, 'rs', 'engine.rs');
    fs.mkdirSync(path.dirname(tsFile), { recursive: true });
    fs.mkdirSync(path.dirname(cFile), { recursive: true });
    fs.mkdirSync(path.dirname(pyFile), { recursive: true });
    fs.mkdirSync(path.dirname(rsFile), { recursive: true });

    fs.writeFileSync(tsFile, 'export function computeTax(amount: number): number {\n  return amount * 0.1;\n}\n', 'utf8');
    fs.writeFileSync(cFile, 'uint16_t checkOcp(uint16_t current) {\n  return current > 100;\n}\n', 'utf8');
    fs.writeFileSync(pyFile, 'def scale_value(x: int) -> int:\n    return x * 2\n', 'utf8');
    fs.writeFileSync(rsFile, 'pub fn clamp_limit(v: i32) -> i32 {\n    v.max(0)\n}\n', 'utf8');

    const fpTs = extractSymbolFingerprint(dir, 'src/calc.ts#computeTax');
    const fpC = extractSymbolFingerprint(dir, 'fw/ocp.c#checkOcp');
    const fpPy = extractSymbolFingerprint(dir, 'py/model.py#scale_value');
    const fpRs = extractSymbolFingerprint(dir, 'rs/engine.rs#clamp_limit');
    assert.ok(fpTs && fpC && fpPy && fpRs);

    const anchors: CodeAnchor[] = [
      toCodeAnchor('app', fpTs),
      toCodeAnchor('app', fpC),
      toCodeAnchor('app', fpPy),
      toCodeAnchor('app', fpRs),
    ];

    fs.writeFileSync(tsFile, 'export function computeTax(amount: number, rate: number): number {\n  return amount * rate;\n}\n', 'utf8');
    fs.writeFileSync(cFile, 'uint32_t checkOcp(uint32_t current) {\n  return current > 100;\n}\n', 'utf8');
    fs.writeFileSync(pyFile, 'def scale_value(x: int, factor: int = 2) -> int:\n    return x * factor\n', 'utf8');
    fs.writeFileSync(rsFile, 'pub fn clamp_limit(v: i64) -> i64 {\n    v.max(1)\n}\n', 'utf8');

    const cache = new FreshnessCache();
    const syncReport = verifyCardFreshness({ doc_key: 'ring0:mem-drift', code_anchors: anchors }, { defaultRepoRoot: dir }, cache);
    const asyncReport = await verifyCardFreshnessAsync({ doc_key: 'ring0:mem-drift', code_anchors: anchors }, { defaultRepoRoot: dir }, new FreshnessCache());

    for (const report of [syncReport, asyncReport]) {
      assert.equal(report.skipped_non_code, false);
      assert.equal(report.overall_status, 'stale');
      assert.equal(report.has_drift, true);
      assert.equal(report.stale_warnings.length, 4);
      assert.ok(report.checks.every((c) => c.freshness.status === 'stale'));
      assert.ok(formatFreshnessWarningBanner(report)?.includes('[AST Freshness Warning]'));
    }
  });
});

test('comment edits inside functions do not trigger false-positive stale warnings', async () => {
  await withTempDir((dir) => {
    const tsFile = path.join(dir, 'src', 'svc.ts');
    const cFile = path.join(dir, 'fw', 'drv.c');
    const pyFile = path.join(dir, 'py', 'job.py');
    const rsFile = path.join(dir, 'rs', 'lib.rs');
    for (const f of [tsFile, cFile, pyFile, rsFile]) fs.mkdirSync(path.dirname(f), { recursive: true });

    fs.writeFileSync(tsFile, 'export function runSvc(x: number): number {\n  // initial\n  return x + 1;\n}\n', 'utf8');
    fs.writeFileSync(cFile, 'void initDrv(void) {\n  /* v1\n     v1b */\n  reg = 1;\n}\n', 'utf8');
    fs.writeFileSync(pyFile, 'def run_job(n: int) -> int:\n    # step 1\n    return n + 1\n', 'utf8');
    fs.writeFileSync(rsFile, 'pub fn tick(v: u32) -> u32 {\n    /* outer */\n    v + 1\n}\n', 'utf8');

    const anchors = ['src/svc.ts#runSvc', 'fw/drv.c#initDrv', 'py/job.py#run_job', 'rs/lib.rs#tick'].map((spec) => {
      const fp = extractSymbolFingerprint(dir, spec);
      assert.ok(fp);
      return toCodeAnchor('repo', fp);
    });

    fs.writeFileSync(tsFile, 'export function runSvc(x: number): number {\n  /** JSDoc updated */\n  return x + 1;\n}\n', 'utf8');
    fs.writeFileSync(cFile, 'void initDrv(void) {\n  // continued comment \\\n  still comment\n  reg = 1;\n}\n', 'utf8');
    fs.writeFileSync(pyFile, 'def run_job(n: int) -> int:\n    """Updated docstring."""\n    return n + 1\n', 'utf8');
    fs.writeFileSync(rsFile, 'pub fn tick(v: u32) -> u32 {\n    /* nested /* comment */ ok */\n    v + 1\n}\n', 'utf8');

    const report = verifyCodeAnchors(anchors, { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(report.overall_status, 'fresh');
    assert.equal(report.has_drift, false);
    assert.equal(report.stale_warnings.length, 0);
    assert.equal(formatFreshnessWarningBanner(report), null);
  });
});

test('line shifts produce moved status and reanchor_candidates without stale drift', async () => {
  await withTempDir((dir) => {
    const tsFile = path.join(dir, 'src', 'moved.ts');
    fs.mkdirSync(path.dirname(tsFile), { recursive: true });
    fs.writeFileSync(tsFile, 'export function alpha(): number {\n  return 42;\n}\n', 'utf8');

    const fp = extractSymbolFingerprint(dir, 'src/moved.ts#alpha');
    assert.ok(fp);
    const anchor = toCodeAnchor('repo', fp);

    fs.writeFileSync(tsFile, '// line 1\n// line 2\n// line 3\nexport function alpha(): number {\n  return 42;\n}\n', 'utf8');
    const report = verifyCodeAnchors([anchor], { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(report.overall_status, 'moved');
    assert.equal(report.has_drift, false);
    assert.equal(report.anchor_freshness[0]?.status, 'moved');
    assert.equal(report.anchor_freshness[0]?.line_start, 4);
    assert.equal(report.anchor_freshness[0]?.line_end, 6);
    assert.equal(report.reanchor_candidates.length, 1);
    assert.equal(report.reanchor_candidates[0]?.updated.line_start, 4);
  });
});

test('cross-repo relative paths, barrel resolution, path escape guard, and missing states', async () => {
  await withTempDir((dir) => {
    const fwRepo = path.join(dir, 'fw');
    const libRepo = path.join(dir, 'lib');
    fs.mkdirSync(path.join(fwRepo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(libRepo, 'src'), { recursive: true });

    fs.writeFileSync(path.join(fwRepo, 'src', 'ctrl.c'), 'void ctrlStep(void) {\n  x = 1;\n}\n', 'utf8');
    fs.writeFileSync(path.join(libRepo, 'src', 'impl.ts'), 'export function helperFn(): number {\n  return 7;\n}\n', 'utf8');
    fs.writeFileSync(path.join(libRepo, 'src', 'index.ts'), "export { helperFn } from './impl.js';\n", 'utf8');

    const fwHash = computeAstHash('void ctrlStep(void) {\n  x = 1;\n}', '.c');
    const libHash = computeAstHash('export function helperFn(): number {\n  return 7;\n}', '.ts');

    const anchors: CodeAnchor[] = [
      { repo_id: 'fw', file: '.\\src\\ctrl.c', symbol: 'ctrlStep', signature_hash: fwHash, line_start: 1, line_end: 3 },
      { repo_id: 'lib', file: './src/index.ts', symbol: 'helperFn', signature_hash: libHash },
      { repo_id: 'fw', file: '../lib/src/impl.ts', symbol: 'helperFn' },
      { repo_id: 'unknown', file: 'src/ctrl.c', symbol: 'ctrlStep' },
      { repo_id: 'fw', file: 'src/missing.c', symbol: 'none' },
      { repo_id: 'fw', file: 'src/ctrl.c', symbol: 'deletedFn' },
    ];

    const report = verifyCodeAnchors(
      anchors,
      { baseDir: dir, repoRoots: { fw: 'fw', lib: './lib' } },
      new FreshnessCache()
    );

    assert.equal(report.checks[0]?.freshness.status, 'fresh');
    assert.equal(report.checks[1]?.freshness.status, 'moved');
    assert.equal(report.checks[1]?.freshness.file, 'src/impl.ts');
    assert.equal(report.checks[2]?.freshness.status, 'missing_file');
    assert.equal(report.checks[2]?.path_escaped, true);
    assert.equal(report.checks[3]?.freshness.status, 'missing_file');
    assert.equal(report.checks[4]?.freshness.status, 'missing_file');
    assert.equal(report.checks[5]?.freshness.status, 'missing_symbol');

    const inspectPayload = {
      doc_key: 'ring0:mem-cross-repo',
      rel_path: '70-Projects/mem-cross-repo.md',
      sha256: 'a'.repeat(64),
      token_estimate: 120,
      content: '# Cross repo check',
      anchor_freshness: report.anchor_freshness,
    };
    const schemaRes = validateMcpToolOutput('pcos_inspect', inspectPayload);
    assert.equal(schemaRes.ok, true, schemaRes.ok ? '' : JSON.stringify(schemaRes.issues));
  });
});

test('non-code cards skip AST verification with zero cache or fs overhead', async () => {
  const cache = new FreshnessCache();
  assert.equal(hasVerifiableCodeAnchors({ code_anchors: [] }), false);
  assert.equal(hasVerifiableCodeAnchors({ frontmatter: { id: 'pref-1' } }), false);

  const reportSync = verifyCardFreshness(
    { doc_key: 'ring0:pref-1', code_anchors: [] },
    { defaultRepoRoot: 'Z:\\non-existent-path-should-never-be-read' },
    cache
  );
  const reportAsync = await verifyCardFreshnessAsync(
    { frontmatter: { id: 'ring0:pref-2' } },
    { defaultRepoRoot: 'Z:\\non-existent-path-should-never-be-read' },
    cache
  );

  for (const r of [reportSync, reportAsync]) {
    assert.equal(r.skipped_non_code, true);
    assert.equal(r.overall_status, 'fresh');
    assert.equal(r.has_drift, false);
    assert.equal(r.anchor_freshness.length, 0);
  }
  const stats = cache.stats();
  assert.equal(stats.fileHits + stats.fileMisses + stats.symbolHits + stats.symbolMisses, 0);
});
