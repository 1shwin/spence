import { expect, test } from '@playwright/test';
import { addExpense, createParty, join, openManage } from './helpers';

test('the log shows who changed what, and an earlier version can be restored', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await addExpense(ben, 'Dinner', '1000');
  await ben.getByRole('button', { name: 'Dinner' }).click();
  await ben.getByRole('button', { name: 'Edit', exact: true }).click();
  await ben.getByLabel('Amount', { exact: true }).fill('10000');
  await ben.getByRole('button', { name: 'Save changes' }).click();
  await expect(ben.getByText('Changes saved')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Dinner' }).click();
  await page.screenshot({ path: 'test-results/row.png' });
  await page.getByRole('button', { name: 'Added by Ben, edited once' }).click();
  await page.getByRole('button', { name: 'Ben changed Dinner' }).click();
  await expect(page.getByText('Before: ₹1,000')).toBeVisible();
  await expect(page.getByText('After: ₹10,000')).toBeVisible();
  await page.screenshot({ path: 'test-results/activity.png' });
  await page.getByRole('button', { name: 'Restore the version before this' }).click();
  await expect(page.getByRole('button', { name: 'You changed Dinner' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Dinner ₹1,000', exact: false })).toContainText('₹1,000');

  // The same log, from the server.
  await page.reload();
  await openManage(page);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.getByText('Ben joined')).toBeVisible();
  await expect(page.getByRole('button', { name: /changed Dinner/ })).toHaveCount(2);
});
