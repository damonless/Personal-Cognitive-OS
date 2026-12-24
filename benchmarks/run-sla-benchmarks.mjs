import { DEFAULT_BENCHMARK_SEED } from './lib/corpus-generator.mjs';
import { runRecallAccuracyBenchmark } from './lib/recall-accuracy.mjs';
import { runAllSlaBenchmarks } from './lib/sla-runners.mjs';

function parseArgs(argv) {
  const opts = {
    json: false,
    accuracyOnly: false,
    seed: DEFAULT_BENCHMARK_SEED,
    docs: 10000,
    warmup: 3,
    iterations: 50,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--accuracy-only' || arg === '--accuracy') opts.accuracyOnly = true;
    else if (arg === '--self-test') {
      opts.docs = 300;
      opts.warmup = 3;
      opts.iterations = 20;
    } else if (arg === '--seed' && argv[i + 1]) opts.seed = Number(argv[++i]);
    else if (arg === '--docs' && argv[i + 1]) opts.docs = Number(argv[++i]);
    else if (arg === '--warmup' && argv[i + 1]) opts.warmup = Number(argv[++i]);
    else if (arg === '--iterations' && argv[i + 1]) opts.iterations = Number(argv[++i]);
    else if (arg.startsWith('--')) throw new Error(`Unknown benchmark flag: ${arg}`);
  }
  return opts;
}

function formatMetricCell(r) {
  switch (r.id) {
    case 'SLA-1':
      return `${r.measured_ms} ms (${r.documents} docs, ${r.edges} edges)`;
    case 'SLA-2':
      return `P95=${r.p95_ms} ms (watch=${r.watched.p95}, cold=${r.cold.p95}, hook=${r.hook_pre_invocation.p95})`;
    case 'SLA-3':
      return `P50=${r.p50} ms / P95=${r.p95} ms / Max=${r.max} ms`;
    case 'SLA-4':
      return `P50=${r.p50} ms / P95=${r.p95} ms / Max=${r.max} ms`;
    case 'SLA-5':
      return `L0=${r.l0_tokens}t + L1=${r.l1_tokens}t = ${r.total_tokens}t (hook=${r.hook_tokens}t)`;
    case 'SLA-6':
      return `P95=${r.p95} ms / ${r.max_chars} chars`;
    case 'SLA-7':
      return `P50=${r.p50} ms / P95=${r.p95} ms (CLI=${r.cli_e2e_ms} ms)`;
    default:
      return '-';
  }
}

function formatRankingRow(bucket) {
  const m = bucket.metrics;
  const th = bucket.thresholds;
  const measured = `Hit@1=${m.hit_at_1} / Hit@5=${m.hit_at_5} / MRR@5=${m.mrr_at_5} / NDCG@5=${m.ndcg_at_5} / Hit@Budget=${m.hit_at_budget} (trim=${m.budget_pressure_trimmed}/${m.budget_pressure_total}, maxT=${m.max_token_estimate})`;
  const threshold = `H1>=${th.hit_at_1}, H5=${th.hit_at_5}, MRR>=${th.mrr_at_5}, NDCG>=${th.ndcg_at_5}, HB=${th.hit_at_budget}`;
  return `| ${bucket.name} | ${m.count} | ${threshold} | ${measured} | ${bucket.pass ? 'PASS' : 'FAIL'} |`;
}

function renderAccuracyLines(accuracy) {
  const b = accuracy.buckets;
  const lines = [
    `## Recall Accuracy Benchmark (${accuracy.corpus_version}, ${accuracy.documents} docs, OOV checked=${accuracy.anti_cheat_oov_checked}, ${accuracy.elapsed_ms} ms)`,
    '',
    '| Bucket | N | Threshold | Measured | Status |',
    '| :--- | :---: | :--- | :--- | :---: |',
    formatRankingRow(b.in_lexicon),
    formatRankingRow(b.oov_holdout),
    `| unanswerable | ${b.unanswerable.metrics.count} | FPR=0 | FPR=${b.unanswerable.metrics.false_positive_rate} (${b.unanswerable.metrics.false_positives} FP) | ${b.unanswerable.pass ? 'PASS' : 'FAIL'} |`,
    `| dual_path_superseded | ${b.dual_path_superseded.metrics.count} | pass_rate=1 | pass_rate=${b.dual_path_superseded.metrics.pass_rate} (${b.dual_path_superseded.metrics.passed}/${b.dual_path_superseded.metrics.count}) | ${b.dual_path_superseded.pass ? 'PASS' : 'FAIL'} |`,
  ];
  for (const bucket of [b.in_lexicon, b.oov_holdout, b.unanswerable, b.dual_path_superseded]) {
    if (!bucket.pass && Array.isArray(bucket.failures) && bucket.failures.length > 0) {
      lines.push(`- FAIL [${bucket.name}]: ${JSON.stringify(bucket.failures)}`);
    }
  }
  return lines;
}

function renderReport(report) {
  const lines = [
    `# PCOS North Star SLA Benchmark (${report.config.docCount} docs, seed=${report.config.seed}, warmup=${report.config.warmup}, N=${report.config.iterations})`,
    '',
    `Corpus & Git repo generated in ${report.config.generation_ms} ms (${report.config.gitCommits} commits, ${report.config.gitTags} tags).`,
    '',
    '| ID | Benchmark | Threshold | Measured | Status |',
    '| :--- | :--- | :--- | :--- | :---: |',
  ];
  for (const r of report.results) {
    lines.push(`| ${r.id} | ${r.name} | ${r.threshold} | ${formatMetricCell(r)} | ${r.pass ? 'PASS' : 'FAIL'} |`);
  }
  if (report.accuracy) {
    lines.push('');
    lines.push(...renderAccuracyLines(report.accuracy));
  }
  lines.push('');
  lines.push(`Overall: ${report.ok ? 'PASS (7/7 SLAs + Recall Accuracy met)' : 'FAIL'}`);
  return `${lines.join('\n')}\n`;
}

function renderAccuracyOnlyReport(report) {
  const lines = [
    ...renderAccuracyLines(report.accuracy),
    '',
    `Overall: ${report.ok ? 'PASS (Recall Accuracy 4/4 buckets met)' : 'FAIL'}`,
  ];
  return `${lines.join('\n')}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.accuracyOnly) {
    const accuracy = await runRecallAccuracyBenchmark();
    const report = { ok: accuracy.pass, mode: 'accuracy-only', accuracy };
    process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : renderAccuracyOnlyReport(report));
    if (!report.ok) process.exit(1);
    return;
  }
  const report = await runAllSlaBenchmarks(opts);
  process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : renderReport(report));
  if (!report.ok) process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
