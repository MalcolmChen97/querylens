import type { Database } from 'sql.js';
import type { Parameters, PlanNode } from '../types';
import { sqlBindings } from './parameters';
export function explain(detail: string): Pick<PlanNode, 'kind' | 'explanation'> {
  if (/COVERING INDEX/i.test(detail))
    return {
      kind: 'covering',
      explanation:
        'The index contains the columns this access needs; the table need not be read for this access.',
    };
  if (/^SEARCH/i.test(detail))
    return {
      kind: 'search',
      explanation: 'SQLite searches a subset of entries using the constraints shown in this node.',
    };
  if (/^SCAN/i.test(detail))
    return {
      kind: 'scan',
      explanation:
        'SQLite scans a table or index. A scan may stop early, for example when LIMIT is satisfied.',
    };
  if (/TEMP B-TREE/i.test(detail))
    return {
      kind: 'sort',
      explanation: 'An intermediate B-tree is used for sorting, grouping or distinct results.',
    };
  return {
    kind: 'other',
    explanation:
      'Optimizer operation. Read the raw detail; QueryLens does not estimate its runtime.',
  };
}
export function queryPlan(db: Database, sql: string, parameters: Parameters = {}): PlanNode[] {
  return (db.exec(`EXPLAIN QUERY PLAN ${sql}`, sqlBindings(parameters))[0]?.values ?? []).map(
    (row) => {
      const detail = String(row[3]);
      return { id: Number(row[0]), parent: Number(row[1]), detail, ...explain(detail) };
    },
  );
}
