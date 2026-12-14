import { expect, type Browser, type Page } from '@playwright/test';

/** Creates a party as Anna and returns its link. */
export async function createParty(page: Page, name = 'Goa weekend'): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New party' }).click();
  await page.getByLabel('What is it for?').fill(name);
  await page.getByLabel('Your name').fill('Anna');
  await page.getByLabel('Currency').selectOption('INR');
  await page.getByRole('button', { name: 'Create party' }).click();
  await expect(page.getByRole('button', { name: 'Invite people' })).toBeVisible();
  return page.url();
}

/** Opens a link on another device and joins with a new name. */
export async function join(browser: Browser, link: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await page.getByLabel('Not here yet?').fill(name);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Manage' })).toBeVisible();
  return page;
}

export async function addExpense(page: Page, title: string, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByLabel('What was it for?').fill(title);
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.getByRole('button', { name: title })).toBeVisible();
}

export const openManage = (page: Page) => page.getByRole('button', { name: /^(Manage|Invite people)$/ }).first().click();

/** Opens one of the folded parts of the manage panel. */
export const unfold = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true }).click();
