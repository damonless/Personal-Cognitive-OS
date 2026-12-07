import { DEFAULT_BENCHMARK_SEED } from './lib/corpus-generator.mjs';
import { runAllSlaBenchmarks } from './lib/sla-runners.mjs';

function parseArgs(argv) {
  const opts = {
    json: false,
    seed: DEFAULT_BENCHMARK_SEED,
    docs: 10000,
    warmup: 3,
    iterations: 50,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--self-test') {
      opts.docs = 300;
      opts.warmup = 3;
      opts.iterations = 20;
    } else if (arg === '--seed' && argv[i + 1]) opts.seed = Number(argv[++i]);
    else if (arg === '--docs' && argv[i + 1]) opts.docs = Number(argv[++i]);
    else if (arg === '--warmup' && argv[i + 1]) opts.warmup = Number(argv[++i]);
    else if (arg === '--iterations' && argv[i + 1]) opts.iterations = Number(argv[++i]);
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
  lines.push('');
  lines.push(`Overall: ${report.ok ? 'PASS (7/7 SLAs met)' : 'FAIL'}`);
  return `${lines.join('\n')}\n`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const report = await runAllSlaBenchmarks(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(renderReport(report));
  }
  if (!report.ok) process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
