import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import type { SqlJsStatic } from 'sql.js';
import { createRequire } from 'node:module';
import {
  importCsv,
  loadSqlite,
  MAX_CSV_BYTES,
  MAX_DATABASE_BYTES,
  parseCsv,
  quoteIdentifier,
} from '../src/engine/imports';
import { collect, runExperiment } from '../src/engine/run';
import { validateIndexes } from '../src/engine/validation';
import { markdown } from '../src/reporting';
import type { RunConfig } from '../src/types';

const require = createRequire(import.meta.url);
const encode = (text: string) => new TextEncoder().encode(text);
let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
});

describe('CSV preview and conversion', () => {
  it('retains legal table names starting with sqlite when the next character is not an underscore', async () => {
    const db = new SQL.Database();
    try {
      db.exec('CREATE TABLE sqliteSales(id INTEGER PRIMARY KEY AUTOINCREMENT)');
      const asset = await loadSqlite(SQL, db.export(), 'inventory.sqlite');
      expect(asset.info.tables.map((table) => table.name)).toEqual(['sqliteSales']);
    } finally {
      db.close();
    }
  });
  it('handles UTF-8 BOM, multiline quotes, delimiters, escaped quotes and a trailing newline', () => {
    const preview = parseCsv(
      encode(
        '\ufeffid;name;description\r\n001;İstanbul;"two\r\nlines"\r\n002;"O\'Reilly";"a ""quote"""\r\n',
      ),
      ';',
    );
    expect(preview.count).toBe(2);
    expect(preview.columns[0]).toEqual({ name: 'id', type: 'TEXT' });
    expect(preview.rows[0][2]).toBe('two\r\nlines');
    expect(preview.rows[1][2]).toBe('a "quote"');
    expect(parseCsv(encode('id\tvalue\n1\tx'), '\t').columns).toHaveLength(2);
  });
  it('infers only safe numeric conversions across the complete file', () => {
    const parsed = parseCsv(
      encode(
        'code,big,int,real,mixed\n001,9007199254740993,3,1.25,4\n002,9007199254740995,-2,2.5,text',
      ),
    );
    expect(parsed.columns.map((column) => column.type)).toEqual([
      'TEXT',
      'TEXT',
      'INTEGER',
      'REAL',
      'TEXT',
    ]);
  });
  it.each(['', 'header\n', 'x,x\n1,2', ',value\n1,2', 'a,b\n1,2,3', 'a,b\n"not closed,2'])(
    'rejects invalid or ambiguous records: %s',
    (text) => expect(() => parseCsv(encode(text))).toThrow(),
  );
  it('rejects invalid UTF-8, binary files and size/shape limits', () => {
    expect(() => parseCsv(new Uint8Array([255, 255]))).toThrow(/UTF-8/);
    expect(() => parseCsv(encode('a\0b'))).toThrow(/not a text/);
    expect(() => parseCsv(new Uint8Array(MAX_CSV_BYTES + 1))).toThrow(/10 MiB/);
    expect(() =>
      parseCsv(
        encode(
          Array.from({ length: 129 }, (_, i) => `c${i}`).join(',') +
            '\n' +
            Array(129).fill('x').join(','),
        ),
      ),
    ).toThrow(/128 columns/);
    expect(() => parseCsv(encode('id\n' + '1\n'.repeat(100001)))).toThrow(/100,000/);
  });
  it('imports explicit types, identifiers, NULLs and escaped text without executing data', async () => {
    const asset = await importCsv(
      SQL,
      encode('id,city,note\n001,Ankara,\n002,İzmir,"DROP TABLE orders;"'),
      'cities.csv',
      { table: 'city data', delimiter: ',', emptyAsNull: true },
    );
    const db = new SQL.Database(asset.bytes);
    expect(collect(db, 'SELECT * FROM "city data" ORDER BY id').rows).toEqual([
      ['001', 'Ankara', null],
      ['002', 'İzmir', 'DROP TABLE orders;'],
    ]);
    expect(asset.info.tables[0].columns[0].type).toBe('TEXT');
    expect(asset.info.id).toMatch(/^[a-f0-9]{64}$/);
    db.close();
  });
  it('preserves empty strings when requested and rejects incompatible manual types', async () => {
    const bytes = encode('id,value\n1,\n2,x');
    const asset = await importCsv(SQL, bytes, 'x.csv', {
      table: 'x',
      delimiter: ',',
      emptyAsNull: false,
    });
    const db = new SQL.Database(asset.bytes);
    expect(collect(db, 'SELECT value FROM x WHERE id=1').rows).toEqual([['']]);
    db.close();
    await expect(
      importCsv(SQL, bytes, 'x.csv', {
        table: 'x',
        delimiter: ',',
        emptyAsNull: true,
        columns: [
          { name: 'id', type: 'INTEGER' },
          { name: 'value', type: 'INTEGER' },
        ],
      }),
    ).rejects.toThrow(/cannot be imported/);
  });
  it('adds independent tables atomically and preserves the existing asset after failures', async () => {
    const first = await importCsv(SQL, encode('id\n1\n2'), 'first.csv', {
      table: 'first',
      delimiter: ',',
      emptyAsNull: true,
    });
    const before = first.bytes.slice();
    const second = await importCsv(
      SQL,
      encode('name\nAda'),
      'second.csv',
      { table: 'second', delimiter: ',', emptyAsNull: true },
      first,
    );
    expect(second.info.tables.map((table) => table.name)).toEqual(['first', 'second']);
    await expect(
      importCsv(
        SQL,
        encode('id\n3'),
        'collision.csv',
        { table: 'FIRST', delimiter: ',', emptyAsNull: true },
        first,
      ),
    ).rejects.toThrow(/already exists/);
    await expect(
      importCsv(
        SQL,
        encode('id\nx'),
        'fail.csv',
        {
          table: 'failed',
          delimiter: ',',
          emptyAsNull: true,
          columns: [{ name: 'id', type: 'INTEGER' }],
        },
        first,
      ),
    ).rejects.toThrow();
    expect(first.bytes).toEqual(before);
  });
});

