import { chromium } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto('http://127.0.0.1:4173/');
  await page.getByLabel('Scenario file').setInputFiles({
    name: 'customer-workload.qlens.json',
    mimeType: 'application/json',
    buffer: await readFile('examples/customer-workload.qlens.json'),
  });
  await mkdir('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/scenario-preview.png', fullPage: true });
  await page.getByRole('button', { name: 'Apply scenario' }).click();
  await page.screenshot({ path: 'docs/screenshots/workload-editor.png', fullPage: true });
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await page.getByRole('region', { name: 'Workload report' }).waitFor({ timeout: 30000 });
  await page.locator('.workload-impact summary').click();
  await page.locator('.plan-changes summary').click();
  await page
    .getByRole('region', { name: 'Workload report' })
    .screenshot({ path: 'docs/screenshots/workload-results.png' });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.screenshot({ path: 'docs/screenshots/workload-mobile.png', fullPage: true });
} finally {
  await browser.close();
}
