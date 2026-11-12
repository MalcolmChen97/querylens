export type Cell = string | number | bigint | null | Uint8Array;
export type Parameters = Record<string, string | number | null>;
export interface ParameterCase {
  id: string;
  label: string;
  parameters: Parameters;
  frequency: number;
}
export interface WorkloadQuery {
  id: string;
  name: string;
  sql: string;
  cases: ParameterCase[];
}
export type Scale = 10000 | 50000 | 100000;
export interface RunConfig {
  experiment: string;
  title: string;
  sql: string;
  indexes: string;
  scale: Scale;
  repetitions: 7 | 15 | 25;
  sourceId?: string;
  parameters?: Parameters;
  workload?: WorkloadQuery[];
  sessionOnly?: boolean;
}
export interface PlanNode {
  id: number;
  parent: number;
  detail: string;
  kind: string;
  explanation: string;
}
export interface Stats {
  median: number;
  p95: number;
  q1: number;
  q3: number;
  min: number;
  max: number;
}
export interface Measurement {
  samples: number[];
  stats: Stats;
  batch: number;
}
export interface QueryResult {
  columns: string[];
  rows: Cell[][];
  count: number;
}
export interface Report {
  format: 'querylens/v1' | 'querylens/v2';
  id: string;
  createdAt: string;
  config: RunConfig;
  environment: {
    sqlite: string;
    sqljs: string;
    userAgent: string;
    seed: number | null;
    generator: string;
  };
  baseline: Measurement & { plan: PlanNode[]; bytes: number };
  candidate: Measurement & { plan: PlanNode[]; bytes: number; buildMs: number };
  writes: { baseline: Measurement; candidate: Measurement; rows: number } | null;
  source?: SourceMeta;
  equivalent: boolean;
  result: QueryResult;
  notes: string[];
}
export type WorkerMessage =
  | { type: 'progress'; text: string; percent: number }
  | { type: 'result'; report: ComparisonReport }
  | { type: 'loaded'; asset: DatabaseAsset }
  | { type: 'preview'; preview: CsvPreview }
  | { type: 'error'; message: string };

export interface ColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
}
export interface TableInfo {
  name: string;
  kind: 'table' | 'view';
  columns: ColumnInfo[];
  rows: number | null;
  indexes: { name: string; sql: string | null }[];
}
export interface SourceMeta {
  id: string;
  name: string;
  kind: 'sqlite' | 'csv';
  bytes: number;
  tables: TableInfo[];
  warnings: string[];
}
export interface DatabaseAsset {
  info: SourceMeta;
  bytes: Uint8Array;
}
export type CsvType = 'TEXT' | 'INTEGER' | 'REAL';
export interface CsvColumn {
  name: string;
  type: CsvType;
}
export interface CsvOptions {
  delimiter: string;
  table: string;
  columns?: CsvColumn[];
  emptyAsNull: boolean;
}
export interface CsvPreview {
  columns: CsvColumn[];
  rows: string[][];
  count: number;
  delimiter: string;
}
export type WorkerTask =
  | { type: 'run'; config: RunConfig; asset?: DatabaseAsset }
  | { type: 'sqlite'; name: string; bytes: Uint8Array }
  | { type: 'csv-preview'; bytes: Uint8Array; delimiter: string }
  | {
      type: 'csv-import';
      name: string;
      bytes: Uint8Array;
      options: CsvOptions;
      base?: DatabaseAsset;
    };

export interface WorkloadCaseResult {
  queryId: string;
  queryName: string;
  caseId: string;
  label: string;
  frequency: number;
  parameters: Parameters;
  report?: Report;
  error?: string;
}
export interface WeightedSummary {
  baseline: number;
  candidate: number;
  frequency: number;
  weightedBaseline: number;
  weightedCandidate: number;
  ratio: number | null;
}
export interface WorkloadReport {
  format: 'querylens/workload-v1';
  id: string;
  createdAt: string;
  config: RunConfig;
  source?: SourceMeta;
  equivalent: boolean;
  cases: WorkloadCaseResult[];
  summary: WeightedSummary | null;
  costs: { baselineBytes: number; candidateBytes: number; buildMs: number };
  notes: string[];
}
export type ComparisonReport = Report | WorkloadReport;
export function isWorkloadReport(report: ComparisonReport): report is WorkloadReport {
  return report.format === 'querylens/workload-v1';
}
