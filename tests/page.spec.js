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
  await expect(page.locator('#chips button')).toHaveText(['RED', 'BLUE', 'CARDS', 'LIBRARY', 'RAFFLE', 'FAN SERVICE', 'Other…']);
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
  await expect(page.getByRole('dialog')).toContainText('Save or clear the current sale first.');
  await press(page, 'Close');
  await press(page, 'Save sale');
  await press(page, 'PULL FROM SHEET');
  await expect(page.getByRole('dialog')).toContainText('Press UPDATE SHEET first. Still waiting to be sent: 1 sale.');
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

test('a sale saved while another is being sent goes along', async ({ page }) => {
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
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  expect(soldRows().map(([, item]) => item)).toEqual(['RED STICKER', 'RED SMALL PRINT']);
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

test('undone while it is being sent: the undo goes along', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await press(page, 'Undo last');
  answer();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  expect(undone()).toEqual([['RED SMALL PRINT', 'UNDONE']]);
  await expect(row(page, 'SMALL PRINT')).toContainText('10 left');
});

test('Undo last again undoes the sale before it, until nothing is left', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'Undo last');
  await page.waitForTimeout(600); // any faster is taken for a double tap
  await press(page, 'Undo last');
  await expect(msg(page)).toContainText('Undid RED STICKER');
  await page.waitForTimeout(600);
  await press(page, 'Undo last');
  await expect(msg(page)).toHaveText('Nothing to undo.');
});

const total = page => page.locator('#total');
const group = (page, name) => press(page, name);
const add = async (page, name, times = 1) => { for (let i = 0; i < times; i++) await press(page, `Add one ${name}`); };

async function saveAndSend(page) {
  await press(page, 'Save sale');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
}

test('promos apply by themselves, each written the way the sheet counts it', async ({ page }) => {
  await pull(page);
  await group(page, 'CARDS');
  await add(page, 'CARD A1', 2);
  await expect(total(page)).toHaveText('₱100');
  await add(page, 'CARD C1');
  await expect(page.locator('#lines')).toContainText('3 CARDS FOR 100−₱50');
  await expect(total(page)).toHaveText('₱100');
  await group(page, 'LIBRARY');
  await add(page, 'LIBRARY BOOK RED');
  await add(page, 'LIBRARY BOOK BLUE');
  await group(page, 'FAN SERVICE');
  await add(page, 'PHOTO ONLY', 3);
  await expect(total(page)).toHaveText('₱950');
  await saveAndSend(page);
  expect(soldRows()).toEqual([
    ['ZX-C1-01', 'CARD A1', 2, 'SALE', 50, 'CASH'],
    ['ZX-C1-02', 'CARD C1', 1, 'SALE', 50, 'CASH'],
    ['ZF-01', 'PHOTO ONLY', 2, 'SALE', 200, 'CASH'],
    ['ZC-PROMO', '3 CARDS FOR 100', 1, 'PROMO', -50, 'CASH'],
    ['ZB-A1', 'BOTH BOOKS', 1, 'SET', 450, 'CASH'],
    ['ZF-03', 'FREE PHOTO', 1, 'FREE', 0, 'CASH'],
  ]);
  await expect(page.locator('#list')).toContainText('20 films left');
  await group(page, 'LIBRARY');
  await expect(row(page, 'BOOK RED')).toContainText('2 left');
  await press(page, 'History');
  await expect(page.locator('#list')).toContainText('3 CARDS FOR 100, BOTH BOOKS, BUY 2 PHOTOS GET 1');
});

test('a promo can be skipped for one sale', async ({ page }) => {
  await pull(page);
  await group(page, 'CARDS');
  await add(page, 'CARD A1', 3);
  await press(page, 'Skip promo 3 CARDS FOR 100');
  await expect(total(page)).toHaveText('₱150');
  await press(page, 'Use promo 3 CARDS FOR 100');
  await expect(total(page)).toHaveText('₱100');
  await press(page, 'Skip promo 3 CARDS FOR 100');
  await press(page, 'Save sale');
  await add(page, 'CARD A1', 3);
  await expect(total(page)).toHaveText('₱100');
});

