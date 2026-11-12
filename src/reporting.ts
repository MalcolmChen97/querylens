import type { Cell, ComparisonReport, RunConfig } from './types';
import { isWorkloadReport } from './types';
import { encodeJson, decodeJson } from './codec';

export const formatMs = (value: number): string =>
  value < 0.001 ? '<0.001' : value < 1 ? value.toFixed(3) : value.toFixed(2);
export const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(2)} MB`;
export const formatCell = (cell: Cell): string =>
  cell === null
    ? 'NULL'
    : cell instanceof Uint8Array
      ? `BLOB (${cell.length} bytes)`
      : String(cell);
export const sameConfig = (a: RunConfig, b: RunConfig): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export const serialize = (value: unknown): string => encodeJson(value, true);
export const parseStored = decodeJson;

export function markdown(report: ComparisonReport): string {
  if (isWorkloadReport(report)) {
    const summary = report.summary;
    return (
      `# QueryLens workload: ${report.config.title}\n\nRecorded: ${report.createdAt}\n\n${summary ? `Weighted mean baseline: ${summary.baseline} ms; candidate: ${summary.candidate} ms. Declared frequency total: ${summary.frequency}.` : 'Aggregate unavailable: a case failed or returned different results.'}\n\n${report.notes.map((note) => '- ' + note).join('\n')}\n\n` +
      report.cases
        .map(
          (item) =>
            `## ${item.queryName} / ${item.label}\n\nFrequency: ${item.frequency}\n\n${item.report ? markdown(item.report) : 'Error: ' + item.error}`,
        )
        .join('\n\n')
    );
  }
  const { baseline: a, candidate: b, config: c } = report;
  // Four tildes fence arbitrary SQL without interpreting backticks as Markdown.
  return `# QueryLens experiment: ${c.title.replace(/[\r\n]/g, ' ')}

Recorded: ${report.createdAt}  
Result equivalence: **${report.equivalent ? 'equal row multisets' : 'MISMATCH — no valid speedup claim'}**  
SQLite ${report.environment.sqlite} / sql.js ${report.environment.sqljs}  
${report.source ? `Source: ${report.source.name} (${report.source.kind}, ${report.source.bytes} bytes)  \nSHA-256: ${report.source.id}` : `Orders: ${c.scale.toLocaleString('en-US')} · seed ${report.environment.seed} · generator ${report.environment.generator}`}

## SQL

~~~~sql
${c.sql}
~~~~

## Candidate indexes

~~~~sql
${c.indexes || '-- No added indexes'}
~~~~

## Bound parameters

~~~~json
${serialize(c.parameters ?? {})}
~~~~

## Measurements

| Metric | Baseline | Candidate |
| --- | ---: | ---: |
| Median read (ms/query) | ${a.stats.median} | ${b.stats.median} |
| p95 read (ms/query) | ${a.stats.p95} | ${b.stats.p95} |
| Q1–Q3 (ms/query) | ${a.stats.q1}–${a.stats.q3} | ${b.stats.q1}–${b.stats.q3} |
| Queries per sample | ${a.batch} | ${b.batch} |
| Database bytes | ${a.bytes} | ${b.bytes} |
| Median 200-row insert batch (ms) | ${report.writes?.baseline.stats.median ?? 'Not measured'} | ${report.writes?.candidate.stats.median ?? 'Not measured'} |

Candidate index build: ${b.buildMs} ms (ANALYZE excluded).  
Rows returned: ${report.result.count}. Read samples per variant: ${c.repetitions}.

## Query plans

Baseline:
~~~~text
${a.plan.map((n) => `${n.id} [parent ${n.parent}] ${n.detail}`).join('\n')}
~~~~

Candidate:
~~~~text
${b.plan.map((n) => `${n.id} [parent ${n.parent}] ${n.detail}`).join('\n')}
~~~~

## Raw read samples (ms/query)

Baseline: ${a.samples.join(', ')}

Candidate: ${b.samples.join(', ')}

## Method and limits

${report.notes.map((note) => `- ${note}`).join('\n')}

Browser: ${report.environment.userAgent}

The JSON report contains the complete measurement record and the first 50 result rows. Measurements are machine-specific, not universal performance claims.
`;
}

export function downloadReport(report: ComparisonReport, kind: 'json' | 'md'): void {
  const blob = new Blob([kind === 'json' ? serialize(report) : markdown(report)], {
    type: kind === 'json' ? 'application/json' : 'text/markdown;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `querylens-${report.config.experiment}-${report.id.slice(0, 8)}.${kind}`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function isReport(value: unknown): value is ComparisonReport {
  if (!value || typeof value !== 'object') return false;
  const report = value as ComparisonReport;
  if (report.format === 'querylens/workload-v1')
    return (
      typeof report.id === 'string' &&
      typeof report.config?.sql === 'string' &&
      Array.isArray(report.cases) &&
      report.cases.length > 0 &&
      report.cases.every(
        (item) =>
          typeof item.queryName === 'string' &&
          (typeof item.error === 'string' || (item.report && isReport(item.report))),
      ) &&
      report.summary !== undefined &&
      Array.isArray(report.notes)
    );
  return (
    (report.format === 'querylens/v1' || report.format === 'querylens/v2') &&
    typeof report.id === 'string' &&
    typeof report.config?.sql === 'string' &&
    Array.isArray(report.baseline?.samples) &&
    Array.isArray(report.candidate?.plan) &&
    Array.isArray(report.result?.rows) &&
    Array.isArray(report.notes) &&
    (report.writes === null || typeof report.writes?.baseline?.stats?.median === 'number')
  );
}
