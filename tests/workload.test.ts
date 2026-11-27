import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import type { SqlJsStatic } from 'sql.js';
import { createRequire } from 'node:module';
import { collect, equalResults, runExperiment } from '../src/engine/run';
import { runWorkload, weightedSummary } from '../src/engine/workload';
import { validateParameters, validateWorkload } from '../src/engine/parameters';
import { markdown, serialize, parseStored, isReport } from '../src/reporting';
import { applyScenario, createScenario, parseScenario } from '../src/scenario';
import { loadSqlite } from '../src/engine/imports';
import type { DatabaseAsset, Report, RunConfig, WorkloadCaseResult } from '../src/types';

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;
const config: RunConfig = {
  experiment: 'lookup',
  title: 'Verification',
  sql: 'SELECT :value AS value',
  parameters: { value: 42 },
  indexes: '',
  scale: 10000,
  repetitions: 7,
};
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
});
describe('lossless result values', () => {
  it('distinguishes adjacent unsafe integers, preserves signed limits and round trips exports', () => {
    const db = new SQL.Database();
    const a = collect(db, 'SELECT 9007199254740992 AS x'),
      b = collect(db, 'SELECT 9007199254740993 AS x');
    expect(a.rows[0][0]).toBe(9007199254740992n);
    expect(b.rows[0][0]).toBe(9007199254740993n);
    expect(equalResults(a, b)).toBe(false);
    const limits = collect(
      db,
      'SELECT -9223372036854775808 AS low, 9223372036854775807 AS high, 42 AS safe',
    );
    expect(limits.rows).toEqual([[-9223372036854775808n, 9223372036854775807n, 42]]);
    expect(equalResults(limits, parseStored(serialize(limits)) as typeof limits)).toBe(true);
    db.close();
  });
  it('does not collapse non-finite REALs into null', () => {
    const db = new SQL.Database();
    const a = collect(db, 'SELECT 1e999 AS x'),
      b = collect(db, 'SELECT NULL AS x');
    expect(equalResults(a, b)).toBe(false);
    expect((parseStored(serialize(a)) as typeof a).rows[0][0]).toBe(Infinity);
    db.close();
  });
  it('verifies large INTEGER results before and after real index creation', async () => {
    const db = new SQL.Database();
    db.exec(
      'CREATE TABLE ids(id INTEGER); INSERT INTO ids VALUES(9007199254740992),(9007199254740993),(-9223372036854775808),(9223372036854775807)',
    );
    const asset = await loadSqlite(SQL, db.export(), 'integers.sqlite');
    db.close();
    const report = runExperiment(
      SQL,
      {
        ...config,
        sourceId: asset.info.id,
        parameters: {},
        sql: 'SELECT id FROM ids ORDER BY id',
        indexes: 'CREATE INDEX idx_id ON ids(id)',
      },
      undefined,
      'test',
      'test',
      asset,
    );
    expect(report.equivalent).toBe(true);
    expect(report.result.rows).toEqual([
      [-9223372036854775808n],
      [9007199254740992n],
      [9007199254740993n],
      [9223372036854775807n],
    ]);
    expect(isReport(parseStored(serialize(report)))).toBe(true);
  });
});
describe('binding and workload measurement', () => {
  it('binds hostile-looking text as data and supports exact text CAST input', () => {
    const payload = "'; DROP TABLE orders; --";
    const report = runExperiment(SQL, { ...config, parameters: { value: payload } });
    expect(report.result.rows).toEqual([[payload]]);
    const exact = runExperiment(SQL, {
      ...config,
      sql: 'SELECT CAST(:value AS INTEGER) AS value',
      parameters: { value: '9223372036854775807' },
    });
    expect(exact.result.rows[0][0]).toBe(9223372036854775807n);
  });
  it('ignores quoted/commented pseudo-parameters and validates missing/unused/unsafe bindings', () => {
    expect(
      validateParameters('SELECT :x, \':ignore\', "a@b" FROM (SELECT 1 AS "a@b") -- :comment', {
        x: 1,
      }),
    ).toEqual({ x: 1 });
    expect(() => validateParameters('SELECT :x')).toThrow(/Missing/);
    expect(() => validateParameters('SELECT :x', { x: 1, y: 2 })).toThrow(/Unused/);
    expect(() => validateParameters('SELECT :x', { x: 9007199254740992 })).toThrow(/safe number/);
    expect(() => validateParameters('SELECT ?', {})).toThrow(/named/);
    expect(validateParameters('SELECT :x,:x', { x: null })).toEqual({ x: null });
  });
  it('shares a single index build, handles mixed failures, and withholds invalid aggregate ratios', () => {
    const report = runWorkload(SQL, {
      ...config,
      indexes: 'CREATE INDEX idx_customer ON orders(customer_id)',
      workload: [
        {
          id: 'q',
          name: 'Lookup',
          sql: 'SELECT * FROM orders WHERE customer_id=:id ORDER BY id',
          cases: [
            { id: 'a', label: '42', frequency: 10, parameters: { id: 42 } },
            { id: 'b', label: '999', frequency: 1, parameters: { id: 999 } },
          ],
        },
        {
          id: 'bad',
          name: 'Broken',
          sql: 'SELECT missing FROM orders',
          cases: [{ id: 'err', label: 'error', frequency: 1, parameters: {} }],
        },
      ],
    });
    expect(report.cases).toHaveLength(3);
    expect(report.cases[0].report?.equivalent).toBe(true);
    expect(report.cases[2].error).toContain('no such column');
    expect(report.summary).toBeNull();
    expect(report.equivalent).toBe(false);
    expect(report.cases[0].report?.candidate.buildMs).toBe(report.costs.buildMs);
    expect(report.cases[1].report?.writes).toBeNull();
    expect(isReport(parseStored(serialize(report)))).toBe(true);
  });
  it('calculates the ratio of weighted sums, never a mean of ratios', () => {
    const make = (a: number, b: number, frequency: number): WorkloadCaseResult => ({
      queryId: 'q',
      queryName: 'Q',
      caseId: String(a),
      label: 'C',
      frequency,
      parameters: {},
      report: {
        equivalent: true,
        baseline: { stats: { median: a } },
        candidate: { stats: { median: b } },
      } as Report,
    });
    const cases = [make(10, 1, 9), make(1, 10, 1)];
    const summary = weightedSummary(cases)!;
    expect(summary.weightedBaseline).toBe(91);
    expect(summary.weightedCandidate).toBe(19);
    expect(summary.baseline).toBe(9.1);
    expect(summary.candidate).toBe(1.9);
    expect(summary.ratio).toBe(91 / 19);
    cases[1].report!.equivalent = false;
    expect(weightedSummary(cases)).toBeNull();
  });
  it('runs all parameter cases with a valid aggregate and source-labelled Markdown', () => {
    const report = runWorkload(SQL, {
      ...config,
      workload: [
        {
          id: 'q',
          name: 'Value',
          sql: 'SELECT :value AS value',
          cases: [
            { id: 'a', label: 'one', frequency: 3, parameters: { value: 1 } },
            { id: 'b', label: 'two', frequency: 2, parameters: { value: 2 } },
          ],
        },
      ],
    });
    expect(report.equivalent).toBe(true);
    expect(report.summary?.frequency).toBe(5);
    expect(report.cases[1].report?.result.rows).toEqual([[2]]);
    expect(markdown(report)).toContain('Weighted mean baseline');
    expect(() =>
      validateWorkload([
        {
          id: 'q',
          name: 'x',
          sql: 'SELECT 1',
          cases: [{ id: 'a', label: 'zero', frequency: 0, parameters: {} }],
        },
      ]),
    ).toThrow(/frequency/);
  });
});
describe('versioned scenarios', () => {
  it('enforces the file byte budget on multibyte text and validates inactive workload bindings', () => {
    expect(() => parseScenario('語'.repeat(100001))).toThrow(/300 KB/);
    const scenario = createScenario(config, null);
    const settings = {
      ...scenario.settings,
      parameters: { value: {} },
      workload: [
        {
          id: 'q',
          name: 'Count',
          sql: 'SELECT 1',
          cases: [{ id: 'c', label: 'Case', frequency: 1, parameters: {} }],
        },
      ],
    };
    expect(() => parseScenario(JSON.stringify({ ...scenario, settings }))).toThrow(/safe number/);
  });
  it('limits case counts, rejects unsafe IDs, and bounds replay index definitions', () => {
    const query = {
      id: 'q',
      name: 'Q',
      sql: 'SELECT 1',
      cases: Array.from({ length: 8 }, (_, i) => ({
        id: 'c' + i,
        label: 'C' + i,
        frequency: 1,
        parameters: {},
      })),
    };
    expect(() =>
      validateWorkload(Array.from({ length: 4 }, (_, i) => ({ ...query, id: 'q' + i }))),
    ).toThrow(/24/);
    expect(() => validateWorkload([{ ...query, id: '__proto__' }])).toThrow(/unique ID/);
    const s = createScenario(config, null);
    expect(() =>
      parseScenario(
        JSON.stringify({
          ...s,
          settings: { ...s.settings, indexes: 'CREATE INDEX x ON orders(id);'.repeat(5) },
        }),
      ),
    ).toThrow(/CREATE INDEX/);
    expect(parseScenario('\uFEFF' + JSON.stringify(s)).format).toBe('querylens/scenario-v1');
  });
  it('round trips sample settings without including results and always applies session-only', () => {
    const scenario = createScenario(config, null);
    const parsed = parseScenario(JSON.stringify(scenario));
    const applied = applyScenario(parsed, null);
    expect(applied.parameters).toEqual(config.parameters);
    expect(applied.sessionOnly).toBe(true);
    expect(applied.sourceId).toBeUndefined();
    expect(JSON.stringify(scenario)).not.toContain('rows');
  });
  it('rejects future formats, excess payloads, invalid frequencies and arbitrary fields', () => {
    const s = createScenario(config, null);
    expect(() => parseScenario(JSON.stringify({ ...s, format: 'future' }))).toThrow(/format/);
    expect(() => parseScenario(JSON.stringify({ ...s, bytes: [1, 2] }))).toThrow(/Unknown/);
    expect(() => parseScenario(' '.repeat(300001))).toThrow(/limit/);
    expect(() =>
      parseScenario(JSON.stringify({ ...s, source: { ...s.source, generator: 'future' } })),
    ).toThrow(/generator/);
    expect(() =>
      parseScenario(
        JSON.stringify({ ...s, settings: { ...s.settings, parameters: { value: true } } }),
      ),
    ).toThrow(/safe number/);
  });
  it('requires exact source hash and never substitutes another file with the same name', () => {
    const asset = { info: { id: 'a'.repeat(64), name: 'same.sqlite' } } as DatabaseAsset;
    const scenario = createScenario({ ...config, sourceId: asset.info.id }, asset);
    expect(() => applyScenario(scenario, null)).toThrow(/Source mismatch/);
    expect(() =>
      applyScenario(scenario, { info: { ...asset.info, id: 'b'.repeat(64) } } as DatabaseAsset),
    ).toThrow(/Source mismatch/);
    expect(applyScenario(scenario, asset).sourceId).toBe(asset.info.id);
  });
});
