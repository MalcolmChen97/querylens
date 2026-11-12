import type { SqlJsStatic } from 'sql.js';
import type {
  DatabaseAsset,
  RunConfig,
  WeightedSummary,
  WorkloadCaseResult,
  WorkloadReport,
} from '../types';
import { prepareComparison, runExperiment } from './run';
import { validateWorkload } from './parameters';

export function weightedSummary(cases: WorkloadCaseResult[]): WeightedSummary | null {
  if (!cases.length || cases.some((item) => !item.report?.equivalent || item.error)) return null;
  const frequency = cases.reduce((sum, item) => sum + item.frequency, 0);
  const weightedBaseline = cases.reduce(
    (sum, item) => sum + item.report!.baseline.stats.median * item.frequency,
    0,
  );
  const weightedCandidate = cases.reduce(
    (sum, item) => sum + item.report!.candidate.stats.median * item.frequency,
    0,
  );
  return {
    frequency,
    weightedBaseline,
    weightedCandidate,
    baseline: weightedBaseline / frequency,
    candidate: weightedCandidate / frequency,
    ratio:
      weightedBaseline > 0 && weightedCandidate > 0 ? weightedBaseline / weightedCandidate : null,
  };
}
export function runWorkload(
  SQL: SqlJsStatic,
  config: RunConfig,
  progress: (text: string, percent: number) => void = () => {},
  userAgent = 'unknown',
  sqljs = 'unknown',
  asset?: DatabaseAsset,
): WorkloadReport {
  validateWorkload(config.workload);
  const prepared = prepareComparison(SQL, config, asset, progress);
  const cases: WorkloadCaseResult[] = [];
  const total = config.workload.reduce((sum, query) => sum + query.cases.length, 0);
  try {
    for (const query of config.workload)
      for (const item of query.cases) {
        const result: WorkloadCaseResult = {
          queryId: query.id,
          queryName: query.name,
          caseId: item.id,
          label: item.label,
          frequency: item.frequency,
          parameters: item.parameters,
        };
        try {
          result.report = runExperiment(
            SQL,
            {
              ...config,
              workload: undefined,
              sql: query.sql,
              parameters: item.parameters,
              title: `${query.name} / ${item.label}`,
            },
            (text, percent) =>
              progress(
                `${query.name} / ${item.label}: ${text}`,
                20 + Math.round((78 * (cases.length + percent / 100)) / total),
              ),
            userAgent,
            sqljs,
            asset,
            prepared,
          );
        } catch (error) {
          result.error = error instanceof Error ? error.message : 'This case could not finish.';
        }
        cases.push(result);
      }
    return {
      format: 'querylens/workload-v1',
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      config: { ...config, sessionOnly: true },
      source: asset?.info,
      equivalent: cases.every((item) => item.report?.equivalent && !item.error),
      cases,
      summary: weightedSummary(cases),
      costs: {
        baselineBytes: prepared.baselineBytes,
        candidateBytes: prepared.candidateBytes,
        buildMs: prepared.buildMs,
      },
      notes: [
        'One source snapshot; candidate indexes built once. Each case is verified and measured independently using the single-query protocol.',
        'Weighted means = sum(case median × declared frequency) / sum(frequencies). Weighted sums are estimates from isolated warm measurements, not actual workload wall-clock time or production throughput.',
        'No aggregate ratio is reported if any case errors or returns different results. Inspect each case before interpreting an aggregate.',
        'Write probes are not performed for workloads. All cases share the worker’s 30-second total budget; timeout or cancellation yields no completed workload report.',
      ],
    };
  } finally {
    prepared.a.close();
    prepared.b.close();
  }
}
