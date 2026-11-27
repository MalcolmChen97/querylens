import Papa from 'papaparse';
import type { Database, SqlJsStatic } from 'sql.js';
import type { CsvOptions, CsvPreview, CsvType, DatabaseAsset, TableInfo } from '../types';

export const MAX_DATABASE_BYTES = 25 * 1024 * 1024;
export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const quoteIdentifier = (name: string): string => `"${name.replaceAll('"', '""')}"`;
export function validateIdentifier(name: string): void {
  if (!name.trim() || name.includes('\0') || name.length > 128)
    throw new Error('Use a non-empty name of at most 128 characters, without NUL characters.');
}

function inferType(values: string[]): CsvType {
  const present = values.filter((value) => value !== '');
  if (!present.length) return 'TEXT';
  if (
    present.every((value) => /^-?(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value)))
  )
    return 'INTEGER';
  if (
    present.every(
      (value) =>
        /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value) &&
        Number.isFinite(Number(value)) &&
        Math.abs(Number(value)) <= Number.MAX_SAFE_INTEGER,
    )
  )
    return 'REAL';
  return 'TEXT';
}

export function parseCsv(bytes: Uint8Array, delimiter = ''): CsvPreview & { allRows: string[][] } {
  if (!bytes.length || bytes.length > MAX_CSV_BYTES)
    throw new Error('CSV/TSV files must be non-empty and no larger than 10 MiB.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Save this dataset as UTF-8 CSV or TSV, then select it again.');
  }
  if (text.includes('\0'))
    throw new Error('This is not a text CSV/TSV file. For SQLite, select a .db or .sqlite file.');
  if (!['', ',', ';', '\t', '|'].includes(delimiter)) throw new Error('Unsupported delimiter.');
  const rows: string[][] = [];
  let headers: string[] = [];
  let detectedDelimiter = delimiter || ',';
  Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: true,
    dynamicTyping: false,
    step(record) {
      const error = record.errors.find((issue) => issue.code !== 'UndetectableDelimiter');
      if (error)
        throw new Error(
          `CSV parsing failed at record ${headers.length ? rows.length + 2 : 1}: ${error.message}`,
        );
      detectedDelimiter = record.meta.delimiter;
      const fields = record.data;
      if (
        fields.length > 128 ||
        rows.length >= 100000 ||
        (rows.length + 1) * headers.length > 2000000
      )
        throw new Error('Dataset limit: 100,000 records, 128 columns and 2 million cells.');
      if (!headers.length) {
        headers = fields;
        headers.forEach(validateIdentifier);
        if (new Set(headers.map((name) => name.toLowerCase())).size !== headers.length)
          throw new Error(
            'Column headers must be unique. Rename duplicate headers in the source file.',
          );
      } else {
        if (fields.length !== headers.length)
          throw new Error(
            `Record ${rows.length + 2} has ${fields.length} fields; expected ${headers.length}. Check the delimiter or quoted fields.`,
          );
        rows.push(fields);
      }
    },
  });
  if (!rows.length) throw new Error('The dataset needs a header row and at least one data row.');
  return {
    columns: headers.map((name, i) => ({ name, type: inferType(rows.map((row) => row[i])) })),
    rows: rows.slice(0, 8),
    count: rows.length,
    delimiter: detectedDelimiter,
    allRows: rows,
  };
}

export function inspectSchema(db: Database): TableInfo[] {
  const objects =
    db.exec(
      "SELECT name,type FROM sqlite_schema WHERE type IN ('table','view') AND lower(name) NOT GLOB 'sqlite_*' ORDER BY type,name LIMIT 101",
    )[0]?.values ?? [];
  if (objects.length > 100) throw new Error('This workspace supports up to 100 tables and views.');
  return objects.map(([rawName, kind]) => {
    const name = String(rawName);
    const columns = (db.exec(`PRAGMA table_xinfo(${quoteIdentifier(name)})`)[0]?.values ?? [])
      .filter((row) => Number(row[6]) !== 1)
      .map((row) => ({
        name: String(row[1]),
        type: String(row[2]) || 'ANY',
        notNull: Boolean(row[3]),
        primaryKey: Boolean(row[5]),
      }));
    const indexes = (
      db.exec(
        "SELECT name,sql FROM sqlite_schema WHERE type='index' AND tbl_name=? ORDER BY name",
        [name],
      )[0]?.values ?? []
    ).map((row) => ({ name: String(row[0]), sql: row[1] === null ? null : String(row[1]) }));
    const rows =
      kind === 'table'
        ? Number(db.exec(`SELECT COUNT(*) FROM ${quoteIdentifier(name)}`)[0].values[0][0])
        : null;
    return { name, kind: kind as 'table' | 'view', columns, rows, indexes };
  });
}

