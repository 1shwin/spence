import { expect, test } from '@playwright/test';
import { addExpense, createParty, join, openManage } from './helpers';

test('a device can be signed out from another one', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await openManage(page);
  await expect(page.getByText('this device', { exact: true })).toBeVisible();
  await page.getByRole('heading', { name: 'Devices' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/manage.png' });
  await page.getByRole('button', { name: 'Sign out a device of Ben' }).click();
  await page.getByRole('button', { name: 'Yes, sign out' }).click();
  await expect(page.getByText('Signed out.')).toBeVisible();
  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
});

test('a pasted link opens the party', async ({ page, browser }) => {
  const link = await createParty(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.screenshot({ path: 'test-results/home.png', fullPage: true });
  await other.getByLabel('Have a link already?').fill(link.split('#')[0]!);
  await other.getByRole('button', { name: 'Open party' }).click();
  await expect(other.getByText('This is not a complete party link.')).toBeVisible();
  await other.getByLabel('Have a link already?').fill(`Join: ${link}`);
  await other.getByRole('button', { name: 'Open party' }).click();
  await expect(other.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
});

test('a fixed tax shows its percentage', async ({ page }) => {
  await createParty(page);
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('600');
  await page.getByRole('button', { name: '+ Tax or discount' }).click();
  await page.getByLabel('Tax or service type').selectOption('amount');
  await page.getByLabel('Tax or service', { exact: true }).fill('50');
  await expect(page.getByText('about 8.33%')).toBeVisible();
});

test('a debt that rounds to nothing can be cleared', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await openManage(page);
  await page.getByLabel('Round payments').check();
  await page.getByRole('button', { name: 'Close' }).click();
  await addExpense(page, 'Toffee', '0.60');
  await page.getByRole('button', { name: 'Settle up' }).click();
  await expect(page.getByText('too small to pay')).toBeVisible();
  await page.screenshot({ path: 'test-results/small.png' });
  await page.getByRole('button', { name: 'Clear: Ben to you' }).click();
  await expect(page.getByText('Nobody owes anybody anything.')).toBeVisible();
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('button', { name: 'Ben and you, small debt cleared' })).toBeVisible();
});
