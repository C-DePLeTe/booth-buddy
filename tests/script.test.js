import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeBooth, fakeScript } from './fake-script.js';

const HEADERS = ['SALE ID', 'DATE', 'TIME', 'CODE', 'ITEM', 'QTY', 'TYPE', 'PRICE', 'TOTAL', 'PAYMENT', 'BUYER / NOTE', 'STATUS'];
const sale = {
  id: '20260115-0905-abcd', date: '2026-01-15', time: '09:05', payment: 'CASH', note: '=1+1',
  rows: [
    { code: 'X-1', item: 'ONE', qty: 2, type: 'SALE', price: 50 },
    { code: '', item: 'TWO', qty: 1, type: 'OTHER', price: 10 },
  ],
};
const post = (script, body) => JSON.parse(script.post(JSON.stringify(body)));
const SETUP = 'FAKE CON SETUP';
const pull = (script, booth = SETUP) => post(script, { key: 'right-key', action: 'pull', booth });
let sends = 0;
const send = (script, changes, { key = 'right-key', booth = SETUP, phone = 'phone', number = ++sends } = {}) =>
  post(script, { key, action: 'send', booth, phone, number, changes });

const sold = (changed = {}) => ({ kind: 'sale', sale: { ...sale, prizes: [], ...changed } });
const DONE = { done: true };
// The two rows of `sale`, as they land from sheet row `at` on. 46037 is how Sheets stores Jan 15 2026.
const saleRows = (at = 4, id = sale.id) => [
  [id, 46037, 545 / 1440, 'X-1', 'ONE', 2, 'SALE', 50, `FORMULA =F${at}*H${at}`, 'CASH', '=1+1', ''],
  [id, 46037, 545 / 1440, '', 'TWO', 1, 'OTHER', 10, `FORMULA =F${at + 1}*H${at + 1}`, 'CASH', '=1+1', ''],
];

test('adds every row of a sale in the right columns, and answers with what is used', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [sold()]), { done: true, results: [DONE], used: { 'X-1': { SALE: 2 } } });
  assert.deepEqual(script.sales(), saleRows());
  assert.equal(script.locked(), false);
});

test('prizes go in the same write as the sale', () => {
  const script = fakeScript();
  const prize = { code: 'ZK-A1', item: 'A: BIG PRIZE', qty: 1, type: 'PRIZE', price: 0 };
  assert.deepEqual(send(script, [sold({ prizes: [prize] })]).used, { 'X-1': { SALE: 2 }, 'ZK-A1': { PRIZE: 1 } });
  assert.deepEqual(script.sales().map(row => row[6]), ['SALE', 'OTHER', 'PRIZE']);
});

test('the same sale twice is added once, in one request or two', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [sold(), sold()]).results, [DONE, DONE]);
  assert.deepEqual(send(script, [sold()]).results, [DONE]);
  assert.deepEqual(script.sales(), saleRows());
});

test("the booth's setup tab says which tab the sales go to", () => {
  const tabs = fakeBooth();
  tabs[SETUP][5][1] = 'OTHER SALES';
  tabs['OTHER SALES'] = [['TITLE'], [], HEADERS];
  const script = fakeScript({ tabs });
  assert.deepEqual(send(script, [sold()]).results, [DONE]);
  assert.equal(script.tab('OTHER SALES').length, 5);
  assert.equal(script.sales().length, 0);
});

test('one change that fails does not stop the others', () => {
  const script = fakeScript();
  const { results } = send(script, [sold({ id: 'a' }), sold({ id: 'b', date: undefined }), sold({ id: 'c' })]);
  assert.deepEqual(results.map(result => result.done), [true, false, true]);
  assert.ok(results[1].error);
  assert.deepEqual(script.sales(), [...saleRows(4, 'a'), ...saleRows(6, 'c')]);
});

test('a write that only fails at the flush fails its own change, and a retry adds it', () => {
  const script = fakeScript();
  script.failWrite('TEST SALES', { late: true });
  const { results } = send(script, [sold({ id: 'a' }), sold({ id: 'b' }), sold({ id: 'a' })]);
  assert.deepEqual(results.map(result => result.done), [false, true, true]);
  assert.deepEqual(script.sales(), [...saleRows(4, 'b'), ...saleRows(6, 'a')]);
});

