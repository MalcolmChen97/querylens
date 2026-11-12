import type { Database, SqlJsStatic } from 'sql.js';
import type {
  Cell,
  DatabaseAsset,
  Measurement,
  Parameters,
  QueryResult,
  Report,
  RunConfig,
} from '../types';
import { encodeJson } from '../codec';
import { sqlBindings, validateParameters } from './parameters';
import { inspectSchema } from './imports';
import {
  databaseBytes,
  generateDatabase,
  GENERATOR,
  INSERT_BATCH,
  insertProbe,
  SEED,
} from './dataset';
import { queryPlan } from './plans';
import { summarize } from './stats';
import { validateIndexes, validateRead } from './validation';

export const MAX_ROWS = 100000;
const MAX_RESULT_CHARACTERS = 12000000;
type Progress = (text: string, percent: number) => void;

export function collect(db: Database, sql: string, parameters: Parameters = {}): QueryResult {
  const stmt = db.prepare(sql);
  const rows: Cell[][] = [];
  let characters = 0;
  try {
    stmt.bind(sqlBindings(parameters));
    const columns = stmt.getColumnNames();
    while (stmt.step()) {
      if (rows.length >= MAX_ROWS)
        throw new Error('Result exceeds 100,000 rows. Add a filter or LIMIT.');
      // @types/sql.js omits the runtime's documented second get() argument.
      const get = stmt.get as unknown as (params: null, config: { useBigInt: true }) => Cell[];
      const row = get
        .call(stmt, null, { useBigInt: true })
        .map((value) =>
          typeof value === 'bigint' &&
          value >= BigInt(Number.MIN_SAFE_INTEGER) &&
          value <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(value)
            : value,
        );
      characters += encodeJson(row).length;
      if (characters > MAX_RESULT_CHARACTERS)
        throw new Error(
          'Result exceeds the 12 MB verification budget. Select fewer columns or rows.',
        );
      rows.push(row);
    }
    return { columns, rows, count: rows.length };
  } finally {
    stmt.free();
  }
}

export function equalResults(a: QueryResult, b: QueryResult): boolean {
  if (JSON.stringify(a.columns) !== JSON.stringify(b.columns) || a.count !== b.count) return false;
  const canonical = (rows: Cell[][]) => rows.map((row) => encodeJson(row)).sort();
  const x = canonical(a.rows),
    y = canonical(b.rows);
  return x.every((value, i) => value === y[i]);
}

function execute(db: Database, sql: string, parameters: Parameters): void {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(sqlBindings(parameters));
    let rows = 0;
    while (stmt.step()) {
      if (++rows > MAX_ROWS) throw new Error('Result exceeds 100,000 rows. Add a filter or LIMIT.');
    }
  } finally {
    stmt.free();
  }
}

function timeQuery(db: Database, sql: string, batch: number, parameters: Parameters): number {
  const start = performance.now();
  for (let i = 0; i < batch; i++) execute(db, sql, parameters);
  return (performance.now() - start) / batch;
}

function calibrate(db: Database, sql: string, parameters: Parameters): number {
  for (let batch = 1; batch <= 128; batch *= 2) {
    if (timeQuery(db, sql, batch, parameters) * batch >= 5 || batch === 128) return batch;
  }
  return 128;
}

function measure(samples: number[], batch = 1): Measurement {
  return { samples, stats: summarize(samples), batch };
}

function writeTime(db: Database, size: number, batch = 1): number {
  const start = performance.now();
  for (let i = 0; i < batch; i++) {
    db.exec('BEGIN');
    try {
      insertProbe(db, size);
    } finally {
      db.exec('ROLLBACK');
    }
  }
  return (performance.now() - start) / batch;
}

function calibrateWrites(db: Database, size: number): number {
  for (let batch = 1; batch <= 32; batch *= 2) {
    if (writeTime(db, size, batch) * batch >= 5 || batch === 32) return batch;
  }
  return 32;
}

export interface PreparedComparison {
  a: Database;
  b: Database;
  buildMs: number;
  baselineBytes: number;
  candidateBytes: number;
}
export function prepareComparison(
  SQL: SqlJsStatic,
  config: RunConfig,
  asset?: DatabaseAsset,
  progress: Progress = () => {},
): PreparedComparison {
  if (![10000, 50000, 100000].includes(config.scale) || ![7, 15, 25].includes(config.repetitions))
    throw new Error('Choose a supported dataset scale and repetition count.');
  if (config.sourceId && config.sourceId !== asset?.info.id)
    throw new Error('Load the database used by this query before running it again.');
  progress(asset ? 'Opening database copy' : 'Preparing example database', 5);
  let bytes: Uint8Array;
  if (asset) bytes = asset.bytes;
  else {
    const source = generateDatabase(SQL, config.scale);
    bytes = source.export();
    source.close();
  }
  const a = new SQL.Database(bytes),
    b = new SQL.Database(bytes);
  try {
    for (const db of [a, b])
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA automatic_index=OFF; PRAGMA cache_size=-16384;');
    const indexes = validateIndexes(config.indexes, asset ? inspectSchema(a) : undefined);
    a.exec('ANALYZE');
    progress('Building candidate indexes', 18);
    const buildStart = performance.now();
    indexes.forEach((index) => b.exec(index));
    const buildMs = performance.now() - buildStart;
    b.exec('ANALYZE');
    const baselineBytes = databaseBytes(a),
      candidateBytes = databaseBytes(b);
    for (const db of [a, b]) db.exec('PRAGMA query_only=ON');
    return { a, b, buildMs, baselineBytes, candidateBytes };
  } catch (error) {
    a.close();
    b.close();
    throw error;
  }
}

