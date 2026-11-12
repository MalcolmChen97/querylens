import { createServer } from 'vite';
import initSqlJs from 'sql.js';
import { mkdir, writeFile, readFile } from 'node:fs/promises';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const { runWorkload } = await server.ssrLoadModule('/src/engine/workload.ts');
  const { createScenario } = await server.ssrLoadModule('/src/scenario.ts');
  const { serialize } = await server.ssrLoadModule('/src/reporting.ts');
  const SQL = await initSqlJs();
  const config = {
    experiment: 'scenario',
    title: 'Customer lookups and recent orders',
    scale: 50000,
    repetitions: 15,
    sql: 'SELECT id FROM orders WHERE customer_id=:customer ORDER BY id',
    parameters: { customer: 42 },
    indexes: 'CREATE INDEX idx_orders_customer ON orders(customer_id);',
    sessionOnly: true,
    workload: [
      {
        id: 'lookup',
        name: 'Customer lookup',
        sql: 'SELECT id, total_cents FROM orders WHERE customer_id=:customer ORDER BY id',
        cases: [
          { id: 'customer-42', label: 'Customer 42', frequency: 60, parameters: { customer: 42 } },
          {
            id: 'customer-999',
            label: 'Customer 999',
            frequency: 20,
            parameters: { customer: 999 },
          },
        ],
      },
      {
        id: 'recent',
        name: 'Recent orders',
        sql: 'SELECT id, created_at FROM orders ORDER BY created_at DESC, id DESC LIMIT :limit',
        cases: [
          { id: 'latest-100', label: 'Latest 100', frequency: 20, parameters: { limit: 100 } },
        ],
      },
    ],
  };
  const sqljs = JSON.parse(await readFile('node_modules/sql.js/package.json', 'utf8')).version;
  const report = runWorkload(
    SQL,
    config,
    undefined,
    `Node ${process.version} / ${process.platform}; generated case study`,
    sqljs,
  );
  if (!report.equivalent || !report.summary) throw new Error('Case study verification failed.');
  await mkdir('examples', { recursive: true });
  await mkdir('docs/case-study', { recursive: true });
  await writeFile(
    'examples/customer-workload.qlens.json',
    JSON.stringify(createScenario(config, null), null, 2) + '\n',
  );
  await writeFile('docs/case-study/report.json', serialize(report) + '\n');
  const rows = report.cases
    .map(
      (item) =>
        `| ${item.queryName} / ${item.label} | ${item.frequency} | ${item.report.baseline.stats.median.toFixed(4)} | ${item.report.candidate.stats.median.toFixed(4)} |`,
    )
    .join('\n');
  await writeFile(
    'docs/case-study/README.md',
    `# Case study: an index helps one access pattern\n\nGenerated ${report.createdAt} with SQLite ${report.cases[0].report.environment.sqlite}, sql.js ${sqljs}, Node ${process.version} on ${process.platform}. This is an actual local WASM experiment, not a production benchmark or user study.\n\n## Question\n\nDoes a customer index help a declared mix of customer lookups and recent-order queries? The recent-order query uses a different access pattern, so a large lookup gain alone cannot stand for the complete workload.\n\n## Reproduce\n\nOpen **Load scenario** and select [customer-workload.qlens.json](../../examples/customer-workload.qlens.json). Review and apply, then run. No database is bundled: the scenario pins sample generator orders-v1, seed 5042 and 50,000 orders. Or run \`node scripts/case-study.mjs\` from the repository root to regenerate the Node/WASM measurements and this document. Browser and Node times will differ.\n\n## Observation\n\nEvery case returned an equal row multiset. Candidate indexes were built once on an independent copy.\n\n| Case | Declared frequency | Baseline median ms | Candidate median ms |\n| --- | ---: | ---: | ---: |\n${rows}\n\nWeighted mean: ${report.summary.baseline.toFixed(4)} → ${report.summary.candidate.toFixed(4)} ms per declared execution. Formula: sum(case median × frequency) / sum(frequencies). The weights (60/20/20) are an explicitly chosen illustration, not measured customer traffic. Full samples, actual plans and environment are in [report.json](report.json).\n\n## Interpretation\n\nInspect each plan to see which access path changed. The customer index can narrow customer lookups; it does not encode the requested created_at ordering for the recent-order query. Timing differences in the unaffected case may be scheduling or cache noise. Do not claim a regression or a universal speedup from this one run.\n\nThis aggregate estimates isolated warm reads at the supplied frequencies. It does not measure a concurrent replay, disk access, commits, production tail latency or total database operating cost. Uploaded database writes and workload writes are intentionally unmeasured.\n\n## Engineering evidence\n\nThe implementation binds parameters instead of substituting strings, validates every case, preserves 64-bit INTEGER results, suppresses aggregate claims when a case fails or mismatches, and lets another reviewer rerun the same versioned scenario. No external user feedback has been collected yet.\n`,
  );
  console.log(
    `Generated case study: ${report.cases.length} verified cases; raw samples and replay scenario saved.`,
  );
} finally {
  await server.close();
}