test('writing past the last row of the grid adds rows first', () => {
  const script = fakeScript({ maxRows: 4 });
  assert.deepEqual(send(script, [sold({ id: 'a' }), sold({ id: 'b' })]).results, [DONE, DONE]);
  assert.deepEqual(script.sales(), [...saleRows(4, 'a'), ...saleRows(6, 'b')]);
});

test('a day totals box that reaches further down than the sales leaves no gap, and stays', () => {
  const box = [...Array(13).fill(''), 'DEC 1', 100];
  const script = fakeScript({ sales: [[...box], [...box], [...box]] });
  send(script, [sold()]);
  assert.deepEqual(script.sales(), [...saleRows().map(row => [...row, '', 'DEC 1', 100]), box]);
});

test('a sales row it cannot read stops everything before any write', () => {
  const script = fakeScript({ sales: [salesRow(['1', 'Z1-P1-01', 'two', 'SALE'])] });
  const answer = send(script, [sold()]);
  assert.deepEqual(Object.keys(answer), ['done', 'error']);
  assert.match(answer.error, /TEST SALES row 4: QTY/);
  assert.equal(script.sales().length, 1);
});

test('refuses a wrong key, a missing key, and a script with no key set', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [sold()], { key: 'wrong' }), { done: false, error: 'Wrong key.' });
  assert.deepEqual(send(script, [sold()], { key: null }), { done: false, error: 'Wrong key.' });
  assert.equal(script.sales().length, 0);

  const noKey = fakeScript({ key: null });
  assert.equal(send(noKey, [sold()], { key: null }).done, false);
  assert.equal(noKey.sales().length, 0);
});

