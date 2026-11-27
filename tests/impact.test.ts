import { describe, expect, it } from 'vitest';
import fixture from '../docs/case-study/report.json';
import type { PlanNode, WorkloadReport } from '../src/types';
import { comparePlans, workloadImpact } from '../src/engine/impact';
import { isReport, markdown } from '../src/reporting';
import { validateRead } from '../src/engine/validation';

const node = (id: number, parent: number, detail: string): PlanNode => ({
  id,
  parent,
  detail,
  kind: 'other',
  explanation: '',
});
const fixtureReport = () => structuredClone(fixture) as unknown as WorkloadReport;
it('discards an incomplete saved measurement before history renders it', () => {
  const report = fixtureReport().cases[0].report!;
  expect(isReport(report)).toBe(true);
  expect(isReport({ ...report, baseline: { samples: report.baseline.samples } })).toBe(false);
});
describe('query plan comparison', () => {
  const a = [node(3, 0, 'Outer'), node(7, 3, 'SCAN t'), node(9, 3, 'SCAN t')];
  it('ignores node renumbering and reports only the net changed operations', () => {
    expect(
      comparePlans(a, [node(1, 0, 'Outer'), node(2, 1, 'SCAN t'), node(4, 1, 'SCAN t')]),
    ).toEqual({ changes: [], structureOnly: false });
    expect(comparePlans(a, [node(1, 0, 'Outer'), node(3, 1, 'SEARCH t')]).changes).toEqual([
      { detail: 'SCAN t', count: -2 },
      { detail: 'SEARCH t', count: 1 },
    ]);
  });
  it('detects reordered or reparented operations even when raw details match', () => {
    expect(comparePlans(a, [a[0], a[1], node(12, 7, 'SCAN t')]).structureOnly).toBe(true);
    const other = node(4, 0, 'Other');
    expect(comparePlans([a[0], other], [other, a[0]]).structureOnly).toBe(true);
  });
});
describe('workload impact', () => {
  it('ranks signed contributions and rounds the build recovery estimate upwards', () => {
    const r = fixtureReport();
    r.cases = r.cases.slice(0, 2);
    const [first, second] = r.cases;
    first.frequency = 1;
    second.frequency = 9;
    first.report!.baseline.stats.median = 1;
    first.report!.candidate.stats.median = 2;
    second.report!.baseline.stats.median = 3;
    second.report!.candidate.stats.median = 2;
    r.summary!.frequency = 10;
    r.costs.buildMs = 2;
    const impact = workloadImpact(r)!;
    expect(impact.cases.map((row) => [row.index, row.savedMs])).toEqual([
      [1, 9],
      [0, -1],
    ]);
    expect(impact.savedMs).toBe(8);
    expect(impact.payback).toBe(3);
    expect(markdown(r)).toContain('3 warm reads');
    second.report!.candidate.stats.median = 4;
    expect(workloadImpact(r)!.payback).toBe(null);
  });
  it('withholds estimates for missing candidates, failed comparisons and zero-resolution timings', () => {
    const r = fixtureReport();
    r.config.indexes = '';
    expect(workloadImpact(r)!.payback).toBe(null);
    r.config.indexes = 'CREATE INDEX idx ON orders(customer_id)';
    r.cases[0].report!.candidate.stats.median = 0;
    expect(workloadImpact(r)!.payback).toBe(null);
    r.cases[0].error = 'Query failed';
    expect(workloadImpact(r)).toBe(null);
    r.summary = null;
    expect(markdown(r)).not.toContain('## Index impact');
  });
});
it('preserves multiline SQL inside a fence longer than its contents and keeps labels on one line', () => {
  const r = fixtureReport();
  const single = r.cases[0].report!;
  single.config.sql = "SELECT 'first\n~~~~\nlast' AS note";
  r.config.title = '[case]\nsecond line';
  r.cases[0].label = '<sample>';
  const md = markdown(r);
  expect(md).toContain('~~~~~sql\n' + single.config.sql + '\n~~~~~');
  expect(md.split('\n')[0]).toBe('# QueryLens workload: &#91;case&#93; second line');
  expect(md).not.toContain('<sample>');
  expect(() => validateRead('SELECT 1\0')).toThrow(/NUL/);
});
