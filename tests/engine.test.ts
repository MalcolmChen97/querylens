import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import type { SqlJsStatic } from 'sql.js';
import { createRequire } from 'node:module';
import { experiments } from '../src/data/experiments';
import { collect, equalResults, runExperiment } from '../src/engine/run';
import { generateDatabase, insertProbe } from '../src/engine/dataset';
import { explain } from '../src/engine/plans';
import { summarize } from '../src/engine/stats';
import { splitSql, validateIndexes, validateRead } from '../src/engine/validation';
import { markdown, parseStored, serialize } from '../src/reporting';
import type { Report, RunConfig } from '../src/types';

let SQL: SqlJsStatic;
const require = createRequire(import.meta.url);
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
});

describe('SQL boundaries', () => {
  it('preserves semicolons inside quoted values and strips comments', () => {
    expect(splitSql("-- a;\nSELECT 'a;''b', \"a;b\", [x;y], `z;z` /*;*/; --tail")).toEqual([
      "SELECT 'a;''b', \"a;b\", [x;y], `z;z`",
    ]);
    expect(validateRead('/* heading */ WITH x AS (SELECT 1) SELECT * FROM x;')).toContain('WITH');
  });
  it.each([
    '',
    'SELECT 1; SELECT 2',
    'DROP TABLE orders',
    'PRAGMA query_only=off',
    'ATTACH DATABASE x AS y',
    "SELECT 'unterminated",
    'SELECT 1 /* open',
  ])('rejects invalid read: %s', (sql) => expect(() => validateRead(sql)).toThrow());
  it('limits input length', () => {
    expect(() => validateRead('SELECT ' + 'x'.repeat(20000))).toThrow();
  });
  it('accepts compound and partial indexes', () => {
    for (const e of experiments) expect(validateIndexes(e.indexes)).toHaveLength(1);
    expect(validateIndexes(' -- none')).toEqual([]);
  });
  it.each([
    'CREATE INDEX x ON orders(nope)',
    'CREATE UNIQUE INDEX x ON orders(id)',
    'CREATE INDEX sqlite_x ON orders(id)',
    'CREATE INDEX x ON orders(id); DROP TABLE orders;',
    'CREATE INDEX x ON orders(lower(status))',
    "CREATE INDEX x ON orders(id) WHERE country = 'TR'",
    'CREATE INDEX x ON orders(id); CREATE INDEX X ON orders(id)',
    'CREATE INDEX x ON orders(id);'.repeat(5),
  ])('rejects unsupported indexes: %s', (sql) => expect(() => validateIndexes(sql)).toThrow());
});

