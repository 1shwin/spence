import { expect, test } from '@playwright/test';
import { addExpense, createParty, join } from './helpers';

test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

test('the graph stays in view beside the list and beside a form', async ({ page }) => {
  await createParty(page);
  await addExpense(page, 'Dinner', '1000');
  const graph = (await page.locator('.graph').boundingBox())!;
  expect((await page.locator('.list').boundingBox())!.x).toBeGreaterThan(graph.x + graph.width);
  await expect(page.getByRole('button', { name: 'Hide the graph' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await expect.poll(async () => (await page.getByRole('dialog').boundingBox())!.x).toBeGreaterThan(graph.x + graph.width);
  // Pressing the page beside it closes it, but not if something would be lost.
  await page.getByLabel('Amount', { exact: true }).fill('50');
  await page.mouse.click(40, 400);
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('');
  await page.mouse.click(40, 400);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the keyboard adds and searches, but not while typing', async ({ page }) => {
  await createParty(page);
  for (let i = 1; i <= 6; i++) await addExpense(page, `Thing ${i}`, '10');
  await page.getByRole('button', { name: 'Balances' }).click();
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox');
  await expect(search).toBeFocused();
  await page.keyboard.type('n/');
  await expect(search).toHaveValue('n/');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await search.fill('');
  await search.blur();
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New expense' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('pointing at a row shows its people in the graph', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await addExpense(ben, 'Taxi', '10');
  await join(browser, page.url(), 'Chitra');
  await page.reload();
  await page.getByRole('button', { name: 'Balances' }).click();
  const size = () => page.getByRole('button', { name: 'Show Chitra' }).evaluate((marble) => marble.getBoundingClientRect().width);
  const before = await size();
  await page.getByRole('button', { name: /^Ben/ }).hover();
  await expect.poll(size).toBeLessThan(before * 0.7);
  await page.mouse.move(40, 780);
  await expect.poll(size).toBeCloseTo(before, 0);
});
