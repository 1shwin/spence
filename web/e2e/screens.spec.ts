import { expect, test } from '@playwright/test';
import { addExpense, createParty, join, openManage, unfold } from './helpers';

test('a device can be signed out from another one', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await openManage(page);
  await expect(page.getByText('this device', { exact: true })).toBeHidden();
  await unfold(page, 'Devices');
  await expect(page.getByText('this device', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/manage.png' });
  await page.getByRole('button', { name: 'Sign out a device of Ben' }).click();
  await page.getByRole('button', { name: 'Yes, sign out' }).click();
  await expect(page.getByText('Signed out', { exact: true })).toBeVisible();
  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
});

test('a pasted link opens the party', async ({ page, browser }) => {
  const link = await createParty(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Join a party' }).click();
  await other.screenshot({ path: 'test-results/home.png', fullPage: true });
  await other.getByLabel('Party link').fill(link.split('#')[0]!);
  await other.getByRole('button', { name: 'Open party' }).click();
  await expect(other.getByText('This is not a complete party link.')).toBeVisible();
  await other.getByLabel('Party link').fill(`Join: ${link}`);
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

  // Removing it takes it off the total, and adding it again brings it back.
  await page.getByRole('button', { name: 'Remove tax and discount' }).click();
  await expect(page.getByText('after tax')).toBeHidden();
  await page.getByRole('button', { name: '+ Tax or discount' }).click();
  await expect(page.getByText('₹650 after tax')).toBeVisible();

  await page.getByRole('button', { name: '+ Note' }).click();
  await page.getByLabel('Note', { exact: true }).fill('Table for ten');
  await page.getByRole('button', { name: 'Remove note' }).click();
  await expect(page.getByLabel('Note', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await page.getByRole('button', { name: /^Expense/ }).click();
  await expect(page.getByText('Tax or service')).toBeVisible();
  await expect(page.getByText('Table for ten')).toBeHidden();
});

test('a debt that rounds to nothing can be cleared', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await openManage(page);
  await unfold(page, 'Party name, rounding and currencies');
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

test('someone who joined with the wrong name can change it', async ({ page, browser }) => {
  const link = await createParty(page);
  const ben = await join(browser, link, 'Ben');
  await openManage(ben);
  await unfold(ben, 'Devices');
  await ben.getByRole('button', { name: 'Change person' }).click();
  await ben.getByRole('button', { name: 'Cancel' }).click();
  await openManage(ben);
  await expect(ben.getByText('Ben (you)')).toBeVisible();
  await unfold(ben, 'Devices');
  await ben.getByRole('button', { name: 'Change person' }).click();
  await ben.getByRole('button', { name: 'Anna' }).click();
  await openManage(ben);
  await expect(ben.getByText('Anna (you)')).toBeVisible();
  // The device moved, rather than leaving one behind.
  await unfold(ben, 'Devices');
  await expect(ben.getByText('this device', { exact: true })).toBeVisible();
  await expect(ben.getByRole('button', { name: /^Sign out a device/ })).toHaveCount(1);
});

test('the save button says what is missing', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await expect(page.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();
  await page.getByLabel('Amount', { exact: true }).fill('600');
  await expect(page.getByRole('button', { name: 'Add expense', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Amounts', exact: true }).click();
  await page.getByLabel('Amount for You').fill('100');
  await page.getByLabel('Amount for Ben').fill('100');
  await expect(page.getByRole('button', { name: '₹400 left to assign' })).toBeDisabled();
  await page.getByRole('button', { name: 'Payment', exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill('5');
  await expect(page.getByRole('button', { name: 'Choose who was paid' })).toBeDisabled();
});

test('removing someone can be undone', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await openManage(page);
  await page.getByRole('button', { name: 'Edit Ben' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Ben removed')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Edit Ben' })).toBeVisible();
});

test('settling up explains a debt that others partly cover', async ({ page, browser }) => {
  const link = await createParty(page);
  const ben = await join(browser, link, 'Ben');
  const cleo = await join(browser, link, 'Cleo');
  // Ben owes Anna 200 but is owed 100 by Cleo, who can pay Anna instead.
  await page.reload();
  await addExpense(page, 'Villa', '900');
  await ben.reload();
  await addExpense(ben, 'Taxi', '300');
  await cleo.close();
  await page.reload();
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: /Ben pays you/ }).click();
  await expect(page.getByText('The other ₹100 that Ben owes you is covered by what Cleo pays.')).toBeVisible();
});

test('filters can be seen and cleared', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await addExpense(page, 'Late payment fee', '100');
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: 'Mark as paid: Ben to you' }).click();
  await page.getByRole('button', { name: 'See past payments' }).click();
  await expect(page.getByRole('button', { name: 'Ben paid you' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Late payment fee' })).toBeHidden();
  await page.getByRole('button', { name: 'Stop filtering by: Payments' }).click();
  await expect(page.getByRole('button', { name: 'Late payment fee' })).toBeVisible();
  await page.getByRole('button', { name: 'Show Ben' }).click();
  await page.getByRole('button', { name: 'Stop showing only Ben' }).click();
  await expect(page.getByText('You are settled')).toBeVisible();
});

test('history shows your share, and the list of parties your balance', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await addExpense(page, 'Villa', '900');
  await expect(page.getByRole('button', { name: 'Villa' })).toContainText('Your share ₹450');
  await expect(page.getByLabel('+₹450')).toBeVisible();
  await page.getByRole('button', { name: 'All parties' }).click();
  await expect(page.getByRole('button', { name: 'Goa weekend' })).toContainText('You are owed ₹450');
});

test('finished items on a long bill fold up, and open again', async ({ page }) => {
  await createParty(page);
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  for (let i = 1; i <= 4; i++) {
    if (i > 1) await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByLabel(`Item ${i} name`).fill(`Dish ${i}`);
    await page.getByLabel(`Item ${i} amount`).fill('100');
    await page.getByRole('group', { name: `Item ${i} shared by` }).getByRole('button', { name: 'Select all' }).click();
  }
  // The one being worked on stays open even when it is finished.
  await expect(page.getByLabel('Item 4 name')).toBeVisible();
  await expect(page.getByLabel('Item 2 name')).toHaveCount(0);
  await page.getByRole('button', { name: 'Dish 2' }).click();
  await page.getByLabel('Item 2 amount').fill('150');
  await expect(page.getByRole('button', { name: 'Dish 4' })).toBeVisible();
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.getByText('₹450').first()).toBeVisible();
});

test('the graph stays while scrolling, and can be hidden', async ({ page }) => {
  await createParty(page);
  for (let i = 1; i <= 9; i++) await addExpense(page, `Thing ${i}`, '10');
  const list = page.locator('.list');
  const top = async () => (await list.boundingBox())!.y;
  const before = await top();
  await list.evaluate((element) => (element.scrollTop = 9999));
  expect(await top()).toBe(before);
  await page.getByRole('button', { name: 'Hide the graph' }).click();
  await expect.poll(top).toBeLessThan(before - 140);
  await expect(page.locator('.graph')).toHaveAttribute('inert');

  // It is remembered on this device.
  await page.reload();
  await expect.poll(top).toBeLessThan(before - 140);
  await page.getByRole('button', { name: 'Show the graph' }).click();
  await expect.poll(top).toBe(before);
});

test('swapping who pays whom is labelled, and recorded', async ({ page }) => {
  await createParty(page);
  await openManage(page);
  for (const name of ['Ben', 'Cleo', 'Dan']) {
    await page.getByLabel('Add someone by name').fill(name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('button', { name: `Edit ${name}` })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Close' }).click();
  // Anna owes Cleo 100 and Dan 200, and Ben owes Dan 100.
  for (const [title, payer, sharer, amount] of [['Tea', 'Cleo', 'You', '100'], ['Fuel', 'Dan', 'You', '200'], ['Snacks', 'Dan', 'Ben', '100']] as const) {
    await page.getByRole('button', { name: 'Add expense or payment' }).click();
    await page.getByLabel('Amount', { exact: true }).fill(amount);
    await page.getByLabel('What was it for?').fill(title);
    await page.getByRole('group', { name: 'Paid by' }).getByRole('button', { name: payer }).click();
    const split = page.getByRole('group', { name: 'Split between' });
    await page.getByRole('button', { name: 'Clear all' }).click();
    await split.getByRole('button', { name: sharer }).click();
    await page.getByRole('button', { name: 'Add expense', exact: true }).click();
    await expect(page.getByRole('button', { name: title })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Settle up' }).click();
  const mine = page.getByRole('button', { name: /^You pay Dan/ });
  await mine.click();
  await expect(page.getByText('Partly instead of paying Cleo, as this way there are fewer payments.')).toBeVisible();
  await expect(page.getByText('You owe ₹300 in total, and Dan is owed ₹300. This clears all of yours and all of Dan’s.')).toBeVisible();
  await page.screenshot({ path: 'test-results/swap.png' });
  await page.getByRole('button', { name: 'Mark as paid: You to Dan' }).click();
  await expect(page.getByText('You are settled')).toBeVisible();

  await page.getByRole('button', { name: 'Balances' }).click();
  await page.getByRole('button', { name: /^Ben owes/ }).click();
  await page.getByRole('button', { name: /^Ben owes Cleo/ }).click();
  await expect(page.getByText('Moved here when you paid Dan')).toBeVisible();
  await page.screenshot({ path: 'test-results/moved.png' });
  await page.getByRole('button', { name: 'History' }).click();
  await page.getByRole('button', { name: 'You paid Dan' }).click();
  await expect(page.getByText('Ben then owed Cleo ₹100, instead of Dan.')).toBeVisible();

  // The record has to survive being read back.
  await page.reload();
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: 'Mark as paid: Ben to Cleo' }).click();
  await expect(page.getByText('Nobody owes anybody anything.')).toBeVisible();
});

test('what others changed is marked, until the next visit', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await addExpense(page, 'Lunch', '100');
  await page.goto('/');
  await ben.reload();
  await addExpense(ben, 'Dinner', '900');

  await page.getByRole('button', { name: /^Goa weekend/ }).click();
  await expect(page.getByRole('button', { name: /^Dinner/ })).toContainText('New');
  await expect(page.getByRole('button', { name: /^Lunch/ })).not.toContainText('New');
  await page.getByRole('button', { name: '1 change by others' }).click();
  await expect(page.getByText('Ben added Dinner')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /^Dinner/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Dinner/ })).not.toContainText('New');

  await page.getByRole('button', { name: 'Balances' }).click();
  await expect(page.getByText('Everyone spent')).toBeVisible();
  await expect(page.getByText('₹1,000')).toBeVisible();
});

test('how to pay someone is shown with the payment, and who wrote it', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await openManage(page);
  await unfold(page, 'How to pay you');
  await page.getByLabel('How to pay you').fill('anna@bank');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await addExpense(page, 'Dinner', '900');

  await ben.reload();
  await ben.getByRole('button', { name: 'Settle up' }).click();
  await ben.getByRole('button', { name: /^You pay Anna/ }).click();
  await expect(ben.getByText('anna@bank')).toBeVisible();
  await expect(ben.getByText('Written by Anna, today.')).toBeVisible();
});

test('a form does not react to its own change while it is being saved', async ({ page, browser }) => {
  await join(browser, await createParty(page), 'Ben');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show Ben' })).toBeVisible();

  // Holds back the server's answers, so that the form stays open while saving.
  const form = page.locator('dialog form');
  async function whileSaving(button: string, check: () => Promise<void>, done: string) {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/records/*', async (route) => { await held; await route.continue(); });
    const sent = page.waitForRequest('**/records/*');
    await page.getByRole('button', { name: button, exact: true }).click();
    await sent;
    await expect(form.getByRole('button', { name: button, exact: true })).toBeDisabled();
    await check();
    release();
    await expect(page.getByText(done)).toBeVisible();
    await page.unroute('**/records/*');
  }
  const warnings = form.locator('.end');
  const add = page.getByRole('button', { name: 'Add expense or payment' });
  const amount = page.getByLabel('Amount', { exact: true });

  await add.click();
  await amount.fill('1000');
  await page.getByLabel('What was it for?').fill('Dinner');
  await whileSaving('Add expense', () => expect(warnings).toHaveText(''), 'Expense added');

  // Less than what is owed, and then the rest.
  for (const part of ['200', '300']) {
    await page.getByRole('button', { name: 'Settle up' }).click();
    await page.getByRole('button', { name: /^Ben pays you/ }).click();
    await page.getByRole('button', { name: 'Record a different amount' }).click();
    await amount.fill(part);
    await whileSaving('Add payment', () => expect(warnings).toHaveText(''), 'Payment added');
  }

  // Ben leaves, but is owed money after a correction. That warning stays while saving.
  await openManage(page);
  await page.getByRole('button', { name: 'Edit Ben' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Ben removed')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: /^Dinner/ }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await amount.fill('400');
  await whileSaving('Save changes', () => expect(warnings).toContainText('you will owe Ben ₹300'), 'Changes saved');

  // Paying Ben settles the only thing that keeps them in the party, but not yet in the form.
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: /^You pay Ben/ }).click();
  await page.getByRole('button', { name: 'Record a different amount' }).click();
  await amount.fill('300');
  await whileSaving('Add payment', async () => {
    await expect(form.getByRole('group', { name: 'Paid to' }).getByRole('button', { name: 'Ben' })).toHaveAttribute('aria-pressed', 'true');
    await expect(warnings).toHaveText('');
  }, 'Payment added');

  // A real duplicate is still pointed out.
  await page.getByRole('button', { name: 'You paid Ben' }).click();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(warnings).toContainText('There is already a payment like this one');
});

test('the history can be filtered', async ({ page, browser }) => {
  const ben = await join(browser, await createParty(page), 'Ben');
  await addExpense(ben, 'Taxi', '300');
  await page.reload();
  for (const title of ['Dinner', 'Boat', 'Lunch', 'Museum']) await addExpense(page, title, '1000');
  await page.getByRole('button', { name: 'Settle up' }).click();
  await page.getByRole('button', { name: 'Mark as paid: Ben to you' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  const taxi = page.getByRole('button', { name: /^Taxi/ });
  const paid = page.getByRole('button', { name: 'Ben paid you' });
  const boat = page.getByRole('button', { name: /^Boat/ });

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('group', { name: 'Paid by' }).getByRole('button', { name: 'Ben' }).click();
  await page.getByRole('button', { name: 'Show 2 entries' }).click();
  await expect(taxi).toBeVisible();
  await expect(paid).toBeVisible();
  await expect(boat).toBeHidden();

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Expenses', exact: true }).click();
  await page.getByRole('button', { name: 'Show 1 entry' }).click();
  await expect(paid).toBeHidden();
  await page.getByRole('button', { name: 'Stop filtering by: Paid by Ben' }).click();
  await expect(boat).toBeVisible();

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Until').fill('2020-01-01');
  await expect(page.getByRole('button', { name: 'Nothing found' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await page.getByRole('button', { name: 'Show 6 entries' }).click();
  await expect(paid).toBeVisible();
});

test('the amount is filled in from the payments or the split', async ({ page, browser }) => {
  const link = await createParty(page);
  await join(browser, link, 'Ben');
  await page.reload();
  await page.getByRole('button', { name: 'Add expense or payment' }).click();
  const amount = page.getByLabel('Amount', { exact: true });
  await page.getByRole('button', { name: 'Several people' }).click();
  await page.getByRole('group', { name: 'Paid by' }).getByRole('button', { name: 'Ben' }).click();
  await page.getByLabel('Paid by You').fill('200');
  await expect(amount).toHaveAttribute('placeholder', '0');
  await page.getByLabel('Paid by Ben').fill('100');
  await expect(amount).toHaveAttribute('placeholder', '300');
  await expect(amount).toHaveValue('');

  await page.getByText('Amounts', { exact: true }).click();
  await page.getByLabel('Amount for You').fill('120');
  await page.getByLabel('Amount for Ben').fill('150');
  await expect(amount).toHaveAttribute('placeholder', '0');
  await expect(page.getByRole('button', { name: '₹30 paid too much' })).toBeDisabled();
  await page.getByLabel('Amount for Ben').fill('180');
  await expect(amount).toHaveAttribute('placeholder', '300');

  // Typing over it wins, and clearing that brings it back.
  await amount.fill('400');
  await expect(page.getByRole('button', { name: '₹100 left to assign' })).toBeDisabled();
  await amount.fill('');
  await page.getByLabel('What was it for?').fill('Dinner');
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Dinner' })).toContainText('₹300');
});

test('the landing page has a graph to try, until there is a party', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Untangle it' }).click();
  await expect(page.getByText('Two payments settle it all.')).toBeVisible();
  await page.getByRole('button', { name: 'Pay up' }).click();
  await expect(page.getByText('All settled.')).toBeVisible();
  await page.getByRole('button', { name: 'Make a mess again' }).click();
  await expect(page.getByText('Four friends, five debts.')).toBeVisible();
  await createParty(page);
  await page.getByRole('button', { name: 'All parties' }).click();
  await expect(page.getByRole('button', { name: /Goa weekend/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Untangle it' })).toHaveCount(0);
});
