import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { DEFAULT_LEXICON, compileLexiconConfig } from '@pcos/index-engine';

interface BucketReport {
  readonly name: string;
  readonly pass: boolean;
  readonly metrics: Readonly<Record<string, number>>;
  readonly failures: readonly unknown[];
}

interface RecallAccuracyReport {
  readonly corpus_version: string;
  readonly documents: number;
  readonly elapsed_ms: number;
  readonly anti_cheat_oov_checked: number;
  readonly pass: boolean;
  readonly buckets: {
    readonly in_lexicon: BucketReport;
    readonly oov_holdout: BucketReport;
    readonly unanswerable: BucketReport;
    readonly dual_path_superseded: BucketReport;
  };
}

interface RecallAccuracyModule {
  assertZeroLexiconOverlap(
    oovQueries: readonly ({ readonly id?: string; readonly query: string } | string)[],
    lexicon?: typeof DEFAULT_LEXICON
  ): void;
  runRecallAccuracyBenchmark(): Promise<RecallAccuracyReport>;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const RECALL_MODULE_URL = pathToFileURL(path.join(REPO_ROOT, 'benchmarks', 'lib', 'recall-accuracy.mjs')).href;
const RUNNER_SCRIPT = path.join(REPO_ROOT, 'benchmarks', 'run-sla-benchmarks.mjs');

async function loadRecallModule(): Promise<RecallAccuracyModule> {
  return (await import(RECALL_MODULE_URL)) as RecallAccuracyModule;
}

test('EXT-003 full recall accuracy benchmark passes all 4 buckets and thresholds', async () => {
  const { runRecallAccuracyBenchmark } = await loadRecallModule();
  const report = await runRecallAccuracyBenchmark();
  assert.equal(report.pass, true, `Recall benchmark failed: ${JSON.stringify(report.buckets, null, 2)}`);
  assert.ok(report.documents >= 80 && report.documents <= 140, `Unexpected corpus size: ${report.documents}`);
  assert.ok(report.anti_cheat_oov_checked >= 10, `Expected >=10 OOV queries checked, got ${report.anti_cheat_oov_checked}`);

  assert.equal(report.buckets.in_lexicon.pass, true);
  assert.equal(report.buckets.oov_holdout.pass, true);
  assert.equal(report.buckets.unanswerable.pass, true);
  assert.equal(report.buckets.unanswerable.metrics['false_positive_rate'], 0);
  assert.equal(report.buckets.dual_path_superseded.pass, true);
  assert.equal(report.buckets.dual_path_superseded.metrics['pass_rate'], 1);
  assert.equal(report.buckets.in_lexicon.metrics['budget_pressure_trimmed'], 1);
  assert.equal(report.buckets.oov_holdout.metrics['budget_pressure_trimmed'], 1);
});

test('EXT-003 assertZeroLexiconOverlap rejects CJK, English synonym, and inflected stem leaks', async () => {
  const { assertZeroLexiconOverlap } = await loadRecallModule();
  assert.throws(
    () => assertZeroLexiconOverlap([{ id: 'leak-cjk', query: '过流保护' }], DEFAULT_LEXICON),
    /OOV anti-cheat violation/
  );
  assert.throws(
    () => assertZeroLexiconOverlap([{ id: 'leak-en', query: 'overcurrent' }], DEFAULT_LEXICON),
    /OOV anti-cheat violation/
  );
  assert.throws(
    () => assertZeroLexiconOverlap([{ id: 'leak-stem', query: 'commits' }], DEFAULT_LEXICON),
    /OOV anti-cheat violation/
  );
  const snakePatternLex = compileLexiconConfig({
    synonyms: { grp: ['coil_bias'] },
    pattern_expansions: [{ pattern: '^coil_\\w+$', tokens: ['coil_bias'] }],
  });
  assert.throws(
    () => assertZeroLexiconOverlap([{ id: 'leak-snake-pat', query: 'coil_bias' }], snakePatternLex),
    /OOV anti-cheat violation/
  );
  const singleCharCjkLex = compileLexiconConfig({ synonyms: { '表': ['meter'] } });
  assert.throws(
    () => assertZeroLexiconOverlap([{ id: 'leak-cjk1', query: '电表校准' }], singleCharCjkLex),
    /OOV anti-cheat violation/
  );
});

test('EXT-003 run-sla-benchmarks.mjs --accuracy-only --json exits 0 with valid ok:true JSON', () => {
  const stdout = execFileSync(process.execPath, [RUNNER_SCRIPT, '--accuracy-only', '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(stdout) as { ok: boolean; mode: string; accuracy: RecallAccuracyReport };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.mode, 'accuracy-only');
  assert.equal(parsed.accuracy.pass, true);
  assert.equal(parsed.accuracy.buckets.unanswerable.metrics['false_positive_rate'], 0);
  assert.equal(parsed.accuracy.buckets.dual_path_superseded.metrics['pass_rate'], 1);
});