export async function describeDatabase(
  db: Database,
  name: string,
  kind: 'sqlite' | 'csv',
  warnings: string[] = [],
): Promise<DatabaseAsset> {
  const tables = inspectSchema(db);
  if (!tables.length) throw new Error('The database has no user tables or views.');
  const bytes = db.export();
  if (bytes.length > MAX_DATABASE_BYTES)
    throw new Error('The resulting database exceeds 25 MiB. Import a smaller dataset.');
  const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer);
  const id = Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, '0')).join(
    '',
  );
  return { info: { id, name, kind, bytes: bytes.length, tables, warnings }, bytes };
}

export async function loadSqlite(
  SQL: SqlJsStatic,
  bytes: Uint8Array,
  name: string,
): Promise<DatabaseAsset> {
  if (bytes.length > MAX_DATABASE_BYTES)
    throw new Error('SQLite files must be no larger than 25 MiB.');
  if (new TextDecoder().decode(bytes.slice(0, 16)) !== 'SQLite format 3\0')
    throw new Error(
      'This is not a standalone SQLite 3 database. SQL dumps, encrypted databases and WAL files are not supported.',
    );
  const db = new SQL.Database(bytes);
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    const check = db.exec('PRAGMA quick_check(1)')[0]?.values;
    if (check?.length !== 1 || check[0][0] !== 'ok')
      throw new Error('SQLite integrity check failed. Export a clean database and try again.');
    const asset = await describeDatabase(
      db,
      name,
      'sqlite',
      bytes[18] === 2
        ? [
            'WAL-mode file: only data committed into this standalone file is available. Checkpoint the source before exporting.',
          ]
        : [],
    );
    // Fingerprint the original bytes, not a sql.js re-export, for source provenance.
    const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer);
    asset.info.id = Array.from(new Uint8Array(digest), (value) =>
      value.toString(16).padStart(2, '0'),
    ).join('');
    asset.bytes = bytes;
    asset.info.bytes = bytes.length;
    return asset;
  } finally {
    db.close();
  }
}

function convert(
  value: string,
  type: CsvType,
  emptyAsNull: boolean,
  record: number,
  name: string,
): string | number | null {
  if (value === '' && emptyAsNull) return null;
  if (type === 'TEXT') return value;
  const valid =
    type === 'INTEGER'
      ? /^-?(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))
      : /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value) &&
        Number.isFinite(Number(value)) &&
        Math.abs(Number(value)) <= Number.MAX_SAFE_INTEGER;
  if (!valid)
    throw new Error(
      `Record ${record}, column "${name}": "${value.slice(0, 60)}" cannot be imported as ${type}. Choose TEXT to preserve it.`,
    );
  return Number(value);
}

export async function importCsv(
  SQL: SqlJsStatic,
  bytes: Uint8Array,
  name: string,
  options: CsvOptions,
  base?: DatabaseAsset,
): Promise<DatabaseAsset> {
  const parsed = parseCsv(bytes, options.delimiter);
  const columns = options.columns ?? parsed.columns;
  validateIdentifier(options.table);
  if (/^sqlite_/i.test(options.table)) throw new Error('Table names must not start with sqlite_.');
  if (
    columns.length !== parsed.columns.length ||
    columns.some((column) => !['TEXT', 'INTEGER', 'REAL'].includes(column.type))
  )
    throw new Error('The column configuration does not match this file.');
  columns.forEach((column) => validateIdentifier(column.name));
  if (new Set(columns.map((column) => column.name.toLowerCase())).size !== columns.length)
    throw new Error('Column names must be unique.');
  const db = base ? new SQL.Database(base.bytes) : new SQL.Database();
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    const exists = db.exec('SELECT name FROM sqlite_schema WHERE name = ? COLLATE NOCASE', [
      options.table,
    ])[0];
    if (exists?.values.length)
      throw new Error(`"${options.table}" already exists. Choose another table name.`);
    db.exec('BEGIN');
    try {
      db.exec(
        `CREATE TABLE ${quoteIdentifier(options.table)} (${columns.map((column) => `${quoteIdentifier(column.name)} ${column.type}`).join(', ')})`,
      );
      const stmt = db.prepare(
        `INSERT INTO ${quoteIdentifier(options.table)} VALUES (${columns.map(() => '?').join(',')})`,
      );
      try {
        parsed.allRows.forEach((row, i) =>
          stmt.run(
            row.map((value, j) =>
              convert(value, columns[j].type, options.emptyAsNull, i + 2, columns[j].name),
            ),
          ),
        );
      } finally {
        stmt.free();
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return await describeDatabase(
      db,
      base ? `${base.info.name} + ${options.table}` : name,
      'csv',
      base?.info.warnings,
    );
  } finally {
    db.close();
  }
}
