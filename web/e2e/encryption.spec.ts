import { expect, test } from '@playwright/test';
import { addExpense, createParty, join, openManage, unfold } from './helpers';

test('the server never receives names, titles, amounts or the secret', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (request) => sent.push(request.url(), request.postData() ?? '', JSON.stringify(request.headers())));
  const link = await createParty(page);
  await addExpense(page, 'Fish thali', '1234');
  const all = sent.join('\n');
  expect(all).toContain('e1.');
  for (const text of ['Goa weekend', 'Anna', 'Fish thali', '1234', link.split('#')[1]!]) expect(all).not.toContain(text);
});

test('a link with the wrong secret opens nothing, even on a signed-in device', async ({ page }) => {
  const link = await createParty(page);
  await page.goto('about:blank');
  await page.goto(`${link.slice(0, -4)}AAAA`);
  await expect(page.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
});

test('resetting the link shuts out other devices until they get the new one', async ({ page, browser }) => {
  const old = await createParty(page);
  const ben = await join(browser, old, 'Ben');
  await addExpense(ben, 'Taxi', '300');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Taxi' })).toBeVisible();

  await openManage(page);
  await unfold(page, 'Reset link');
  await page.getByRole('button', { name: 'Reset the link' }).click();
  await page.getByRole('button', { name: 'Yes, reset it' }).click();
  await expect(page.getByText('Link reset. Share the new one.')).toBeVisible();
  const fresh = await page.getByRole('textbox', { name: 'Party link' }).inputValue();
  expect(fresh).not.toBe(old);
  expect(page.url()).toBe(fresh);

  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
  await ben.goto(fresh);
  await ben.getByRole('button', { name: 'Ben' }).click();
  await expect(ben.getByRole('button', { name: 'Taxi' })).toBeVisible();

  await page.reload();
  await addExpense(page, 'Dinner', '500');
  await ben.reload();
  await expect(ben.getByRole('button', { name: 'Dinner' })).toBeVisible();
});

test('a reset whose answer is lost does not lock anyone out', async ({ page, context }) => {
  await createParty(page);
  await addExpense(page, 'Taxi', '300');
  await page.route('**/reset', async (route) => {
    await route.fetch(); // reaches the server
    await route.abort();
  });
  await openManage(page);
  await unfold(page, 'Reset link');
  await page.getByRole('button', { name: 'Reset the link' }).click();
  await page.getByRole('button', { name: 'Yes, reset it' }).click();
  await expect(page.getByText('You seem to be offline')).toBeVisible();
  await context.clearCookies(); // the new cookie was in the lost answer
  await page.goto('/');
  await page.getByRole('button', { name: 'Goa weekend' }).click();
  await page.getByRole('button', { name: 'Anna' }).click();
  await expect(page.getByRole('button', { name: 'Taxi' })).toBeVisible();
});
