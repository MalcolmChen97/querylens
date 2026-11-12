import type { Database, SqlJsStatic } from 'sql.js';
export const SEED = 5042;
export const GENERATOR = 'orders-v1';
export const INSERT_BATCH = 200;

export function generateDatabase(SQL: SqlJsStatic, size: number): Database {
  const db = new SQL.Database();
  db.exec(`
    PRAGMA automatic_index=OFF;
    CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL);
    CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
      product_id INTEGER NOT NULL REFERENCES products(id), status TEXT NOT NULL,
      created_at TEXT NOT NULL, total_cents INTEGER NOT NULL);
    BEGIN;
  `);
  let state = SEED;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const countries = ['TR', 'DE', 'GB', 'US', 'JP'];
  const categories = ['Books', 'Electronics', 'Home', 'Outdoors'];
  let statement = db.prepare('INSERT INTO customers VALUES (?, ?, ?)');
  for (let id = 1; id <= 1000; id++)
    statement.run([
      id,
      `Customer ${String(id).padStart(4, '0')}`,
      countries[Math.floor(random() * countries.length)],
    ]);
  statement.free();
  statement = db.prepare('INSERT INTO products VALUES (?, ?, ?)');
  for (let id = 1; id <= 200; id++) statement.run([id, `Product ${id}`, categories[id % 4]]);
  statement.free();
  statement = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)');
  const start = Date.UTC(2024, 0, 1);
  for (let id = 1; id <= size; id++) {
    const customer = 1 + Math.floor(random() * 1000);
    const product = 1 + Math.floor(random() * 200);
    const statusRoll = random();
    const status = statusRoll < 0.05 ? 'pending' : statusRoll < 0.15 ? 'cancelled' : 'paid';
    const date = new Date(start + Math.floor(random() * 730) * 86400000).toISOString().slice(0, 10);
    statement.run([id, customer, product, status, date, 500 + Math.floor(random() * 99500)]);
  }
  statement.free();
  db.exec('COMMIT; ANALYZE;');
  return db;
}

export function databaseBytes(db: Database): number {
  return (
    Number(db.exec('PRAGMA page_count')[0].values[0][0]) *
    Number(db.exec('PRAGMA page_size')[0].values[0][0])
  );
}

export function insertProbe(db: Database, size: number): void {
  const statement = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)');
  try {
    for (let i = 1; i <= INSERT_BATCH; i++)
      statement.run([
        size + i,
        42,
        (i % 200) + 1,
        i % 2 ? 'paid' : 'pending',
        '2026-01-01',
        1000 + i,
      ]);
  } finally {
    statement.free();
  }
}