describe('real SQLite experiments', () => {
  let firstReport: Report;
  it.each(experiments)('runs $id with equal results and a real index plan', (experiment) => {
    const config: RunConfig = {
      experiment: experiment.id,
      title: experiment.title,
      sql: experiment.sql,
      indexes: experiment.indexes,
      scale: 10000,
      repetitions: 7,
    };
    const progress: number[] = [];
    const report = runExperiment(
      SQL,
      config,
      (_text, percent) => progress.push(percent),
      'vitest',
      'installed',
    );
    firstReport ??= report;
    expect(report.equivalent).toBe(true);
    expect(report.result.count).toBeGreaterThan(0);
    expect(report.baseline.samples).toHaveLength(7);
    expect(report.candidate.samples).toHaveLength(7);
    expect(report.candidate.plan.some((n) => /idx_orders_/i.test(n.detail))).toBe(true);
    expect(report.candidate.bytes).toBeGreaterThan(report.baseline.bytes);
    expect(report.writes!.baseline.samples).toHaveLength(5);
    expect(report.writes!.candidate.samples).toHaveLength(5);
    expect(report.environment.sqlite).toMatch(/^3\./);
    expect(progress.at(-1)).toBe(98);
  });
  it('exports the actual configuration, samples, plans and result preview', () => {
    const json = parseStored(serialize(firstReport)) as Report;
    expect(json.baseline.samples).toEqual(firstReport.baseline.samples);
    expect(markdown(json)).toContain(json.config.sql);
    expect(markdown(json)).toContain(json.baseline.plan[0].detail);
    expect(markdown(json)).toContain('Alternating AB/BA');
  });
  it('is deterministic and insert probes are rolled back without changing data', () => {
    const a = generateDatabase(SQL, 10000),
      b = generateDatabase(SQL, 10000);
    expect(a.export()).toEqual(b.export());
    a.exec('BEGIN');
    insertProbe(a, 10000);
    a.exec('ROLLBACK');
    expect(collect(a, 'SELECT COUNT(*) FROM orders').rows).toEqual([[10000]]);
    b.exec('CREATE INDEX only_b ON orders(customer_id)');
    expect(a.exec("SELECT name FROM sqlite_schema WHERE name='only_b'")).toEqual([]);
    a.close();
    b.close();
  });
  it('enforces read-only CTEs in SQLite, not only by a keyword filter', () => {
    const e = experiments[0];
    expect(() =>
      runExperiment(SQL, {
        experiment: e.id,
        title: e.title,
        sql: 'WITH x AS (SELECT 1) DELETE FROM orders',
        indexes: '',
        scale: 10000,
        repetitions: 7,
      }),
    ).toThrow(/readonly|read-only/i);
  });
  it('handles a valid CTE with nulls, blobs, duplicate rows and empty results', () => {
    const db = new SQL.Database();
    const result = collect(
      db,
      "WITH x AS (SELECT NULL AS n, x'0102' AS b UNION ALL SELECT NULL, x'0102') SELECT * FROM x",
    );
    expect(equalResults(result, result)).toBe(true);
    expect(result.rows[0][1]).toBeInstanceOf(Uint8Array);
    const decoded = parseStored(serialize(result)) as typeof result;
    expect(decoded.rows[0][1]).toBeInstanceOf(Uint8Array);
    expect(equalResults(result, decoded)).toBe(true);
    const empty = collect(db, 'SELECT 1 AS empty WHERE 0');
    expect(empty.columns).toEqual(['empty']);
    expect(empty.count).toBe(0);
    db.close();
  });
  it('caps retained results rather than silently timing truncated answers', () => {
    const db = new SQL.Database();
    expect(() =>
      collect(
        db,
        'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100001) SELECT x FROM n',
      ),
    ).toThrow(/100,000/);
    expect(() => collect(db, 'SELECT hex(zeroblob(6100000))')).toThrow(/12 MB/);
    db.close();
  });
  it('does not treat a nondeterministic result as a verified improvement', () => {
    const e = experiments[0];
    const report = runExperiment(SQL, {
      experiment: e.id,
      title: e.title,
      sql: 'SELECT random() AS random_value',
      indexes: '',
      scale: 10000,
      repetitions: 7,
    });
    expect(report.equivalent).toBe(false);
    expect(report.notes.join(' ')).toContain('RESULT MISMATCH');
  });
});

describe('evidence integrity', () => {
  it('compares unordered multisets without dropping duplicate counts', () => {
    const a = { columns: ['x'], rows: [[1], [1], [2]], count: 3 };
    expect(equalResults(a, { ...a, rows: [[2], [1], [1]] })).toBe(true);
    expect(equalResults(a, { ...a, rows: [[2], [2], [1]] })).toBe(false);
    expect(equalResults(a, { ...a, columns: ['other'] })).toBe(false);
  });
  it('calculates descriptive quantiles without changing the samples', () => {
    const samples = [5, 1, 3, 2, 4];
    expect(summarize(samples)).toEqual({ median: 3, q1: 2, q3: 4, p95: 4.8, min: 1, max: 5 });
    expect(samples).toEqual([5, 1, 3, 2, 4]);
    expect(() => summarize([])).toThrow();
    expect(() => summarize([NaN])).toThrow();
  });
  it('retains unfamiliar planner operations without inventing costs', () => {
    expect(explain('MATERIALIZE x').kind).toBe('other');
    expect(explain('SCAN x USING INDEX idx').kind).toBe('scan');
    expect(explain('USE TEMP B-TREE FOR ORDER BY').kind).toBe('sort');
  });
});
