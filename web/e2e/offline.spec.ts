import { expect, test } from '@playwright/test';
import { addExpense, createParty, join, openManage, unfold } from './helpers';

test.beforeEach(async ({ page }) => {
  await createParty(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await addExpense(page, 'Dinner', '1000');
});

test('a party opens offline, without what is saved being editable, and recovers', async ({ page, context }) => {
  const link = page.url();
  await page.waitForTimeout(300); // the copy is written in the background
  await context.setOffline(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Goa weekend' }).click();
  await expect(page.getByText('No connection. What you add now')).toBeVisible();
  // The last change is in the copy, even though nothing was fetched after it.
  await page.getByRole('button', { name: 'Dinner' }).click();
  await page.screenshot({ path: 'test-results/offline.png' });
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await openManage(page);
  await expect(page.getByRole('button', { name: 'Edit Anna' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Share link' })).toBeEnabled();
  await page.getByRole('button', { name: 'Close' }).click();

  await page.goto(link);
  await expect(page.getByRole('button', { name: 'Dinner' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('No connection')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit Anna' })).toBeHidden();
});

test('what is added offline is kept, and sent later', async ({ page, context, browser }) => {
  const ben = await join(browser, page.url(), 'Ben');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show Ben' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('No connection')).toBeVisible();

  await addExpense(page, 'Boat', '600');
  await addExpense(page, 'Mistake', '5');
  await page.getByRole('button', { name: 'Mistake' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mistake' })).toBeHidden();
  await page.getByRole('button', { name: 'Boat' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill('800');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: 'Mark as paid: Ben to you' }).click();
  await page.waitForTimeout(300);

  await page.goto('/');
  await expect(page.getByText('2 not sent yet')).toBeVisible();
  await page.getByRole('button', { name: /^Goa weekend/ }).click();
  await expect(page.getByText('Unsent')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/waiting.png' });
  await context.setOffline(false);
  await expect(page.getByText('Unsent')).toHaveCount(0);

  await ben.reload();
  await expect(ben.getByRole('button', { name: /^Boat/ })).toContainText('₹800');
  await expect(ben.getByRole('button', { name: 'You paid Anna' })).toBeVisible();
  await expect(ben.getByText('You are settled')).toBeVisible();
  await expect(ben.getByRole('button', { name: 'Mistake' })).toHaveCount(0);
});

test('an expense whose answer is lost is neither lost nor added twice', async ({ page }) => {
  // The server saves it, but the connection drops before it can say so.
  await page.route('**/records/*', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await addExpense(page, 'Boat', '600');
  await expect(page.getByRole('button', { name: /^Boat/ })).toContainText('Unsent');
  await expect(page.getByText('No connection')).toBeVisible();
  // Nobody can tell whether it arrived, so it cannot be changed until that is known.
  await page.getByRole('button', { name: /^Boat/ }).click();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('Unsent')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: /^Dinner/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Boat/ })).toHaveCount(0);
});

test('an edit made without a connection is kept, but not saved', async ({ page, context }) => {
  await page.getByRole('button', { name: 'Dinner' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill('250');
  await context.setOffline(true);
  await expect(page.getByText('What you typed is kept')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();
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

test('the browser is asked to keep the data once there is a party', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => {
    const asked = window as unknown as { asked: number };
    asked.asked = 0;
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = async () => { asked.asked++; return true; };
  });
  const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Spence', exact: true })).toBeVisible();
  expect(await asked()).toBe(0);
  await createParty(page);
  expect(await asked()).toBe(1);

  // A device that already had the party asks too, the first time it opens it that day.
  await page.evaluate(() => {
    const parties = JSON.parse(localStorage.getItem('spence.parties')!);
    localStorage.setItem('spence.parties', JSON.stringify([{ ...parties[0], opened: '2026-01-01' }]));
  });
  await page.reload();
  await expect.poll(asked).toBe(1);
  await context.close();
});