export function runExperiment(
  SQL: SqlJsStatic,
  config: RunConfig,
  progress: Progress = () => {},
  userAgent = 'unknown',
  sqljs = 'unknown',
  asset?: DatabaseAsset,
  prepared?: PreparedComparison,
): Report {
  const sql = validateRead(config.sql);
  const parameters = validateParameters(sql, config.parameters);
  const { a, b, buildMs, baselineBytes, candidateBytes } =
    prepared ?? prepareComparison(SQL, config, asset, progress);
  try {
    progress('Verifying complete result sets', 25);
    const result = collect(a, sql, parameters),
      candidateResult = collect(b, sql, parameters);
    const equivalent = equalResults(result, candidateResult);
    const baselinePlan = queryPlan(a, sql, parameters),
      candidatePlan = queryPlan(b, sql, parameters);
    progress('Warming and calibrating queries', 32);
    for (let i = 0; i < 2; i++) {
      execute(a, sql, parameters);
      execute(b, sql, parameters);
    }
    const batchA = calibrate(a, sql, parameters),
      batchB = calibrate(b, sql, parameters);
    const samplesA: number[] = [],
      samplesB: number[] = [];
    for (let i = 0; i < config.repetitions; i++) {
      if (i % 2 === 0) {
        samplesA.push(timeQuery(a, sql, batchA, parameters));
        samplesB.push(timeQuery(b, sql, batchB, parameters));
      } else {
        samplesB.push(timeQuery(b, sql, batchB, parameters));
        samplesA.push(timeQuery(a, sql, batchA, parameters));
      }
      progress(
        `Measuring read pair ${i + 1} of ${config.repetitions}`,
        40 + Math.round((40 * (i + 1)) / config.repetitions),
      );
    }
    let writes: Report['writes'] = null;
    if (!asset && !prepared) {
      progress('Measuring insert overhead', 85);
      for (const db of [a, b]) db.exec('PRAGMA query_only=OFF');
      writeTime(a, config.scale);
      writeTime(b, config.scale);
      const writeBatchA = calibrateWrites(a, config.scale),
        writeBatchB = calibrateWrites(b, config.scale);
      const writesA: number[] = [],
        writesB: number[] = [];
      for (let i = 0; i < 5; i++) {
        if (i % 2 === 0) {
          writesA.push(writeTime(a, config.scale, writeBatchA));
          writesB.push(writeTime(b, config.scale, writeBatchB));
        } else {
          writesB.push(writeTime(b, config.scale, writeBatchB));
          writesA.push(writeTime(a, config.scale, writeBatchA));
        }
      }
      writes = {
        baseline: measure(writesA, writeBatchA),
        candidate: measure(writesB, writeBatchB),
        rows: INSERT_BATCH,
      };
    }
    const notes = [
      'Warm in-memory SQLite/WASM. Timings include prepare, parameter binding, full stepping and finalize; they exclude row extraction, verification, data generation and index creation.',
      'Alternating AB/BA pairs. Adaptive batches target 5 ms (maximum 128 queries per sample); displayed times are per query. p95 uses linear interpolation.',
      'Equality compares column names and the complete row multiset, preserving duplicates, ignoring order. Use deterministic ORDER BY with LIMIT.',
      asset || prepared
        ? 'Write probes are not run for workload cases or uploaded databases. QueryLens does not invent inserts into an unknown schema.'
        : 'Insert timings include BEGIN, preparation, 200 inserts, finalization and ROLLBACK. Adaptive batches target 5 ms (maximum 32 transactions); times are per 200-row transaction. No durability or disk I/O is measured.',
      'p95 describes normalized batch samples, not individual-query tail latency. Different batch sizes and browser timer precision can influence the comparison.',
      'Storage is page_count × page_size after ANALYZE, before insert probes. Index build timing excludes ANALYZE.',
      'Automatic indexes are disabled in both variants. All original indexes remain; ANALYZE runs on both copies. A query plan is not an execution trace.',
    ];
    if (!equivalent)
      notes.unshift(
        'RESULT MISMATCH: performance is not a valid improvement claim. Check nondeterministic expressions or LIMIT without a unique order.',
      );
    if (Math.min(summarize(samplesA).median, summarize(samplesB).median) < 0.01)
      notes.unshift(
        'Very short query: browser timer precision and batching overhead may dominate. Treat the ratio cautiously.',
      );
    progress('Finishing report', 98);
    return {
      format: 'querylens/v2',
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      config: { ...config },
      environment: {
        sqlite: String(a.exec('SELECT sqlite_version()')[0].values[0][0]),
        sqljs,
        userAgent,
        seed: asset ? null : SEED,
        generator: asset ? 'user-file' : GENERATOR,
      },
      baseline: { ...measure(samplesA, batchA), plan: baselinePlan, bytes: baselineBytes },
      candidate: {
        ...measure(samplesB, batchB),
        plan: candidatePlan,
        bytes: candidateBytes,
        buildMs,
      },
      writes,
      source: asset?.info,
      equivalent,
      result: { ...result, rows: result.rows.slice(0, 50) },
      notes,
    };
  } finally {
    if (!prepared) {
      a.close();
      b.close();
    }
  }
}
