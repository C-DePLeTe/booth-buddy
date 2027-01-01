import { test, expect } from '@playwright/test';
import { fakeScript, fullBooth } from './fake-script.js';

const PAGE = 'http://booth.test/';
const SCRIPT = 'https://script.test/exec';
const SETUP = 'FAKE CON SETUP';
let script, mode;

test.beforeEach(async ({ context, page }) => {
  script = fakeScript({ tabs: fullBooth() });
  mode = 'online';
  await context.route(PAGE + '**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: file });
  });
  await context.route(SCRIPT, route => {
    if (mode === 'offline') return route.abort('internetdisconnected');
    const body = script.post(route.request().postData());
    return route.fulfill({ body, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(PAGE);
});

const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
const row = (page, name) => page.locator('#list .item').filter({ hasText: name });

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
    'RED PRINT BUNDLE₱300 · 10 left',
    'BIG PRINTPRINTS · FIRST SET₱250 · 20 left',
    'SMALL PRINT₱150 · 10 left',
    'BIG PRINTGOODS · SECOND SET₱200 · 5 left',
    'STICKER₱0 · 8 left',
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
