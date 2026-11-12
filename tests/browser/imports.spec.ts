import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import initSqlJs from 'sql.js';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const csv = Buffer.from(
  'code,city,amount\n' +
    Array.from(
      { length: 2000 },
      (_, i) =>
        `${String(i).padStart(5, '0')},${i === 42 ? 'PRIVATE_SENTINEL_42' : `City ${i % 100}`},${i * 10}`,
    ).join('\n'),
);
async function file(page: Page, name: string, buffer: Buffer) {
  await page.getByRole('button', { name: 'Import data', exact: true }).click();
  await page
    .getByLabel('Database or dataset file', { exact: true })
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
}
async function run(page: Page) {
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText('Comparison complete.', { exact: true })).toBeVisible({
    timeout: 30000,
  });
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('closing an import during file reading cannot replace the active source later', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return read.call(this);
    };
  });
  await page.reload();
  await file(page, 'cancelled.csv', csv);
  await page.getByRole('button', { name: 'Close import' }).click();
  await expect(page.locator('.import-panel')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator('.source-name')).toHaveText('Commerce example');
});

test('CSV preview, index builder, private comparisons, downloads and reload privacy', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:4173') && !request.url().startsWith('blob:'))
      requests.push(request.url());
  });
  await file(page, 'contacts.csv', csv);
  await expect(page.getByLabel('Column 1 type')).toHaveValue('TEXT');
  await expect(page.getByLabel('Column 3 type')).toHaveValue('INTEGER');
  await expect(page.getByRole('table')).toContainText('00000');
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await expect(page.locator('.source-name')).toHaveText('contacts.csv');
  await expect(page.locator('.schema-tree')).toContainText('2,000');
  await page
    .getByLabel('SQL query', { exact: true })
    .fill("SELECT * FROM contacts WHERE city = 'PRIVATE_SENTINEL_42' ORDER BY code");
  await page.getByRole('button', { name: 'Build index', exact: true }).click();
  await page.getByRole('checkbox', { name: 'city', exact: true }).check();
  await page.getByRole('button', { name: 'Add definition', exact: true }).click();
  await expect(page.getByLabel('Candidate indexes', { exact: true })).toHaveValue(
    /idx_contacts_city/,
  );
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await run(page);
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Candidate query plan' })).toContainText(
    'idx_contacts_city',
  );
  await page.getByRole('button', { name: 'Measurements', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Not measured', exact: true })).toHaveCount(2);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON report', exact: true }).click();
  const exported = JSON.parse(await readFile((await (await downloadPromise).path())!, 'utf8'));
  expect(exported.source.name).toBe('contacts.csv');
  expect(exported.source.id).toMatch(/^[a-f0-9]{64}$/);
  expect(exported.writes).toBeNull();
  expect(exported.result.rows[0]).toContain('PRIVATE_SENTINEL_42');
  const savePromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save database copy' }).click();
  const saved = await readFile((await (await savePromise).path())!);
  expect(saved.subarray(0, 16).toString()).toBe('SQLite format 3\0');
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(storage).not.toContain('PRIVATE_SENTINEL');
  expect(storage).not.toContain('contacts.csv');
  expect(requests).toEqual([]);
  await page.reload();
  await expect(page.locator('.source-name')).toHaveText('Commerce example');
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.getByRole('heading', { name: 'No comparisons yet' })).toBeVisible();
});

test('SQLite files preserve existing indexes, arbitrary names and views', async ({ page }) => {
  const SQL = await initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });
  const db = new SQL.Database();
  db.exec(
    'CREATE TABLE "ticket data" ("ticket id" INTEGER PRIMARY KEY, category TEXT); CREATE INDEX existing_category ON "ticket data"(category); INSERT INTO "ticket data" VALUES(1,\'Open\'),(2,\'Closed\'); CREATE VIEW totals AS SELECT count(*) AS total FROM "ticket data";',
  );
  const buffer = Buffer.from(db.export());
  db.close();
  await file(page, 'tickets.sqlite', buffer);
  await expect(page.locator('.source-name')).toHaveText('tickets.sqlite');
  await expect(page.locator('.schema-tree')).toContainText('ticket data');
  await expect(page.locator('.schema-tree')).toContainText('totals');
  await page.locator('.existing-indexes > summary').click();
  await expect(page.locator('.existing-indexes')).toContainText('existing_category');
  await run(page);
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('Closed');
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
});

test('CSV delimiter, conversion errors, append tables and collisions have recovery paths', async ({
  page,
}) => {
  await file(page, 'first.csv', Buffer.from('id;value\n1;Ada\n2;Bob'));
  await expect(page.getByLabel('CSV delimiter')).toHaveValue(';');
  await page.getByLabel('Column 2 type').selectOption('INTEGER');
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('cannot be imported');
  await page.getByLabel('Column 2 type').selectOption('TEXT');
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await expect(page.locator('.source-name')).toHaveText('first.csv');
  await file(page, 'second.tsv', Buffer.from('id\tlabel\n1\tOne\n2\tTwo'));
  await page.getByLabel('Import destination').selectOption('append');
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await expect(page.locator('.schema-tree')).toContainText('first');
  await expect(page.locator('.schema-tree')).toContainText('second');
  await file(page, 'first.csv', Buffer.from('id\n3'));
  await page.getByLabel('Import destination').selectOption('append');
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('already exists');
  await page.getByRole('button', { name: 'Close import' }).click();
  await page
    .getByLabel('SQL query', { exact: true })
    .fill('SELECT f.value, s.label FROM first f JOIN second s ON f.id=s.id ORDER BY f.id');
  await run(page);
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
});

test('wrong and corrupt files can be replaced; import and report fit mobile', async ({
  page,
}, testInfo) => {
  await file(page, 'broken.db', Buffer.from('not a database'));
  await expect(page.getByRole('alert')).toContainText('not a standalone SQLite');
  await page
    .getByLabel('Database or dataset file')
    .setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('x,x\n1,2') });
  await expect(page.getByRole('alert')).toContainText('must be unique');
  await page
    .getByLabel('Database or dataset file')
    .setInputFiles({ name: 'wide.csv', mimeType: 'text/csv', buffer: csv });
  await expect(page.getByRole('table')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('import-390.png'), fullPage: true });
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await run(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('imported-report-390.png'), fullPage: true });
});