test('prices can be changed, one can be free, and Other and tips have no code', async ({ page }) => {
  await pull(page);
  await add(page, 'RED SMALL PRINT', 3);
  await press(page, 'Change the price of RED SMALL PRINT');
  await press(page, 'Make 1 of them free');
  await expect(total(page)).toHaveText('₱300');
  await page.getByRole('button', { name: 'Change the price of RED SMALL PRINT' }).first().click();
  await page.getByLabel('Price each, in pesos').fill('12.5');
  await press(page, 'Set price');
  await expect(page.getByRole('alert')).toContainText('whole number');
  await page.getByLabel('Price each, in pesos').fill('120');
  await press(page, 'Set price');

  await press(page, 'Other…');
  await page.getByLabel('Price, in pesos').fill('30');
  await press(page, 'Add item');
  await expect(page.getByRole('alert')).toHaveText('Type what it is.');
  await page.getByLabel('What is it?').fill('OLD PRINT');
  await press(page, 'Add item');
  await press(page, 'Other…');
  await page.getByLabel('Price, in pesos').fill('20');
  await press(page, 'Add as tip');
  await expect(total(page)).toHaveText('₱290');
  await expect(row(page, 'SMALL PRINT')).toContainText('7 left');
  await saveAndSend(page);
  expect(soldRows()).toEqual([
    ['Z1-P1-02', 'RED SMALL PRINT', 2, 'SALE', 120, 'CASH'],
    ['Z1-P1-02', 'RED SMALL PRINT', 1, 'FREE', 0, 'CASH'],
    ['', 'OLD PRINT', 1, 'OTHER', 30, 'CASH'],
    ['', 'TIP', 1, 'OTHER', 20, 'CASH'],
  ]);
});

test('kuji prizes: no more than the pulls or the stock, now or later from History', async ({ page }) => {
  await pull(page);
  await group(page, 'RAFFLE');
  await add(page, 'RAFFLE PULL', 2);
  await press(page, 'Pick');
  const plus = name => page.getByRole('button', { name: `Add ${name}`, exact: true });
  await plus('A: BIG PRIZE').click();
  await expect(plus('A: BIG PRIZE')).toBeDisabled(); // there was only one
  await plus('B: SMALL PRIZE').click();
  await expect(plus('B: SMALL PRIZE')).toBeDisabled(); // both pulls have a prize
  await press(page, 'Done');
  await press(page, 'Remove one RAFFLE PULL');
  await expect(page.locator('#lines')).toContainText('Prizes: 1 of 1 picked');
  await saveAndSend(page);
  expect(soldRows()).toEqual([['ZK-PULL', 'RAFFLE PULL', 1, 'SALE', 100, 'CASH'], ['ZK-A1', 'A: BIG PRIZE', 1, 'PRIZE', 0, 'CASH']]);

  await press(page, 'History');
  await press(page, 'Prizes of RAFFLE PULL');
  await press(page, 'Remove A: BIG PRIZE');
  await plus('B: SMALL PRIZE').click();
  await press(page, 'Done');
  await expect(page.locator('#list')).toContainText('Won: B: SMALL PRIZE');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 prize edit)');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  expect(undone()).toEqual([['RAFFLE PULL', ''], ['A: BIG PRIZE', 'UNDONE'], ['B: SMALL PRIZE', '']]);
  await press(page, 'Prizes of RAFFLE PULL');
  await expect(page.locator('dialog .item').first()).toContainText('1 left');
  await expect(page.locator('dialog .item').last()).toContainText('3 left');
});

const stockCell = code => script.tab('FAKE STOCK').find(cells => cells[3] === code)[7];
const changedStock = (code, stock) => {
  const tabs = fullBooth();
  tabs['FAKE STOCK'].find(cells => cells[3] === code)[7] = stock;
  return tabs;
};
const startBox = (page, name) => page.getByRole('textbox', { name: `Starting stock of ${name}`, exact: true });