test('names a missing column or booth, and writes nothing', () => {
  const script = fakeScript({ headers: ['SALE ID', 'DATE', 'STATUS'] });
  assert.match(send(script, [sold()]).error, /Column TIME is missing/);
  assert.match(send(script, [sold()], { booth: 'TEST SALES' }).error, /no booth tab called TEST SALES/);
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
  const { done, booth, bundles, promos } = pull(script);
  assert.deepEqual({ done, booth, bundles, promos }, {
    done: true,
    booth: { name: 'FAKE CON', stockTab: 'FAKE STOCK', salesTab: 'TEST SALES', fanServiceTab: 'FAKE FAN SERVICE', kujiCode: 'ZK' },
    bundles: [
      { code: 'Z1-P1', name: 'RED PRINT BUNDLE', price: 300 },
      { code: 'Z2-P1', name: 'BLUE PRINT BUNDLE', price: 250 },
    ],
    promos: [
      { code: 'ZC-PROMO', name: '3 CARDS FOR 100', startsWith: ['CARD A', 'CARD C'], count: 3, price: 100, mix: 'ANY', writtenAs: 'PROMO' },
      { code: 'ZB-A1', name: 'BOTH BOOKS', startsWith: ['BOOK'], count: 2, price: 450, mix: 'ONE OF EACH', writtenAs: 'SET' },
      { code: 'ZK-FREE', name: 'BUY 2 PULLS GET 1', startsWith: ['RAFFLE PULL'], count: 3, price: 200, mix: 'ANY', writtenAs: 'PROMO' },
      { code: 'ZF-03', name: 'BUY 2 PHOTOS GET 1', startsWith: ['PHOTO ONLY'], count: 3, price: 400, mix: 'ANY', writtenAs: 'FREE' },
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

test('pull reads the stock tab: no summary, no promo rows, and each item under its own group', () => {
  const { items } = pull(fakeScript());
  assert.deepEqual(items, [
    { code: 'Z1-P1-01', name: 'BIG PRINT', price: 250, group: 'RED', block: 'PRINTS', set: 'FIRST SET', stock: 20 },
    { code: 'Z1-P1-02', name: 'SMALL PRINT', price: 150, group: 'RED', block: 'PRINTS', set: 'FIRST SET', stock: 10 },
    { code: 'Z1-M1-01', name: 'BIG PRINT', price: 200, group: 'RED', block: 'GOODS', set: 'SECOND SET', stock: 5 },
    { code: 'Z1-M1-02', name: 'STICKER', price: 0, group: 'RED', block: 'GOODS', set: 'SECOND SET', stock: 8 },
    { code: 'Z2-P1-01', name: 'BIG PRINT', price: 250, group: 'BLUE', block: 'PRINTS', set: 'THIRD SET', stock: 0 },
    { code: 'Z2-M1-01', name: 'PIN', price: 100, group: 'BLUE', block: 'PRINTS', set: 'THIRD SET', stock: 7 },
  ]);
});

test('a name without a code is skipped and reported, and nothing else is', () => {
  const tabs = fakeBooth();
  tabs['FAKE FAN SERVICE'][7][0] = '';
  const row = tabs['FAKE STOCK'].findIndex(cells => cells[4] === 'PAPER BAG') + 1;
  const answer = pull(fakeScript({ tabs }));
  assert.equal(answer.done, true);
  assert.deepEqual(answer.skipped, [`FAKE STOCK row ${row}: PAPER BAG`, 'FAKE FAN SERVICE row 8: FIVE PHOTOS']);
});

test('pull reads the kuji: prizes apart from the pull, which has no stock number', () => {
  const where = { group: 'RAFFLE', block: 'RAFFLE', set: 'FIRST DRAW' };
  assert.deepEqual(pull(fakeScript()).kuji, {
    pull: { code: 'ZK-PULL', name: 'RAFFLE PULL', price: 100, ...where },
    prizes: [
      { code: 'ZK-A1', name: 'A: BIG PRIZE', price: 800, ...where, stock: 1 },
      { code: 'ZK-B1', name: 'B: SMALL PRIZE', price: 0, ...where, stock: 4 },
    ],
  });
});

test('pull reads films and services, with the free one, because it uses a film too', () => {
  assert.deepEqual(pull(fakeScript()).fanService, {
    films: { total: 25, wasted: 2 },
    services: [
      { code: 'ZF-01', name: 'PHOTO ONLY', price: 200, filmsEach: 1 },
      { code: 'ZF-02', name: 'FIVE PHOTOS', price: 900, filmsEach: 5 },
      { code: 'ZF-03', name: 'FREE PHOTO', price: 0, filmsEach: 1 },
    ],
  });
});

test('a booth without fan service or kuji', () => {
  const tabs = fakeBooth();
  tabs[SETUP][6][1] = '';
  tabs[SETUP][7][1] = '';
  tabs['FAKE STOCK'].splice(tabs['FAKE STOCK'].findIndex(cells => cells[0] === 'ZK'));
  const answer = pull(fakeScript({ tabs }));
  assert.equal(answer.done, true);
  assert.equal(answer.fanService, null);
  assert.equal(answer.kuji, null);
});

// [sale ID, code, qty, type, status]
const salesRow = ([id, code, qty, type, status = '']) => [id, 46037, 0.5, code, 'NAME', qty, type, 50, 50, 'CASH', '', status];

test('pull counts what is used by code and type, leaving out UNDONE', () => {
  const sales = [
    ['1', 'Z1-P1-01', 2, 'SALE'], ['1', 'Z1-P1-01 ', 1, 'FREE'], ['2', 'Z1-P1-01', 3, 'SALE'],
    ['3', 'Z1-P1-01', 9, 'SALE', 'UNDONE'], ['4', 'Z1-P1', 1, 'SET'], ['5', '', 1, 'OTHER'],
  ].map(salesRow);
  assert.deepEqual(pull(fakeScript({ sales })).used, { 'Z1-P1-01': { SALE: 5, FREE: 1 }, 'Z1-P1': { SET: 1 } });
  assert.deepEqual(pull(fakeScript()).used, {});
});

test('a sales row it cannot read: names the row', () => {
  const mistakes = [
    [['1', 'Z1-P1-01', 'two', 'SALE'], /TEST SALES row 4: QTY/],
    [['1', 'Z1-P1-01', 1, 'SOLD'], /TEST SALES row 4: TYPE/],
    [['1', 'Z1-P1-01', 1, 'SALE', 'undone'], /TEST SALES row 4: STATUS/],
  ];
  for (const [row, expected] of mistakes) {
    const answer = pull(fakeScript({ sales: [salesRow(row)] }));
    assert.deepEqual(Object.keys(answer), ['done', 'error']);
    assert.match(answer.error, expected);
  }
});

test('a stock or fan service cell it cannot read: names the tab and row, and returns nothing else', () => {
  const [STOCK, FAN] = ['FAKE STOCK', 'FAKE FAN SERVICE'];
  // [tab, text that finds the row, column, what is typed there, what the error must say after the row]
  const mistakes = [
    [STOCK, 'Z1-P1-02', 6, '', 'PRICES is not a number.'],
    [STOCK, 'Z1-P1-02', 8, '', 'STOCK is not a number.'],
    [STOCK, 'Z1-P1-02', 5, '', 'ITEMS is empty.'],
    [STOCK, 'ZK-B1', 8, '', 'STOCK is not a number.'],
    [STOCK, 'ZK-PULL', 6, '', 'PRICES is not a number.'],
    [FAN, 'ZF-02', 3, '', 'PRICE is not a number.'],
    [FAN, 'ZF-02', 5, '', 'FILMS EACH is not a number.'],
    [FAN, 'FIRST ORDER', 6, '', 'WASTED is not a number.'],
  ];
  for (const [tab, find, col, typed, problem] of mistakes) {
    const tabs = fakeBooth();
    const row = tabs[tab].findIndex(cells => cells.includes(find));
    tabs[tab][row][col - 1] = typed;
    assert.deepEqual(pull(fakeScript({ tabs })), { done: false, error: `${tab} row ${row + 1}: ${problem}` });
  }
});

test('a code used twice: names both rows, across tabs too', () => {
  const [STOCK, FAN] = ['FAKE STOCK', 'FAKE FAN SERVICE'];
  const rowOf = (tab, code) => fakeBooth()[tab].findIndex(cells => cells.includes(code));
  const cases = [
    [STOCK, rowOf(STOCK, 'Z2-M1-01'), 3, 'CODE', 'Z1-P1-01', `${STOCK} row ${rowOf(STOCK, 'Z1-P1-01') + 1}`],
    [STOCK, rowOf(STOCK, 'Z2-M1-01'), 3, 'CODE', 'Z1-P1', `${SETUP} row 4`],
    [FAN, rowOf(FAN, 'ZF-02'), 0, 'CODE', 'Z1-P1-01', `${STOCK} row ${rowOf(STOCK, 'Z1-P1-01') + 1}`],
    [SETUP, 4, 3, 'BLOCK', 'Z1-P1', `${SETUP} row 4`],
    [SETUP, 4, 13, 'CODE', 'ZC-PROMO', `${SETUP} row 4`],
  ];
  for (const [tab, row, col, header, code, first] of cases) {
    const tabs = fakeBooth();
    tabs[tab][row][col] = code;
    assert.deepEqual(pull(fakeScript({ tabs })),
      { done: false, error: `${tab} row ${row + 1}: ${header} ${code} is already used in ${first}.` });
  }
});

test('names a missing tab, a missing header and a missing pull row', () => {
  const broken = change => {
    const tabs = fakeBooth();
    change(tabs);
    return pull(fakeScript({ tabs })).error;
  };
  assert.match(broken(tabs => { tabs[SETUP][4][1] = 'GONE'; }), /FAKE CON SETUP names a tab called "GONE"/);
  assert.match(broken(tabs => { tabs[SETUP][5][1] = ''; }), /FAKE CON SETUP names a tab called ""/);
  const header = fakeBooth()['FAKE STOCK'].findLastIndex(cells => cells.includes('ITEMS'));
  assert.match(broken(tabs => { tabs['FAKE STOCK'][header][3] = ''; }), new RegExp(`Column CODE is missing from FAKE STOCK row ${header + 1}`));
  assert.match(broken(tabs => { tabs['FAKE STOCK'][header][4] = 'ITEM'; }), new RegExp(`Column ITEMS is missing from FAKE STOCK row ${header + 1}`));
  assert.match(broken(tabs => { tabs['FAKE FAN SERVICE'][5][1] = ''; }), /Column SERVICE is missing from FAKE FAN SERVICE/);
  assert.match(broken(tabs => { tabs['FAKE STOCK'].splice(tabs['FAKE STOCK'].findIndex(cells => cells[3] === 'ZK-PULL'), 1); }), /FAKE STOCK has no ZK-PULL row/);
});

const undo = (id = sale.id) => ({ kind: 'undo', sale: { ...sale, id, prizes: [] } });

test('undo marks every row of that sale UNDONE, deletes none, and leaves other sales alone', () => {
  const script = fakeScript();
  send(script, [sold({ id: 'a' }), sold({ id: 'b' })]);
  assert.deepEqual(send(script, [undo('a')]), { done: true, results: [DONE], used: { 'X-1': { SALE: 2 } } });
  const undone = row => [...row.slice(0, 11), 'UNDONE'];
  assert.deepEqual(script.sales(), [...saleRows(4, 'a').map(undone), ...saleRows(6, 'b')]);
});

test('undo twice changes nothing the second time, and an undone sale is not added again', () => {
  const script = fakeScript();
  send(script, [sold(), undo()]);
  const after = script.sales();
  script.failWrite('TEST SALES'); // so any write at all would fail the change
  assert.deepEqual(send(script, [undo(), sold()]).results, [DONE, DONE]);
  assert.deepEqual(script.sales(), after);
});

test('undo of a sale that never arrived is done, and writes nothing', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [undo('never')]).results, [DONE]);
  assert.equal(script.sales().length, 0);
});

test('an undo that fails is not remembered as done, and a retry marks it', () => {
  const script = fakeScript();
  send(script, [sold()]);
  script.failWrite('TEST SALES', { late: true });
  assert.equal(send(script, [undo()]).results[0].done, false);
  assert.deepEqual(send(script, [undo()]).results, [DONE]);
  assert.deepEqual(script.sales().map(row => row[11]), ['UNDONE', 'UNDONE']);
});

const prize = (code, qty = 1) => ({ code, item: 'A PRIZE', qty, type: 'PRIZE', price: 0 });
const prizes = (list, id = sale.id) => ({ kind: 'prizes', sale: { ...sale, id, prizes: list } });
const states = script => script.sales().map(row => `${row[3]} ${row[5]} ${row[6]} ${row[11]}`.trim());

test('new prizes replace the old ones: old rows stay as UNDONE, the sale rows stay', () => {
  const script = fakeScript();
  send(script, [sold({ prizes: [prize('ZK-A1')] })]);
  const answer = send(script, [prizes([prize('ZK-B1', 2)])]);
  assert.deepEqual(answer.used, { 'X-1': { SALE: 2 }, 'ZK-B1': { PRIZE: 2 } });
  assert.deepEqual(states(script), ['X-1 2 SALE', '1 OTHER', 'ZK-A1 1 PRIZE UNDONE', 'ZK-B1 2 PRIZE']);
});

test('the same prizes again change nothing, whatever their order', () => {
  const script = fakeScript();
  send(script, [sold(), prizes([prize('ZK-A1'), prize('ZK-B1', 2)])]);
  const after = script.sales();
  script.failWrite('TEST SALES'); // so any write at all would fail the change
  const again = [prizes([prize('ZK-B1', 2), prize('ZK-A1')]), sold({ prizes: [prize('ZK-A1'), prize('ZK-B1', 2)] })];
  assert.deepEqual(send(script, again).results, [DONE, DONE]);
  assert.deepEqual(script.sales(), after);
});

test('a sale sent again with newer prizes gets them, without a second sale', () => {
  const script = fakeScript();
  send(script, [sold()]);
  assert.deepEqual(send(script, [sold({ prizes: [prize('ZK-A1')] })]).results, [DONE]);
  assert.deepEqual(states(script), ['X-1 2 SALE', '1 OTHER', 'ZK-A1 1 PRIZE']);
});

test('taking all prizes away marks them UNDONE', () => {
  const script = fakeScript();
  send(script, [sold({ prizes: [prize('ZK-A1')] }), prizes([])]);
  assert.deepEqual(states(script), ['X-1 2 SALE', '1 OTHER', 'ZK-A1 1 PRIZE UNDONE']);
});

test('prizes for a sale that is not there fail; for an undone sale they are done, and nothing is written', () => {
  const script = fakeScript();
  const missing = send(script, [prizes([prize('ZK-A1')], 'never'), sold()]);
  assert.deepEqual(missing.results, [{ done: false, error: 'This sale is not in the sheet.' }, DONE]);
  send(script, [undo()]);
  const after = script.sales();
  assert.deepEqual(send(script, [prizes([prize('ZK-A1')]), sold({ prizes: [prize('ZK-A1')] })]).results, [DONE, DONE]);
  assert.deepEqual(script.sales(), after);
});

test('a stop between marking the old prizes and adding the new ones heals on retry', () => {
  const script = fakeScript({ maxRows: 6 });
  send(script, [sold({ prizes: [prize('ZK-A1')] })]);
  const rows = script.sales();
  // The grid is full, so the add needs new rows: the write that fails is the one after the marking.
  script.failWrite('TEST SALES', { skip: 1 });
  assert.equal(send(script, [prizes([prize('ZK-B1')])]).results[0].done, false);
  assert.equal(script.sales().length, rows.length);
  assert.deepEqual(send(script, [prizes([prize('ZK-B1')])]).results, [DONE]);
  assert.deepEqual(states(script), ['X-1 2 SALE', '1 OTHER', 'ZK-A1 1 PRIZE UNDONE', 'ZK-B1 1 PRIZE']);
});

const STOCK = 'FAKE STOCK';
const change = (changed = {}) =>
  ({ kind: 'stock', id: 'e1', code: 'Z1-P1-01', item: 'BIG PRINT', old: 20, new: 25, date: '2026-01-15', time: '09:05', ...changed });
const LOG_ROW = [46037 + 545 / 1440, 'Z1-P1-01', 'BIG PRINT', 20, 25, 'e1'];
const LOG_HEADERS = ['TIME', 'CODE', 'ITEM', 'OLD', 'NEW', 'CHANGE ID'];
const stockRow = (tabs, code = 'Z1-P1-01') => tabs[STOCK].find(cells => cells[3] === code);
const stockIn = (script, code) => stockRow({ [STOCK]: script.tab(STOCK) }, code)[7];

// The promo row in the stock tab has no stock number, and must not get in the way.
test('a stock change writes the one cell and logs it, and makes the log tab', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [change()]), { done: true, results: [DONE], used: {} });
  const expected = fakeBooth();
  stockRow(expected)[7] = 25;
  assert.deepEqual(script.tab(STOCK), expected[STOCK]);
  assert.deepEqual(script.tab('STOCK LOG'), [LOG_HEADERS, LOG_ROW]);
  assert.equal(pull(script).items[0].stock, 25);
});

