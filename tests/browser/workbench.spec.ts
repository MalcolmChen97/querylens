import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { experiments } from '../../src/data/experiments';

async function run(page: Page) {
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText('Comparison complete.')).toBeVisible({ timeout: 30000 });
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('all five experiments use actual SQLite and export inspectable evidence', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const foreignRequests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:4173') && !request.url().startsWith('blob:'))
      foreignRequests.push(request.url());
  });
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page.locator('.examples-list > summary').click();
  for (const experiment of experiments) {
    await page
      .getByRole('button', { name: new RegExp(experiment.short.replace('&', '&')) })
      .click();
    await run(page);
    await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Query plans', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Candidate query plan' })).toContainText(
      'idx_orders_',
    );
    await page.getByRole('button', { name: 'Results', exact: true }).click();
    await expect(page.getByText(/verification used the complete result/)).toBeVisible();
  }
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON report', exact: true }).click();
  const download = await downloadPromise;
  const report = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(report.format).toBe('querylens/v2');
  expect(report.config.experiment).toBe('partial');
  expect(report.baseline.samples).toHaveLength(7);
  expect(
    report.candidate.plan.some((n: { detail: string }) => n.detail.includes('idx_orders_pending')),
  ).toBeTruthy();
  const mdPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown' }).click();
  const md = await mdPromise;
  expect(await readFile((await md.path())!, 'utf8')).toContain('## Method and limits');
  expect(errors).toEqual([]);
  expect(foreignRequests).toEqual([]);
});

test('invalid SQL, write attempts, reset and nondeterministic results have recovery paths', async ({
  page,
}) => {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page.getByLabel('SQL query', { exact: true }).fill('SELECT missing_column FROM orders');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByRole('alert')).toContainText('no such column');
  await page
    .getByLabel('SQL query', { exact: true })
    .fill('WITH x AS (SELECT 1) DELETE FROM orders');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByRole('alert')).toContainText(/readonly|read-only/);
  await page.getByRole('button', { name: 'Reset SQL' }).click();
  await run(page);
  await page.getByLabel('SQL query', { exact: true }).fill('SELECT random() AS noise');
  await expect(page.getByText(/Settings changed/)).toBeVisible();
  await run(page);
  await expect(
    page.getByText('Results differ — comparison is not equivalent', { exact: true }),
  ).toBeVisible();
});

test('cancel and wall-clock timeout terminate expensive SQL and allow another run', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page
    .getByLabel('SQL query', { exact: true })
    .fill('SELECT COUNT(*) FROM orders a CROSS JOIN orders b CROSS JOIN orders c');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await page.getByRole('button', { name: 'Cancel comparison' }).click();
  await expect(page.getByText(/Comparison cancelled/)).toBeVisible();
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByRole('alert')).toContainText('30-second limit', { timeout: 35000 });
  await page.getByRole('button', { name: 'Reset SQL' }).click();
  await run(page);
});

test('drafts and five local reports persist; reference pages and history work', async ({
  page,
}) => {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page.getByLabel('SQL query', { exact: true }).fill('SELECT 7 AS saved_value');
  await run(page);
  await page.reload();
  await expect(page.getByLabel('SQL query', { exact: true })).toHaveValue(
    'SELECT 7 AS saved_value',
  );
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await page.getByRole('button', { name: /Selective lookup/ }).click();
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
  await expect(page.locator('.schema-tree')).toContainText('orders');
  await page.getByRole('button', { name: 'Method', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Measurement method' })).toBeVisible();
  await page.getByRole('button', { name: /History/ }).click();
  await page.getByRole('button', { name: 'Clear history' }).click();
  await expect(page.getByRole('heading', { name: 'No comparisons yet' })).toBeVisible();
});

test('100k scale, 25 pairs and an empty index comparison work', async ({ page }) => {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('100000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('25');
  await page.getByLabel('Candidate indexes', { exact: true }).fill('');
  await run(page);
  await expect(page.getByText(/100,000 orders · 25 paired samples/)).toBeVisible();
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
});

test('keyboard operation and accessibility checks pass on workspace, report and references', async ({
  page,
}) => {
  const skip = page.getByRole('link', { name: 'Skip to workspace' });
  await skip.waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to workspace' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page.getByLabel('SQL query', { exact: true }).press('Control+Enter');
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible({ timeout: 30000 });
  for (const section of ['Measurements', 'Query plans', 'Results']) {
    await page.getByRole('button', { name: section, exact: true }).click();
    expect(
      (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
        .violations,
    ).toEqual([]);
  }
  for (const name of ['Method']) {
    await page.getByRole('button', { name, exact: true }).click();
    expect(
      (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
        .violations,
    ).toEqual([]);
  }
});

test('production layout fits desktop, tablet and narrow mobile widths', async ({
  page,
}, testInfo) => {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await run(page);
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expect(page.getByRole('button', { name: /Run comparison/ })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`workspace-${width}.png`), fullPage: true });
  }
});

test('history stays bounded and corrupt or blocked storage does not prevent running', async ({
  page,
}) => {
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await page.getByLabel('SQL query', { exact: true }).fill('SELECT 1 AS history_check');
  for (let i = 0; i < 6; i++) await run(page);
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.locator('.history-list button')).toHaveCount(5);
  await page.reload();
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.locator('.history-list button')).toHaveCount(5);
  await page.evaluate(() => {
    localStorage.setItem('querylens:history:v1', '{broken');
    localStorage.setItem('querylens:draft:v1', 'null');
  });
  await page.reload();
  await expect(page.getByLabel('SQL query', { exact: true })).toHaveValue(/SELECT id/);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
  });
  await page.reload();
  await expect(page.getByText(/Reports could not be saved locally/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
  await run(page);
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
});