test('starting stock: changed, sent, and logged', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'Starting stock');
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('10'); // a sale doesn't change it
  await expect(row(page, 'SMALL PRINT')).toContainText('1 sold · 9 left');
  await press(page, 'One more RED SMALL PRINT');
  await press(page, 'One more RED SMALL PRINT');
  await expect(row(page, 'SMALL PRINT')).toContainText('1 sold · 11 left');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale, 1 stock)');
  await page.reload();
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('12');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('12');
  expect(stockCell('Z1-P1-02')).toBe(12);
  expect(script.tab('STOCK LOG')[1].slice(1, 5)).toEqual(['Z1-P1-02', 'RED SMALL PRINT', 10, 12]);
});

test('starting stock: not below what is sold, and only whole numbers', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT', 'RED SMALL PRINT');
  await press(page, 'Starting stock');
  await startBox(page, 'RED SMALL PRINT').fill('1');
  await startBox(page, 'RED SMALL PRINT').press('Enter');
  await expect(msg(page)).toContainText("can't go below 2");
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('10');
  await startBox(page, 'RED SMALL PRINT').fill('2.5');
  await startBox(page, 'RED SMALL PRINT').press('Enter');
  await expect(msg(page)).toHaveText('Type a whole number.');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 sale)');

  await press(page, 'RAFFLE');
  await expect(page.locator('#list')).toContainText('5 prizes in all, so 5 pulls to sell.');
  await press(page, 'One less B: SMALL PRIZE');
  await expect(page.locator('#list')).toContainText('4 prizes in all, so 4 pulls to sell.');
  await press(page, 'FAN SERVICE');
  await expect(page.locator('#list')).toContainText('25 films in all, 2 wasted, 23 left');
});

test('an oversold item can be raised one by one', async ({ page }) => {
  script = fakeScript({ tabs: fullBooth(), sales: [['1', 46037, 0.5, 'Z1-M1-02', 'RED STICKER', 11, 'FREE', 0, 0, 'CASH', '', '']] });
  await pull(page);
  await expect(row(page, 'STICKER')).toContainText('sold out');
  await press(page, 'Starting stock');
  await press(page, 'One more RED STICKER');
  await expect(startBox(page, 'RED STICKER')).toHaveValue('9');
});

for (const [choice, start, due] of [['7, from the sheet', '7', '0 sales'], ['11, from this phone', '11', '1 stock']]) {
  test(`the sheet's number was changed meanwhile: pick ${choice}`, async ({ page }) => {
    await pull(page);
    await press(page, 'Starting stock');
    await press(page, 'One more RED SMALL PRINT');
    script = fakeScript({ tabs: changedStock('Z1-P1-02', 7) });
    await updateButton(page).click();
    await expect(page.getByRole('dialog')).toContainText('from 10 to 11, but meanwhile the sheet was changed to 7');
    expect(stockCell('Z1-P1-02')).toBe(7);
    await press(page, choice);
    await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue(start);
    await expect(updateButton(page)).toHaveText(`UPDATE SHEET (${due})`);
    await updateButton(page).click();
    await expect(msg(page)).toContainText(/Done|already sent/);
    expect(stockCell('Z1-P1-02')).toBe(Number(start));
  });
}

test('a stock change whose answer got lost, then changed again: both arrive', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await press(page, 'One more RED SMALL PRINT');
  mode = 'reply lost';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  await press(page, 'One more RED SMALL PRINT');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  expect(stockCell('Z1-P1-02')).toBe(12);
  expect(script.tab('STOCK LOG').slice(1).map(cells => [cells[3], cells[4]])).toEqual([[10, 11], [11, 12]]);
});

test('the key changed while a sale is waiting: it can be typed in, and the sale is sent', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  script = fakeScript({ tabs: fullBooth(), key: 'new-key' });
  await updateButton(page).click();
  await expect(msg(page)).toHaveText('Wrong key.');
  await press(page, 'PULL FROM SHEET');
  await press(page, 'Change URL or key');
  await page.getByLabel('Key', { exact: true }).fill('new-key');
  await press(page, 'Show booths');
  await expect(page.getByRole('alert')).toContainText('Press UPDATE SHEET first');
  await press(page, 'Pull');
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  await press(page, 'Cancel');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(script.sales()).toHaveLength(1);
});