test('the same stock change twice does nothing the second time, even after the sheet moved on', () => {
  const script = fakeScript();
  send(script, [change()]);
  send(script, [change({ id: 'e2', old: 25, new: 30 })]);
  assert.deepEqual(send(script, [change()]).results, [DONE]);
  assert.equal(stockIn(script, 'Z1-P1-01'), 30);
  assert.equal(script.tab('STOCK LOG').length, 3);
});

test('a number changed in the sheet is refused with what the sheet has, and the rest goes on', () => {
  const tabs = fakeBooth();
  stockRow(tabs)[7] = 22;
  const script = fakeScript({ tabs });
  const { results } = send(script, [change(), sold(), change({ id: 'e2', code: 'ZK-A1', old: 1, new: 2 })]);
  assert.deepEqual(results, [{ done: false, error: 'The sheet says 22, not 20.', sheetHas: 22 }, DONE, DONE]);
  assert.equal(stockIn(script, 'Z1-P1-01'), 22);
  assert.equal(stockIn(script, 'ZK-A1'), 2);
  assert.deepEqual(script.tab('STOCK LOG').map(row => row[5]), ['CHANGE ID', 'e2']);
});

test('a cell that is a formula or not a number is refused, and nothing is written', () => {
  for (const typed of [{ formula: '=10+10', value: 20 }, '', 'twenty']) {
    const tabs = fakeBooth();
    stockRow(tabs)[7] = typed;
    const script = fakeScript({ tabs });
    const [result] = send(script, [change()]).results;
    assert.equal(result.done, false);
    assert.match(result.error, /STOCK is not/);
    assert.deepEqual(stockIn(script, 'Z1-P1-01'), typed);
    assert.equal(script.tab('STOCK LOG'), null);
  }
});

