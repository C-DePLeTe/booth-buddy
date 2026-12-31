import { test, expect } from '@playwright/test';
import { fakeScript } from './fake-script.js';

const PAGE = 'http://booth.test/';
const SCRIPT = 'https://script.test/exec';
let script, mode;

test.beforeEach(async ({ context, page }) => {
  script = fakeScript();
  mode = 'online';
  await context.route(PAGE + '**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: file });
  });
  await context.route(SCRIPT, route => {
    if (mode === 'offline') return route.abort('internetdisconnected');
    const body = script.post(route.request().postData());
    if (mode === 'reply lost') return route.abort('connectionreset');
    return route.fulfill({ body, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(PAGE);
});

async function send(page, key = 'right-key') {
  await page.getByLabel('Script URL').fill(SCRIPT);
  await page.getByLabel('Key').fill(key);
  await page.getByRole('button').click();
}

test('pressing twice adds the sale once', async ({ page }) => {
  await send(page);
  await expect(page.locator('#msg')).toContainText('was added');
  await send(page);
  await expect(page.locator('#msg')).toContainText('not added again');
  expect(script.sales()).toHaveLength(1);
});

test('a wrong key is refused', async ({ page }) => {
  await send(page, 'wrong');
  await expect(page.locator('#msg')).toContainText('Wrong key');
  expect(script.sales()).toHaveLength(0);
});

test('no signal: says so, and the sale survives a reload and sends later', async ({ page }) => {
  mode = 'offline';
  await send(page);
  await expect(page.locator('#msg')).toContainText('safe to press again');
  const saved = await page.locator('#sale').textContent();
  expect(saved).toContain('not sent yet');

  await page.reload();
  await expect(page.locator('#sale')).toHaveText(saved);
  mode = 'online';
  await page.getByRole('button').click(); // URL and key are remembered
  await expect(page.locator('#msg')).toContainText('was added');
  expect(saved).toContain(script.sales()[0][0]);
});

test('signal drops after the sheet wrote it: the retry does not add it again', async ({ page }) => {
  mode = 'reply lost';
  await send(page);
  await expect(page.locator('#msg')).toContainText('safe to press again');
  mode = 'online';
  await send(page);
  await expect(page.locator('#msg')).toContainText('not added again');
  expect(script.sales()).toHaveLength(1);
});