test('an old request that arrives late cannot bring back an undone sale', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  mode = 'offline';
  let late;
  page.on('request', request => { if (request.url() === SCRIPT) late ??= request.postData(); });
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  await press(page, 'Undo last');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(JSON.parse(late).changes[0].kind).toBe('sale');
  script.post(late);
  expect(script.sales()).toHaveLength(0);
});

test('two sales never get the same ID', async ({ page }) => {
  await pull(page);
  await page.evaluate(() => {
    const numbers = [0.5, 0.5, 0.25];
    Math.random = () => numbers.shift() ?? 0.75;
  });
  await sell(page, 'RED STICKER');
  await sell(page, 'RED STICKER');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(new Set(script.sales().map(([id]) => id)).size).toBe(2);
});

test('a stock change of which only the log failed stays waiting, and can be changed back', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await press(page, 'One more RED SMALL PRINT');
  script.failWrite('STOCK LOG');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent');
  expect(stockCell('Z1-P1-02')).toBe(11);
  await press(page, 'One less RED SMALL PRINT');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(stockCell('Z1-P1-02')).toBe(10);
});

test('changes while a long send is going on: nothing breaks, and an undone sale is never added', async ({ page }) => {
  await pull(page);
  for (let i = 0; i < 11; i++) await sell(page, i < 10 ? 'RED SMALL PRINT' : 'RED STICKER');
  await press(page, 'Starting stock');
  await press(page, 'One more RED STICKER');
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await press(page, 'One more RED STICKER');
  await press(page, 'Undo last');
  answer();
  await expect(msg(page)).toHaveText('Done. Everything is in the sheet.');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
  expect(script.sales()).toHaveLength(10);
  expect(stockCell('Z1-M1-02')).toBe(10);
});

test('the question about a changed stock number does not replace an open dialog', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await press(page, 'One more RED SMALL PRINT');
  await press(page, 'Sell');
  await press(page, 'Add one RED STICKER');
  script = fakeScript({ tabs: changedStock('Z1-P1-02', 7) });
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await press(page, 'Change the price of RED STICKER');
  answer();
  await expect(msg(page)).toContainText('The sheet says 7');
  await expect(page.getByLabel('Price each, in pesos')).toBeVisible();
  await press(page, 'Cancel');
  await updateButton(page).click();
  await expect(page.getByRole('dialog')).toContainText('Which one is right?');
});

test('after typing a count, the next tap works and the next box keeps its place', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await startBox(page, 'RED SMALL PRINT').fill('20');
  await page.getByRole('button', { name: 'One more RED STICKER' }).tap();
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('20');
  await expect(startBox(page, 'RED STICKER')).toHaveValue('9');
  await startBox(page, 'RED SMALL PRINT').fill('30');
  await page.getByRole('button', { name: 'One more RED SMALL PRINT' }).tap();
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('31');
  await startBox(page, 'RED SMALL PRINT').fill('40');
  await startBox(page, 'RED STICKER').tap();
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (2 stock)');
  await page.waitForTimeout(400); // longer than the page waits before it draws
  await expect(startBox(page, 'RED STICKER')).toBeFocused();
  await page.getByRole('button', { name: 'BLUE', exact: true }).tap();
  await expect(startBox(page, 'BLUE PIN')).toBeVisible();
});