test('an unknown code, or a code typed twice, is refused', () => {
  const tabs = fakeBooth();
  stockRow(tabs, 'Z1-P1-02')[3] = 'Z1-P1-01';
  assert.match(send(fakeScript({ tabs }), [change()]).results[0].error, /already used/);
  assert.match(send(fakeScript(), [change({ code: 'GONE' })]).results[0].error, /GONE is not in FAKE STOCK/);
});

test('a cell that is already the new number still gets its log row', () => {
  const tabs = fakeBooth();
  stockRow(tabs)[7] = 25;
  const script = fakeScript({ tabs });
  assert.deepEqual(send(script, [change()]).results, [DONE]);
  assert.deepEqual(script.tab('STOCK LOG'), [LOG_HEADERS, LOG_ROW]);
});

test('a stop between the cell and the log heals on retry', () => {
  for (const late of [false, true]) {
    const script = fakeScript();
    send(script, [change({ id: 'e0', code: 'ZK-A1', old: 1, new: 2 })]); // so the log tab exists
    script.failWrite('STOCK LOG', { late });
    assert.equal(send(script, [change()]).results[0].done, false);
    assert.equal(stockIn(script, 'Z1-P1-01'), 25);
    assert.deepEqual(send(script, [change()]).results, [DONE]);
    assert.deepEqual(script.tab('STOCK LOG').map(row => row[5]), ['CHANGE ID', 'e0', 'e1']);
  }
});

