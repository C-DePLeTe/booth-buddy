import { test, expect } from '@playwright/test';
import { fakeScript, fullBooth } from './fake-script.js';

const PAGE = 'http://booth.test/';
const SCRIPT = 'https://script.test/exec';
const SETUP = 'FAKE CON SETUP';
let script, mode, requests, answering;

test.beforeEach(async ({ context, page }) => {
  script = fakeScript({ tabs: fullBooth() });
  mode = 'online';
  requests = [];
  answering = null; // a promise the answer waits for
  await context.route(PAGE + '**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: file });
  });
  await context.route(SCRIPT, async route => {
    if (mode === 'offline') return route.abort('internetdisconnected');
    const request = route.request().postDataJSON();
    requests.push(request);
    if (mode === 'first change fails' && request.action === 'send') request.changes[0].kind = 'broken';
    const body = script.post(JSON.stringify(request));
    if (mode === 'reply lost') return route.abort('connectionreset');
    await answering;
    return route.fulfill({ body, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(PAGE);
});

const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
const row = (page, name) => page.locator('#list .item').filter({ hasText: name });

const msg = page => page.locator('#msg');
const updateButton = page => page.locator('#update');
// Each row in the sales tab, as [code, item, quantity, type, price, payment].
const soldRows = () => script.sales().map(([, , , code, item, qty, type, price, , payment]) => [code, item, qty, type, price, payment]);

async function sell(page, ...names) {
  for (const name of names) await press(page, `Add one ${name}`);
  await press(page, 'Save sale');
  await expect(msg(page)).toContainText('Saved');
}

async function connect(page, key = 'right-key') {
  await press(page, 'PULL FROM SHEET');
  await page.getByLabel('Script URL').fill(SCRIPT);
  await page.getByLabel('Key', { exact: true }).fill(key);
  await press(page, 'Show booths');
}

async function pull(page) {
  await connect(page);
  await page.getByLabel('Booth').selectOption(SETUP);
  await press(page, 'Pull');
  await expect(page.locator('#msg')).toContainText('Pulled FAKE CON');
}

test('first pull: pick a booth, and its things are listed with price and how many are left', async ({ page }) => {
  await pull(page);
  await expect(page.locator('h1')).toHaveText('FAKE CON');
  await expect(page.locator('#chips button')).toHaveText(['RED', 'BLUE', 'CARDS', 'LIBRARY', 'RAFFLE', 'FAN SERVICE']);
  await expect(page.locator('#list .item')).toHaveText([
    'RED PRINT BUNDLE₱300 · 10 left−0+',
    'BIG PRINTPRINTS · FIRST SET₱250 · 20 left−0+',
    'SMALL PRINT₱150 · 10 left−0+',
    'BIG PRINTGOODS · SECOND SET₱200 · 5 left−0+',
    'STICKER₱0 · 8 left−0+',
  ]);
  await press(page, 'BLUE');
  await expect(row(page, 'BIG PRINT')).toContainText('sold out');
  await press(page, 'RAFFLE');
  await expect(row(page, 'RAFFLE PULL')).toContainText('₱100 · 5 left');
  await press(page, 'FAN SERVICE');
  await expect(page.locator('#list')).toContainText('23 films left');
  await expect(row(page, 'FIVE PHOTOS')).toContainText('₱900 · 4 left');
  await expect(row(page, 'FREE PHOTO')).toHaveCount(0);
});

test('a row without a code is mentioned after a pull', async ({ page }) => {
  await pull(page);
  await expect(page.locator('#msg')).toContainText('PAPER BAG');
});

test('a wrong key is refused and not remembered', async ({ page }) => {
  await connect(page, 'wrong');
  await expect(page.getByRole('alert')).toContainText('Wrong key');
  await page.reload();
  await press(page, 'PULL FROM SHEET');
  await expect(page.getByLabel('Key', { exact: true })).toHaveValue('');
});

test('reopening shows the last pull without signal, and a pull without signal changes nothing', async ({ page }) => {
  await pull(page);
  mode = 'offline';
  await page.reload();
  await expect(page.locator('h1')).toHaveText('FAKE CON');
  await press(page, 'BLUE');
  await page.reload(); // the open group is remembered too
  const list = await page.locator('#list').textContent();
  expect(list).toContain('PIN');

  await press(page, 'PULL FROM SHEET'); // URL and key are remembered
  await expect(page.getByRole('alert')).toContainText('No answer from the sheet');
  await press(page, 'Cancel');
  await expect(page.locator('#list')).toHaveText(list);

  mode = 'online';
  await press(page, 'PULL FROM SHEET');
  await expect(page.getByLabel('Booth')).toHaveValue(SETUP);
});

test('a sheet it cannot read: says where, and keeps the last pull', async ({ page }) => {
  await pull(page);
  const before = await page.evaluate(() => localStorage.getItem('booth'));
  const broken = [
    [tabs => { tabs['FAKE STOCK'].find(cells => cells[3] === 'Z1-P1-02')[5] = ''; }, /FAKE STOCK row \d+: PRICES is not a number/],
    [tabs => { tabs[SETUP][3][3] = 'TYPO'; }, /Bundle RED PRINT BUNDLE: no item/], // a bundle without items
  ];
  for (const [change, expected] of broken) {
    const tabs = fullBooth();
    change(tabs);
    script = fakeScript({ tabs });
    await press(page, 'PULL FROM SHEET');
    await press(page, 'Pull');
    await expect(page.getByRole('alert')).toContainText(expected);
    await expect(page.getByRole('alert')).toContainText('Nothing was changed');
    await press(page, 'Cancel');
    expect(await page.evaluate(() => localStorage.getItem('booth'))).toBe(before);
  }
});

test('a sale from the first tap to the sheet', async ({ page }) => {
  await pull(page);
  await press(page, 'Add one RED PRINT BUNDLE');
  await press(page, 'BLUE');
  await press(page, 'Add one BLUE PIN');
  await press(page, 'Add one BLUE PIN');
  await expect(page.locator('#count')).toHaveText('3 items');
  await expect(page.locator('#total')).toHaveText('₱500');
  await page.getByLabel('Buyer or note').fill('=1+1');
  await press(page, 'GCash');
  await press(page, 'Save sale');
  await expect(msg(page)).toHaveText('Saved ₱500 GCash.');
  await expect(page.locator('#money')).toHaveText('Today: ₱0 cash, ₱500 GCash, ₱500 in all');
  await expect(page.getByRole('button', { name: 'Cash', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Buyer or note')).toHaveValue('');
  await expect(row(page, 'PIN')).toContainText('5 left');
  await expect(page.locator('#warning')).toBeVisible();

  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');
  await updateButton(page).click();
  await expect(msg(page)).toHaveText('Done. Everything is in the sheet.');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  await expect(page.locator('#warning')).toBeHidden();
  expect(soldRows()).toEqual([
    ['Z1-P1', 'RED PRINT BUNDLE', 1, 'SET', 300, 'GCASH'],
    ['Z2-M1-01', 'BLUE PIN', 2, 'SALE', 100, 'GCASH'],
  ]);
  expect(script.sales()[0][10]).toBe('=1+1');

  await expect(row(page, 'PIN')).toContainText('5 left'); // now counted by the sheet, and not twice
  await updateButton(page).click();
  await expect(msg(page)).toHaveText('Everything is already sent.');
  expect(script.sales()).toHaveLength(2);
});

test('no signal: the sale survives a reload and is sent later', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  mode = 'offline';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  await page.reload();
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(soldRows()).toEqual([['Z1-M1-02', 'RED STICKER', 1, 'FREE', 0, 'CASH']]);
});

test('signal drops after the sheet wrote it: the retry does not add it again', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  mode = 'reply lost';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  expect(script.sales()).toHaveLength(1);
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(script.sales()).toHaveLength(1);
  await expect(row(page, 'SMALL PRINT')).toContainText('9 left');
});

test('reopening keeps the open sale', async ({ page }) => {
  await pull(page);
  await press(page, 'Add one RED SMALL PRINT');
  await press(page, 'GCash');
  await page.getByLabel('Buyer or note').fill('FRIEND');
  await page.reload();
  await expect(page.locator('#lines')).toHaveText('RED SMALL PRINT₱150');
  await expect(page.getByLabel('Buyer or note')).toHaveValue('FRIEND');
  await expect(page.getByRole('button', { name: 'GCash', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('cannot sell more than what is left, bundles included', async ({ page }) => {
  await pull(page);
  for (let i = 0; i < 5; i++) await press(page, 'Add one RED PRINT BUNDLE');
  for (let i = 0; i < 5; i++) await press(page, 'Add one RED SMALL PRINT');
  await expect(row(page, 'RED PRINT BUNDLE')).toContainText('none left after this');
  await press(page, 'Add one RED PRINT BUNDLE');
  await expect(msg(page)).toHaveText('No more RED PRINT BUNDLE left.');
  await expect(page.locator('#count')).toHaveText('10 items');
  await press(page, 'Remove one RED SMALL PRINT');
  await press(page, 'Add one RED PRINT BUNDLE');
  await expect(page.locator('#count')).toHaveText('10 items');
});

test('a pull is blocked while a sale is open or unsent', async ({ page }) => {
  await pull(page);
  await press(page, 'Add one RED STICKER');
  await press(page, 'PULL FROM SHEET');
  await expect(msg(page)).toHaveText('Save or clear the current sale first.');
  await press(page, 'Save sale');
  await press(page, 'PULL FROM SHEET');
  await expect(msg(page)).toContainText('Press UPDATE SHEET first. Still waiting to be sent: 1 sale.');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a change the sheet refuses stays on the phone, the others are cleared', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  mode = 'first change fails';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent, still saved on this phone');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(soldRows().map(([, item]) => item)).toEqual(['RED SMALL PRINT', 'RED STICKER']);
});

test('many sales go in several small requests', async ({ page }) => {
  await pull(page);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('booth'));
    state.sales = Array.from({ length: 12 }, (_, i) => ({
      id: `2026-${i}`, tab: state.tab, date: '2026-01-15', time: '09:05', payment: 'CASH', note: '', prizes: [], promos: [], sentPrizes: [],
      rows: [{ code: '', item: 'TIP', qty: 1, type: 'OTHER', price: 1 }],
    }));
    localStorage.setItem('booth', JSON.stringify(state));
  });
  await page.reload();
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(requests.filter(request => request.action === 'send').map(request => request.changes.length)).toEqual([10, 2]);
  expect(script.sales()).toHaveLength(12);
});

test('a sale saved while another is being sent is still waiting afterwards', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await expect(msg(page)).toHaveText('Sending…');
  await expect(updateButton(page)).toBeDisabled();
  await sell(page, 'RED SMALL PRINT');
  answer();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');
});

test('a full phone: says so, and the sale stays open', async ({ page }) => {
  await pull(page);
  await press(page, 'Add one RED STICKER');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await press(page, 'Save sale');
  await expect(msg(page)).toContainText('could not save');
  await expect(page.locator('#lines')).toContainText('RED STICKER');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
});

test('open in two windows: neither loses the sale of the other', async ({ page, context }) => {
  await pull(page);
  const second = await context.newPage();
  await second.goto(PAGE);
  await sell(page, 'RED STICKER');
  await expect(updateButton(second)).toHaveText('UPDATE SHEET (1 sale)');
  await sell(second, 'RED SMALL PRINT');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (2 sales)');
});

const undone = () => script.sales().map(cells => [cells[4], cells[11]]);

test('undo before sending: the stock comes back and the sheet never hears of it', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'Undo last');
  await expect(msg(page)).toHaveText('Undid RED SMALL PRINT, ₱150 Cash.');
  await expect(row(page, 'SMALL PRINT')).toContainText('10 left');
  await expect(page.locator('#money')).toContainText('₱0 in all');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(undone()).toEqual([['RED STICKER', '']]);
});

test('undo after sending, from History: marked UNDONE in the sheet', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT', 'RED STICKER');
  await sell(page, 'RED PRINT BUNDLE');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');

  await press(page, 'History');
  await expect(page.locator('#list .item')).toHaveCount(2);
  await expect(page.locator('#list .item').first()).toContainText('RED PRINT BUNDLE');
  await expect(page.locator('#list .item').first()).toContainText('₱300 Cash · on the sheet');
  await press(page, 'Undo RED SMALL PRINT, RED STICKER (free)');
  await expect(msg(page)).toContainText('Press UPDATE SHEET to mark it undone there.');
  await expect(row(page, 'RED SMALL PRINT')).toContainText('undone');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (−1 sale)');
  await press(page, 'Sell');
  await expect(row(page, 'SMALL PRINT')).toContainText('9 left');

  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(undone()).toEqual([['RED SMALL PRINT', 'UNDONE'], ['RED STICKER', 'UNDONE'], ['RED PRINT BUNDLE', '']]);
  await expect(row(page, 'SMALL PRINT')).toContainText('9 left');
  await updateButton(page).click();
  await expect(msg(page)).toHaveText('Everything is already sent.');
});

test('the reply got lost and the sale is undone: the sheet is told, in case it has the sale', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  mode = 'reply lost';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  await press(page, 'Undo last');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (−1 sale)');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(undone()).toEqual([['RED SMALL PRINT', 'UNDONE']]);
  await expect(row(page, 'SMALL PRINT')).toContainText('10 left');
});

test('undone while it is being sent: the undo is still waiting afterwards', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await press(page, 'Undo last');
  answer();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (−1 sale)');
  await expect(row(page, 'SMALL PRINT')).toContainText('10 left');
});

test('Undo last again undoes the sale before it, until nothing is left', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'Undo last');
  await press(page, 'Undo last');
  await expect(msg(page)).toContainText('Undid RED STICKER');
  await press(page, 'Undo last');
  await expect(msg(page)).toHaveText('Nothing to undo.');
});
