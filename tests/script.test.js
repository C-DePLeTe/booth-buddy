import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeScript } from './fake-script.js';

const sale = {
  id: '20260115-0905-abcd', date: '2026-01-15', time: '09:05', payment: 'CASH', note: '=1+1',
  rows: [
    { code: 'X-1', item: 'ONE', qty: 2, type: 'SALE', price: 50 },
    { code: '', item: 'TWO', qty: 1, type: 'OTHER', price: 10 },
  ],
};
const send = (script, body) => JSON.parse(script.post(JSON.stringify(body)));

test('adds every row of a sale, in the right columns', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, { key: 'right-key', sale }), { done: true, added: true });
  // 46037 is how Google Sheets stores Jan 15 2026
  assert.deepEqual(script.sales(), [
    [sale.id, 46037, 545 / 1440, 'X-1', 'ONE', 2, 'SALE', 50, 'FORMULA =F4*H4', 'CASH', '=1+1', ''],
    [sale.id, 46037, 545 / 1440, '', 'TWO', 1, 'OTHER', 10, 'FORMULA =F5*H5', 'CASH', '=1+1', ''],
  ]);
});

test('the same sale twice is added once', () => {
  const script = fakeScript();
  send(script, { key: 'right-key', sale });
  assert.deepEqual(send(script, { key: 'right-key', sale }), { done: true, added: false });
  assert.equal(script.sales().length, 2);
});

test('refuses a wrong key, a missing key, and a script with no key set', () => {
  const script = fakeScript();
  assert.equal(send(script, { key: 'wrong', sale }).done, false);
  assert.equal(send(script, { sale }).done, false);
  assert.equal(script.sales().length, 0);

  const noKey = fakeScript({ key: null });
  assert.equal(send(noKey, { key: null, sale }).done, false);
  assert.equal(noKey.sales().length, 0);
});

test('names a missing column and writes nothing', () => {
  const script = fakeScript({ headers: ['SALE ID', 'DATE', 'STATUS'] });
  assert.match(send(script, { key: 'right-key', sale }).error, /Column TIME is missing/);
  assert.equal(script.sales().length, 0);
});