test('a cell write that fails late is not logged as done', () => {
  const script = fakeScript();
  script.failWrite(STOCK, { late: true });
  assert.equal(send(script, [change()]).results[0].done, false);
  assert.equal(stockIn(script, 'Z1-P1-01'), 20);
  assert.deepEqual(send(script, [change()]).results, [DONE]);
  assert.equal(stockIn(script, 'Z1-P1-01'), 25);
});

test('a log tab left empty by a stop gets its headers, and rows are added past its grid', () => {
  const script = fakeScript({ tabs: { ...fakeBooth(), 'STOCK LOG': [] } });
  assert.deepEqual(send(script, [change()]).results, [DONE]);
  assert.deepEqual(script.tab('STOCK LOG'), [LOG_HEADERS, LOG_ROW]);

  const full = [LOG_HEADERS, ...Array.from({ length: 99 }, (_, i) => [1, 'X', 'X', 0, 1, `old${i}`])];
  const other = fakeScript({ tabs: { ...fakeBooth(), 'STOCK LOG': full }, maxRows: 100 });
  assert.deepEqual(send(other, [change()]).results, [DONE]);
  assert.deepEqual(other.tab('STOCK LOG')[100], LOG_ROW);
});

test('the log columns are found by header, and a missing one stops before the cell is changed', () => {
  const moved = fakeScript({ tabs: { ...fakeBooth(), 'STOCK LOG': [[...LOG_HEADERS].reverse()] } });
  send(moved, [change()]);
  assert.deepEqual(send(moved, [change()]).results, [DONE]);
  assert.deepEqual(moved.tab('STOCK LOG').slice(1), [[...LOG_ROW].reverse()]);

  const broken = fakeScript({ tabs: { ...fakeBooth(), 'STOCK LOG': [LOG_HEADERS.slice(0, 5)] } });
  assert.match(send(broken, [change()]).results[0].error, /Column CHANGE ID is missing from STOCK LOG/);
  assert.equal(stockIn(broken, 'Z1-P1-01'), 20);
});

