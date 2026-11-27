import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';

test('linked case study previews the pinned workload and connects each impact to its plan', async ({
  page,
}) => {
  await page.goto('/?example=customer-workload');
  await expect(page.getByRole('region', { name: 'Scenario preview' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Workload report' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Apply scenario' }).click();
  await page.getByRole('button', { name: /Run comparison/ }).click();
  const impact = page.locator('.workload-impact');
  await impact.locator('summary').click({ timeout: 35000 });
  const changes = page.locator('.plan-changes');
  await changes.locator('summary').click();
  await expect(changes).toContainText('SCAN orders');
  await expect(changes).toContainText('idx_orders_customer');
  await impact.getByRole('button', { name: 'Recent orders / Latest 100' }).click();
  await expect(page.locator('.plan-change-note')).toContainText('same operations');
  await expect(page.locator('.selected-case')).toContainText('Latest 100');
  await page.setViewportSize({ width: 320, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Dataset', exact: true }).selectOption('10000');
  await page.getByRole('combobox', { name: 'Samples', exact: true }).selectOption('7');
});

test('cancelling after a verified case never publishes a partial workload', async ({ page }) => {
  await page.getByRole('button', { name: 'Workload', exact: true }).click();
  await page.getByLabel('Workload SQL').fill('SELECT 1 AS quick');
  await page.getByRole('button', { name: 'Add query', exact: true }).click();
  await page.getByLabel('Query name').fill('Expensive scan');
  await page
    .getByLabel('Workload SQL')
    .fill('SELECT COUNT(*) FROM orders a CROSS JOIN orders b CROSS JOIN orders c');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.locator('.progress-block')).toContainText('Expensive scan', { timeout: 10000 });
  await page.getByRole('button', { name: 'Cancel comparison', exact: true }).click();
  await expect(page.getByText('Comparison cancelled.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Workload report' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reset workload', exact: true }).click();
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
});
test('64-bit INTEGERs survive indexed comparisons, result display and report downloads', async ({
  page,
}) => {
  await page
    .getByLabel('SQL query', { exact: true })
    .fill(
      'SELECT 9007199254740992 AS first_value, 9007199254740993 AS second_value, -9223372036854775808 AS min_value',
    );
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('9007199254740993');
  await expect(page.getByRole('table')).toContainText('-9223372036854775808');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON report' }).click();
  const json = JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
  expect(json.format).toBe('querylens/v2');
  expect(json.result.rows[0][1]).toEqual({ $integer: '9007199254740993' });
});
test('parameterized workloads verify all cases, weight medians and remain session-only', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Workload', exact: true }).click();
  await page
    .getByLabel('Workload SQL')
    .fill('SELECT id FROM orders WHERE customer_id=:customer ORDER BY id');
  await page.getByLabel('Parameter cases').fill(
    JSON.stringify([
      { label: 'PRIVATE_PARAMETER_CASE', frequency: 9, parameters: { customer: 42 } },
      { label: 'Other', frequency: 1, parameters: { customer: 999 } },
    ]),
  );
  await page.getByRole('button', { name: 'Add query', exact: true }).click();
  await page.getByLabel('Query name').fill('Count orders');
  await page.getByLabel('Workload SQL').fill('SELECT COUNT(*) AS count FROM orders');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByRole('region', { name: 'Workload report' })).toBeVisible({
    timeout: 30000,
  });
  await expect(page.locator('.weighted-summary')).toContainText('11 declared executions');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export workload JSON' }).click();
  const report = JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
  expect(report.cases).toHaveLength(3);
  expect(report.summary.frequency).toBe(11);
  const expected =
    report.cases.reduce(
      (
        sum: number,
        item: { frequency: number; report: { baseline: { stats: { median: number } } } },
      ) => sum + item.frequency * item.report.baseline.stats.median,
      0,
    ) / 11;
  expect(report.summary.baseline).toBeCloseTo(expected, 9);
  await expect(
    page.getByRole('button', { name: 'Query 1 / PRIVATE_PARAMETER_CASE' }),
  ).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(
    'PRIVATE_PARAMETER_CASE',
  );
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.setViewportSize({ width: 320, height: 950 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: /History/ }).click();
  await expect(page.getByRole('heading', { name: 'No comparisons yet' })).toBeVisible();
});
test('failed workload cases and invalid case JSON cannot become successful aggregates', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Workload', exact: true }).click();
  await page.getByLabel('Parameter cases').fill('{broken');
  await expect(page.getByRole('button', { name: /Run comparison/ })).toBeDisabled();
  await page
    .getByLabel('Parameter cases')
    .fill('[{"label":"error","frequency":1,"parameters":{}}]');
  await page.getByLabel('Workload SQL').fill('SELECT missing FROM orders');
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText(/Aggregate unavailable. Resolve/)).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('no such column');
});
test('scenario files preview without running, replay settings, and reject mismatched sources', async ({
  page,
}) => {
  await page.getByLabel('SQL query', { exact: true }).fill('SELECT :value AS replay_value');
  await page.locator('.parameter-editor > summary').click();
  await page.getByLabel('Query parameters').fill('{"value":"SCENARIO_PRIVATE_VALUE"}');
  await page.getByRole('button', { name: 'Save scenario', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Scenario preview' })).toContainText(
    'SCENARIO_PRIVATE_VALUE',
  );
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download scenario' }).click();
  const buffer = await readFile((await (await pending).path())!);
  const scenario = JSON.parse(buffer.toString());
  expect(scenario.format).toBe('querylens/scenario-v1');
  expect(scenario).not.toHaveProperty('result');
  await page.reload();
  await page
    .getByLabel('Scenario file')
    .setInputFiles({ name: 'case.qlens.json', mimeType: 'application/json', buffer });
  await expect(page.getByText('No comparison yet', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Apply scenario' }).click();
  await expect(page.getByLabel('SQL query', { exact: true })).toHaveValue(
    'SELECT :value AS replay_value',
  );
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(
    'SCENARIO_PRIVATE_VALUE',
  );
  await page.getByRole('button', { name: /Run comparison/ }).click();
  await expect(page.getByText('Results verified', { exact: true })).toBeVisible();
  const wrong = {
    ...scenario,
    source: { kind: 'file', name: 'different.sqlite', sha256: 'a'.repeat(64) },
  };
  await page.getByLabel('Scenario file').setInputFiles({
    name: 'wrong.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(wrong)),
  });
  await page.getByRole('button', { name: 'Apply scenario' }).click();
  await expect(page.getByRole('alert')).toContainText('Source mismatch');
});
