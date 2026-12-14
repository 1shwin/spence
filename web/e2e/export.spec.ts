import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addExpense, createParty, join, openManage, unfold } from './helpers';

test('an exported party can be imported as a new one', async ({ page, browser }) => {
  const link = await createParty(page);
  await join(browser, link, 'Ben');
  await page.reload();
  await addExpense(page, 'Dinner', '1000');
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: 'Mark as paid: Ben to you' }).click();
  await addExpense(page, 'Taxi', '300');

  await openManage(page);
  await unfold(page, 'Export');
  await page.getByRole('button', { name: 'Export this party' }).click();
  await expect(page.getByText('not encrypted')).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save file' }).click();
  const path = await (await downloading).path();
  expect(readFileSync(path, 'utf8')).not.toContain(link.split('#')[1]!);

  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'New party' }).click();
  await other.getByLabel('Import an exported party').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(other.getByText('This is not a Spence file')).toBeVisible();
  await other.getByLabel('Import an exported party').setInputFiles(path);
  await expect(other.getByText('with 3 entries')).toBeVisible();
  await other.screenshot({ path: 'test-results/import.png', fullPage: true });
  await other.getByRole('button', { name: 'Ben' }).click();
  await expect(other.getByRole('button', { name: 'Dinner' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'You paid Anna' })).toBeVisible();
  await expect(other.getByLabel('−₹150')).toBeVisible();
  expect(other.url().split('#')[0]).not.toBe(link.split('#')[0]);
});

test('a party that is close to being deleted says so', async ({ page }) => {
  await createParty(page);
  await expect(page.getByRole('button', { name: 'Add expense or payment' })).toBeVisible();
  await page.evaluate(() => {
    const parties = JSON.parse(localStorage.getItem('spence.parties')!);
    parties[0].opened = new Date(Date.now() - 85 * 86_400_000).toISOString().slice(0, 10);
    localStorage.setItem('spence.parties', JSON.stringify(parties));
  });
  await page.goto('/');
  await expect(page.getByText('May be deleted on')).toBeVisible();
  await page.screenshot({ path: 'test-results/expiry.png' });
  await page.getByRole('button', { name: 'Goa weekend' }).click();
  await expect(page.getByText('It is now kept for another 90 days.')).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible();
});

test('a party can be deleted for everyone, unless someone keeps it', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await openManage(page);
  await unfold(page, 'Delete for everyone');
  await page.getByRole('button', { name: 'Delete this party' }).click();
  await page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByText('This party will be deleted on')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Will be deleted for everyone on')).toBeVisible();

  await ben.reload();
  await expect(ben.getByText('Anna chose to delete this party.')).toBeVisible();
  await ben.screenshot({ path: 'test-results/deletion.png' });
  await ben.getByRole('button', { name: 'Keep it' }).click();
  await expect(ben.getByText('The party is kept')).toBeVisible();
  await expect(ben.getByText('Anna chose to delete this party.')).toBeHidden();
  await page.getByRole('button', { name: /^Goa weekend/ }).click();
  await expect(page.getByRole('button', { name: 'Manage' })).toBeVisible();
  await expect(page.getByText('chose to delete')).toBeHidden();
});
