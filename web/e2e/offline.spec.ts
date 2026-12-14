import { expect, test } from '@playwright/test';
import { addExpense, createParty, openManage, unfold } from './helpers';

test.beforeEach(async ({ page }) => {
  await createParty(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await addExpense(page, 'Dinner', '1000');
});

test('a party opens offline, without being editable, and recovers', async ({ page, context }) => {
  const link = page.url();
  await page.waitForTimeout(300); // the copy is written in the background
  await context.setOffline(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Goa weekend' }).click();
  await expect(page.getByText('No connection, so nothing can be changed.')).toBeVisible();
  // The last change is in the copy, even though nothing was fetched after it.
  await page.getByRole('button', { name: 'Dinner' }).click();
  await page.screenshot({ path: 'test-results/offline.png' });
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add expense or payment' })).toBeDisabled();
  await openManage(page);
  await expect(page.getByRole('button', { name: 'Edit Anna' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Share link' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close' }).click();

  await page.goto(link);
  await expect(page.getByRole('button', { name: 'Dinner' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('No connection')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add expense or payment' })).toBeEnabled();
});

test('losing the connection while typing keeps the form', async ({ page, context }) => {
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('250');
  await context.setOffline(true);
  await expect(page.getByText('What you typed is kept')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add expense', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.getByText('Expense added')).toBeVisible();
});

test('forgetting a party leaves nothing on the device', async ({ page }) => {
  await openManage(page);
  await unfold(page, 'Devices');
  await page.getByRole('button', { name: 'Forget this party' }).click();
  await page.getByRole('button', { name: 'Yes, forget it' }).click();
  await expect(page.getByRole('heading', { name: 'Spence', exact: true })).toBeVisible();
  const left = await page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('spence');
    opening.onsuccess = () => {
      const keys = opening.result.transaction('parties').objectStore('parties').getAllKeys();
      keys.onsuccess = () => resolve([...keys.result, ...JSON.parse(localStorage.getItem('spence.parties') ?? '[]')]);
    };
  }));
  expect(left).toEqual([]);
});