const centre = async locator => { const box = await locator.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
const undoButton = (page, title) => page.getByRole('button', { name: `Undo ${title}`, exact: true });
const struckOut = page => page.locator('#list div.undone');

test('a double tap on Undo in History undoes only that sale', async ({ page }) => {
  await pull(page);
  for (const name of ['RED STICKER', 'RED SMALL PRINT', 'RED PRINT BUNDLE']) await sell(page, name);
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await press(page, 'History');
  const at = await centre(undoButton(page, 'RED SMALL PRINT'));
  await page.mouse.click(...at);
  await page.waitForTimeout(120);
  await page.mouse.click(...at);
  await expect(struckOut(page)).toHaveText(['RED SMALL PRINT']);
});

test('a double tap on Undo last undoes one sale', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'History');
  await page.getByRole('button', { name: 'Undo last' }).dblclick();
  await expect(struckOut(page)).toHaveText(['RED SMALL PRINT']);
});

test('nothing moves under the finger when a send finishes', async ({ page }) => {
  await pull(page);
  for (const name of ['RED STICKER', 'RED SMALL PRINT', 'RED PRINT BUNDLE']) await sell(page, name);
  await press(page, 'History');
  const before = await centre(undoButton(page, 'RED SMALL PRINT'));
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(await centre(undoButton(page, 'RED SMALL PRINT'))).toEqual(before);
});

test('a count being typed when an answer arrives is not taken half', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await press(page, 'Starting stock');
  const box = page.getByLabel('Starting stock of RED SMALL PRINT');
  await box.click();
  await page.keyboard.type('15');
  answer();
  await expect(msg(page)).toContainText('Done');
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('150');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (1 stock)');
  expect(script.tab('STOCK LOG')).toBe(null);
});

test('an undo the phone could not save is taken back', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED SMALL PRINT');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await press(page, 'Undo last');
  await expect(msg(page)).toContainText('could not save');
  await expect(page.locator('#money')).toContainText('₱150 in all');
});

test('a dialog closes when another window changed something', async ({ page, context }) => {
  await pull(page);
  await press(page, 'Add one RED SMALL PRINT');
  await press(page, 'Add one RED SMALL PRINT');
  await press(page, 'Change the price of RED SMALL PRINT');
  const other = await context.newPage();
  await other.goto(PAGE);
  await other.getByLabel('Buyer or note').fill('x');
  await expect(page.locator('#note')).toHaveValue('x');
  await expect(page.getByRole('dialog')).toBeHidden(); // its line belongs to what the page knew before
  await expect(page.locator('#count')).toHaveText('2 items');
});

const livePrizes = () => script.sales().filter(cells => cells[6] === 'PRIZE' && cells[11] !== 'UNDONE').map(cells => cells[3]);
async function pickPrize(page, name) {
  await press(page, 'Prizes of RAFFLE PULL');
  await press(page, name);
  await press(page, 'Done');
}
async function sendPull(page) {
  await pull(page);
  await press(page, 'RAFFLE');
  await press(page, 'Add one RAFFLE PULL');
  await press(page, 'Save sale');
  await press(page, 'History');
}

test('a prize whose answer got lost and is taken back: the sheet is told', async ({ page }) => {
  await sendPull(page);
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await pickPrize(page, 'Add B: SMALL PRIZE');
  mode = 'reply lost';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('safe to press again');
  expect(livePrizes()).toEqual(['ZK-B1']);
  await pickPrize(page, 'Remove B: SMALL PRIZE');
  mode = 'online';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(livePrizes()).toEqual([]);
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (0 sales)');
});

test('a prize swap that failed halfway and is swapped back: the sheet gets the prize again', async ({ page }) => {
  await sendPull(page);
  await pickPrize(page, 'Add B: SMALL PRIZE');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  await pickPrize(page, 'Remove B: SMALL PRIZE');
  await pickPrize(page, 'Add A: BIG PRIZE');
  script.failWrite('TEST SALES', { skip: 1 });
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent');
  await pickPrize(page, 'Remove A: BIG PRIZE');
  await pickPrize(page, 'Add B: SMALL PRIZE');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(livePrizes()).toEqual(['ZK-B1']);
});

test('a stock change that may be in the sheet stays remembered when the next try fails otherwise', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await press(page, 'One more RED SMALL PRINT');
  script.failWrite('STOCK LOG');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent');
  mode = 'first change fails';
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent');
  mode = 'online';
  await press(page, 'One less RED SMALL PRINT');
  await updateButton(page).click();
  await expect(msg(page)).toContainText(/Done|already sent/);
  expect(stockCell('Z1-P1-02')).toBe(10);
});