describe('uploaded SQLite comparisons', () => {
  async function fixture() {
    const db = new SQL.Database();
    db.exec(
      'CREATE TABLE "sales data" ("order id" INTEGER PRIMARY KEY, "customer name" TEXT, amount INTEGER); CREATE INDEX existing_amount ON "sales data" (amount); BEGIN',
    );
    const stmt = db.prepare('INSERT INTO "sales data" VALUES (?,?,?)');
    for (let i = 1; i <= 2000; i++) stmt.run([i, `Customer ${i % 100}`, i * 10]);
    stmt.free();
    db.exec('COMMIT; CREATE VIEW summary AS SELECT COUNT(*) AS total FROM "sales data"');
    const bytes = db.export();
    db.close();
    return { bytes, asset: await loadSqlite(SQL, bytes, 'sales.sqlite') };
  }
  it('loads schema, views, existing indexes and the exact source fingerprint', async () => {
    const { asset, bytes } = await fixture();
    expect(asset.bytes).toEqual(bytes);
    expect(asset.info.tables.find((table) => table.name === 'sales data')?.rows).toBe(2000);
    expect(asset.info.tables.find((table) => table.name === 'summary')?.kind).toBe('view');
    expect(asset.info.tables[0].indexes[0].name).toBe('existing_amount');
    const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer);
    expect(asset.info.id).toBe(
      Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join(''),
    );
  });
  it('benchmarks arbitrary quoted columns, preserves original indexes and omits invented write probes', async () => {
    const { asset, bytes } = await fixture();
    const config: RunConfig = {
      experiment: 'custom',
      title: 'sales.sqlite',
      sourceId: asset.info.id,
      scale: 50000,
      repetitions: 7,
      sql: 'SELECT * FROM "sales data" WHERE "customer name" = \'Customer 42\' ORDER BY "order id"',
      indexes: 'CREATE INDEX "customer lookup" ON "sales data" ("customer name");',
    };
    const report = runExperiment(SQL, config, undefined, 'test', 'installed', asset);
    expect(report.equivalent).toBe(true);
    expect(report.writes).toBeNull();
    expect(report.candidate.plan.some((node) => node.detail.includes('customer lookup'))).toBe(
      true,
    );
    expect(report.source?.id).toBe(asset.info.id);
    expect(report.environment.seed).toBeNull();
    expect(markdown(report)).toContain(asset.info.id);
    expect(markdown(report)).not.toContain('Orders:');
    expect(asset.bytes).toEqual(bytes);
    const db = new SQL.Database(bytes);
    expect(db.exec("SELECT name FROM sqlite_schema WHERE name='customer lookup'")).toEqual([]);
    expect(
      db.exec("SELECT name FROM sqlite_schema WHERE name='existing_amount'")[0].values,
    ).toHaveLength(1);
    db.close();
  });
  it('validates real identifiers and rejects unsupported definitions or absent sources', async () => {
    const { asset } = await fixture();
    expect(
      validateIndexes(
        'CREATE INDEX "x" ON "sales data" ("customer name" DESC) WHERE "customer name" = \'O\'\'Reilly\'',
        asset.info.tables,
      ),
    ).toHaveLength(1);
    expect(() =>
      validateIndexes('CREATE INDEX x ON "sales data" (missing)', asset.info.tables),
    ).toThrow(/Unknown index column/);
    expect(() => validateIndexes('CREATE INDEX x ON summary(total)', asset.info.tables)).toThrow(
      /Unknown index table/,
    );
    expect(() =>
      runExperiment(SQL, {
        experiment: 'custom',
        title: 'missing',
        sourceId: 'gone',
        sql: 'SELECT 1',
        indexes: '',
        scale: 50000,
        repetitions: 7,
      }),
    ).toThrow(/Load the database/);
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
  });
  it('rejects corrupt, wrong-format, empty and oversize inputs', async () => {
    await expect(loadSqlite(SQL, encode('not SQLite'), 'x.db')).rejects.toThrow(/not a standalone/);
    await expect(loadSqlite(SQL, new Uint8Array(MAX_DATABASE_BYTES + 1), 'x.db')).rejects.toThrow(
      /25 MiB/,
    );
    await expect(
      loadSqlite(SQL, encode('SQLite format 3\0' + 'corrupt'), 'x.db'),
    ).rejects.toThrow();
    const db = new SQL.Database();
    db.exec('PRAGMA user_version=1');
    const bytes = db.export();
    db.close();
    await expect(loadSqlite(SQL, bytes, 'empty.db')).rejects.toThrow(/no user tables/);
  });
});
