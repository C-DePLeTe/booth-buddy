import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeBooth, fakeScript } from './fake-script.js';

const sale = {
  id: '20260115-0905-abcd', date: '2026-01-15', time: '09:05', payment: 'CASH', note: '=1+1',
  rows: [
    { code: 'X-1', item: 'ONE', qty: 2, type: 'SALE', price: 50 },
    { code: '', item: 'TWO', qty: 1, type: 'OTHER', price: 10 },
  ],
};
const post = (script, body) => JSON.parse(script.post(JSON.stringify(body)));
const send = (script, body) => post(script, { action: 'send', ...body });
const SETUP = 'FAKE CON SETUP';
const pull = (script, booth = SETUP) => post(script, { key: 'right-key', action: 'pull', booth });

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

test('lists only the tabs ending in SETUP', () => {
  const tabs = { ...fakeBooth(), 'OTHER CON SETUP': [['']], 'SETUP NOTES': [['']] };
  assert.deepEqual(post(fakeScript({ tabs }), { key: 'right-key', action: 'booths' }),
    { done: true, booths: [SETUP, 'OTHER CON SETUP'] });
});

test('pull reads the three tables of the setup tab, and writes nothing', () => {
  const tabs = fakeBooth();
  const script = fakeScript({ tabs });
  assert.deepEqual(pull(script), {
    done: true,
    booth: { name: 'FAKE CON', stockTab: 'FAKE STOCK', salesTab: 'TEST SALES', fanServiceTab: '', kujiCode: 'ZK' },
    bundles: [
      { code: 'Z1-P1', name: 'RED PRINT BUNDLE', price: 300 },
      { code: 'Z2-P1', name: 'BLUE PRINT BUNDLE', price: 250 },
    ],
    promos: [
      { code: 'ZC-PROMO', name: '3 CARDS FOR 100', startsWith: ['CARD A', 'CARD C'], count: 3, price: 100, mix: 'ANY', writtenAs: 'PROMO' },
      { code: 'ZB-A1', name: 'BOTH BOOKS', startsWith: ['BOOK'], count: 2, price: 450, mix: 'ONE OF EACH', writtenAs: 'SET' },
    ],
  });
  assert.deepEqual(tabs, fakeBooth());
  assert.equal(script.sales().length, 0);
});

test('finds the setup columns by header text, not by position', () => {
  const tabs = fakeBooth();
  tabs[SETUP] = tabs[SETUP].map(row => ['', ...row]);
  const answer = pull(fakeScript({ tabs }));
  assert.equal(answer.done, true);
  assert.deepEqual(answer, pull(fakeScript()));
});

test('reading needs the right key too, and a refusal gives nothing away', () => {
  const script = fakeScript();
  for (const action of ['booths', 'pull']) {
    for (const key of ['wrong', undefined]) {
      assert.deepEqual(post(script, { key, action, booth: SETUP }), { done: false, error: 'Wrong key.' });
    }
  }
});

test('a setup tab it cannot read: names the tab and row, and returns nothing else', () => {
  // [row, column, what is typed there, what the error must say]
  const mistakes = [
    [4, 6, '', /FAKE CON SETUP row 4: BUNDLE PRICE/],
    [5, 6, '₱250', /FAKE CON SETUP row 5: BUNDLE PRICE/],
    [5, 5, '', /FAKE CON SETUP row 5: NAME IN THE APP/],
    [4, 7, 'Z1-P1-01', /FAKE CON SETUP row 4: ITEMS/],
    [4, 10, '', /FAKE CON SETUP row 4: ITEM NAMES STARTING WITH/],
    [5, 11, 0, /FAKE CON SETUP row 5: HOW MANY/],
    [5, 12, '', /FAKE CON SETUP row 5: PRICE FOR ALL/],
    [4, 13, 'SOME', /FAKE CON SETUP row 4: MIX/],
    [4, 15, '', /FAKE CON SETUP row 4: WRITTEN AS/],
    [8, 1, 'RAFFLE CODE', /KUJI CODE is missing from FAKE CON SETUP/],
    [3, 4, 'BLOCKS', /Column BLOCK is missing from FAKE CON SETUP/],
  ];
  for (const [row, col, typed, expected] of mistakes) {
    const tabs = fakeBooth();
    tabs[SETUP][row - 1][col - 1] = typed;
    const answer = pull(fakeScript({ tabs }));
    assert.deepEqual(Object.keys(answer), ['done', 'error']);
    assert.equal(answer.done, false);
    assert.match(answer.error, expected);
  }
});

test('refuses a booth that is not a setup tab, and an unknown action', () => {
  const script = fakeScript();
  assert.match(pull(script, 'GONE SETUP').error, /no booth tab called GONE SETUP/);
  assert.match(pull(script, 'TEST SALES').error, /no booth tab called TEST SALES/);
  assert.match(post(script, { key: 'right-key', sale }).error, /Unknown action/);
  assert.equal(script.sales().length, 0);
});
