import type { PlanNode, WorkloadReport } from '../types';
import { splitSql } from './validation';

// EQP node numbers may change between preparations. Compare raw operation text
// with multiplicity, and compare topology using parent positions in the sequence.
export function comparePlans(baseline: PlanNode[], candidate: PlanNode[]) {
  const counts = new Map<string, number>();
  for (const { detail } of baseline) counts.set(detail, (counts.get(detail) ?? 0) - 1);
  for (const { detail } of candidate) counts.set(detail, (counts.get(detail) ?? 0) + 1);
  const changes = [...counts]
    .filter(([, count]) => count !== 0)
    .map(([detail, count]) => ({ detail, count }));
  const parentPositions = (nodes: PlanNode[]) => {
    const positions = new Map(nodes.map((node, i) => [node.id, i]));
    return nodes.map((node) => positions.get(node.parent) ?? -1);
  };
  const parentsA = parentPositions(baseline),
    parentsB = parentPositions(candidate);
  const structureOnly =
    !changes.length &&
    baseline.some((node, i) => node.detail !== candidate[i].detail || parentsA[i] !== parentsB[i]);
  return { changes, structureOnly };
}

export function workloadImpact(report: WorkloadReport) {
  if (
    !report.summary ||
    !report.equivalent ||
    report.cases.some((item) => item.error || !item.report?.equivalent)
  )
    return null;
  const cases = report.cases
    .map((item, index) => ({
      index,
      name: item.queryName + ' / ' + item.label,
      savedMs:
        (item.report!.baseline.stats.median - item.report!.candidate.stats.median) * item.frequency,
    }))
    .sort((a, b) => Math.abs(b.savedMs) - Math.abs(a.savedMs));
  const savedMs = cases.reduce((sum, item) => sum + item.savedMs, 0);
  const perRead = savedMs / report.summary.frequency;
  const payback =
    perRead > 0 &&
    splitSql(report.config.indexes).length > 0 &&
    report.costs.buildMs > 0 &&
    report.cases.every(
      (item) => item.report!.baseline.stats.median > 0 && item.report!.candidate.stats.median > 0,
    )
      ? Math.ceil(report.costs.buildMs / perRead)
      : null;
  return { cases, savedMs, payback: Number.isSafeInteger(payback) ? payback : null };
}