test('names and notes that start with = stay text', () => {
  const script = fakeScript();
  send(script, [change({ item: '=1+1' }), sold({ rows: [{ code: '=A', item: '=B', qty: 1, type: 'SALE', price: 1 }] })]);
  assert.equal(script.tab('STOCK LOG')[1][2], '=1+1');
  assert.deepEqual(script.sales()[0].slice(3, 5), ['=A', '=B']);
  assert.equal(script.sales()[0][10], '=1+1');
});

test('an unreadable sales row stops a stock change too', () => {
  const script = fakeScript({ sales: [salesRow(['1', 'Z1-P1-01', 'two', 'SALE'])] });
  assert.equal(send(script, [change()]).done, false);
  assert.equal(stockIn(script, 'Z1-P1-01'), 20);
});


test('a send that arrives after a newer one does nothing, so an undone sale stays undone', () => {
  const script = fakeScript();
  assert.deepEqual(send(script, [{ ...sold(), kind: 'undo' }], { number: 1002 }).results, [DONE]);
  const late = send(script, [sold()], { number: 1001 });
  assert.equal(late.done, false);
  assert.match(late.error, /newer request/);
  assert.deepEqual(script.sales(), []);
  assert.equal(send(script, [sold()], { number: 1002 }).done, false); // the same one twice
  assert.equal(send(script, [sold()], { number: undefined }).done, false);
  assert.equal(send(script, [sold()], { phone: 'new phone', number: 1 }).done, true);
});

test('a stock change that failed says if the cell may have the new number', () => {
  const script = fakeScript();
  script.failWrite('STOCK LOG');
  assert.equal(send(script, [change()]).results[0].written, true);
  assert.equal('written' in send(script, [change({ id: 'other', old: 77, new: 78 })]).results[0], false);
});
