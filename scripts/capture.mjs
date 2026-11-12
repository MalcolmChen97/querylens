import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.goto('http://127.0.0.1:4173/');
  await mkdir('docs/screenshots', { recursive: true });
  await page.getByRole('button', { name: 'Import data', exact: true }).click();
  const csv =
    'order_id,customer_id,region,total_cents\n' +
    Array.from(
      { length: 8000 },
      (_, i) =>
        `${i + 1},${(i % 200) + 1},${['West', 'East', 'North', 'South'][i % 4]},${1000 + i * 3}`,
    ).join('\n');
  await page
    .getByLabel('Database or dataset file')
    .setInputFiles({ name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Import dataset', exact: true }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/data-import.png' });
  await page.getByRole('button', { name: 'Import dataset', exact: true }).click();
  await page
    .getByLabel('SQL query', { exact: true })
    .fill(
      'SELECT order_id, customer_id, total_cents\nFROM sales\nWHERE customer_id = 42\nORDER BY order_id;',
    );
  await page
    .getByLabel('Candidate indexes', { exact: true })
    .fill('CREATE INDEX idx_sales_customer\nON sales(customer_id, order_id);');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await page.getByText('Results verified', { exact: true }).waitFor({ timeout: 30000 });
  await mkdir('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/workbench.png' });
  await page.getByRole('button', { name: 'Query plans', exact: true }).click();
  await page.locator('.evidence').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'docs/screenshots/query-plans.png' });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.screenshot({ path: 'docs/screenshots/mobile.png', fullPage: true });
} finally {
  await browser.close();
}