test('a refused change in the first request does not stop the later ones', async ({ page }) => {
  await pull(page);
  for (let i = 0; i < 12; i++) await sell(page, i < 10 ? 'RED SMALL PRINT' : 'RED STICKER');
  script.failWrite('TEST SALES', { skip: 2 });
  await updateButton(page).click();
  await expect(msg(page)).toContainText('1 not sent');
  expect(script.sales()).toHaveLength(11);
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect(script.sales()).toHaveLength(12);
});

test('the question about a changed stock number does not interrupt typing a count', async ({ page }) => {
  await pull(page);
  await press(page, 'Starting stock');
  await press(page, 'One more RED SMALL PRINT');
  script = fakeScript({ tabs: changedStock('Z1-P1-02', 7) });
  let answer;
  answering = new Promise(resolve => { answer = resolve; });
  await updateButton(page).click();
  await startBox(page, 'RED STICKER').click();
  await page.keyboard.type('5');
  answer();
  await expect(msg(page)).toContainText('The sheet says 7');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(startBox(page, 'RED STICKER')).toHaveValue('50');
  await updateButton(page).click();
  await expect(page.getByRole('dialog')).toContainText('Which one is right?');
});

test('a count being typed is not taken half when another window saves', async ({ page, context }) => {
  await pull(page);
  const second = await context.newPage();
  await second.goto(PAGE);
  await press(page, 'Starting stock');
  await startBox(page, 'RED SMALL PRINT').click();
  await page.keyboard.type('15');
  await press(second, 'One more RED STICKER');
  await page.waitForTimeout(300);
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(startBox(page, 'RED SMALL PRINT')).toHaveValue('150');
  await expect(updateButton(page)).toHaveText('UPDATE SHEET (2 stock)');
});

test('Undo still works after the phone sets its clock back', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  await sell(page, 'RED SMALL PRINT');
  await press(page, 'Undo last');
  await page.evaluate(() => { Date.now = () => 0; });
  await page.waitForTimeout(600);
  await press(page, 'Undo last');
  await expect(msg(page)).toContainText('Undid RED STICKER');
});

/** Types the URL of a second pretend sheet, and returns that sheet. */
async function typeOtherUrl(page) {
  const other = fakeScript({ tabs: fullBooth() });
  await page.context().route('https://other.test/exec', route => route.fulfill({
    body: other.post(route.request().postData()), headers: { 'Access-Control-Allow-Origin': '*' },
  }));
  await press(page, 'PULL FROM SHEET');
  await press(page, 'Change URL or key');
  await page.getByLabel('Script URL').fill('https://other.test/exec');
  await press(page, 'Show booths');
  return other;
}

test('another URL while a sale is waiting: warns first, and going back keeps the old sheet', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  const other = await typeOtherUrl(page);
  await expect(page.getByRole('dialog')).toContainText('Still waiting to be sent: 1 sale.');
  await press(page, 'Back');
  await expect(page.getByLabel('Script URL')).toHaveValue('https://other.test/exec');
  await press(page, 'Cancel');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect([script.sales().length, other.sales().length]).toEqual([1, 0]);
});

test('another URL while a sale is waiting: can still be used, such as after a new deployment', async ({ page }) => {
  await pull(page);
  await sell(page, 'RED STICKER');
  const other = await typeOtherUrl(page);
  await press(page, 'Use the new URL');
  await expect(page.getByRole('alert')).toContainText('Press UPDATE SHEET first');
  await press(page, 'Cancel');
  await updateButton(page).click();
  await expect(msg(page)).toContainText('Done');
  expect([script.sales().length, other.sales().length]).toEqual([0, 1]);
});

test('another URL with nothing waiting: no warning', async ({ page }) => {
  await pull(page);
  await typeOtherUrl(page);
  await expect(page.getByLabel('Booth')).toBeVisible();
});
