import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import { fakeScript, fullBooth } from './fake-script.js';

const SCRIPT = 'https://script.test/exec';
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };

// A real little server, because keeping a copy only works on https or localhost.
function serve() {
  const server = http.createServer((request, response) => {
    const file = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[file.split('.').pop()] });
    response.end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, 'localhost', () => resolve(server)));
}

test('the page opens, sells and keeps the sale with no signal at all', async ({ page, context }) => {
  const server = await serve();
  const address = `http://localhost:${server.address().port}/`;
  const script = fakeScript({ tabs: fullBooth() });
  await context.route(SCRIPT, route => route.fulfill({
    body: script.post(route.request().postData()), headers: { 'Access-Control-Allow-Origin': '*' },
  }));
  await page.goto(address);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole('button', { name: 'PULL FROM SHEET' }).click();
  await page.getByLabel('Script URL').fill(SCRIPT);
  await page.getByLabel('Key', { exact: true }).fill('right-key');
  await page.getByRole('button', { name: 'Show booths' }).click();
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(page.locator('#msg')).toContainText('Pulled');
  await page.close();

  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await context.unroute(SCRIPT);
  await context.route(SCRIPT, route => route.abort('internetdisconnected'));

  const offline = await context.newPage();
  await offline.goto(address + '?from=home');
  await expect(offline.locator('h1')).toHaveText('FAKE CON');
  await expect(offline.locator('header')).toHaveCSS('background-color', 'rgb(23, 70, 209)'); // the style is there too
  await offline.getByRole('button', { name: 'Add one RED STICKER' }).click();
  await offline.getByRole('button', { name: 'Save sale' }).click();
  await offline.reload();
  await expect(offline.locator('#update')).toHaveText('UPDATE SHEET (1 sale)');
});
