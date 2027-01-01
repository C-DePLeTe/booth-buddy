import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeScript } from './fake-script.js';
import {
  makeCatalog, checkBooth, countLeft, cartRows, rowsTotal, dayTotals, changesToSend, dueText,
} from '../js/rules.js';

function pulled(options) {
  const script = fakeScript(options);
  return JSON.parse(script.post(JSON.stringify({ key: 'right-key', action: 'pull', booth: 'FAKE CON SETUP' })));
}

const item = (code, name, price, group, stock = 10) =>
  ({ code, name, price, group, block: 'EXTRA', set: 'EXTRA', stock });

/** The made-up booth, plus the cards and books its promos ask for. */
function booth(options) {
  const data = pulled(options);
  data.items.push(
    item('ZX-C1', 'CARD A1', 40, 'CARDS'), item('ZX-C2', 'CARD A2', 40, 'CARDS'),
    item('ZX-C3', 'CARD C1', 50, 'CARDS'), item('ZX-B1', 'BOOK RED', 250, 'LIBRARY'),
    item('ZX-B2', 'BOOK BLUE', 250, 'LIBRARY'),
  );
  return data;
}

const row = (code, qty, type = 'SALE', price = 1) => ({ code, item: code, qty, type, price });
const prize = (code, qty = 1) => row(code, qty, 'PRIZE', 0);
// A sale as the phone keeps it.
const saved = (rows, extra) => ({
  id: 'id', date: '2026-01-15', time: '09:05', payment: 'CASH', note: '', rows, prizes: [],
  promos: [], tried: false, sent: false, sentPrizes: [], undone: false, undoSent: false, ...extra,
});

// ---- catalogue

test('groups in sheet order, bundles on top of theirs, then kuji and fan service', () => {
  const { groups, byCode } = makeCatalog(booth());
  assert.deepEqual(groups.map(group => [group.name, group.things.map(thing => thing.code)]), [
    ['RED', ['Z1-P1', 'Z1-P1-01', 'Z1-P1-02', 'Z1-M1-01', 'Z1-M1-02']],
    ['BLUE', ['Z2-P1', 'Z2-P1-01', 'Z2-M1-01']],
    ['CARDS', ['ZX-C1', 'ZX-C2', 'ZX-C3']],
    ['LIBRARY', ['ZX-B1', 'ZX-B2']],
    ['RAFFLE', ['ZK-PULL']],
    ['FAN SERVICE', ['ZF-01', 'ZF-02']], // ZF-03 is the promo's free one
  ]);
  assert.equal(byCode['ZF-03'], undefined);
  assert.deepEqual(byCode['Z1-P1'], {
    kind: 'bundle', code: 'Z1-P1', name: 'RED PRINT BUNDLE', full: 'RED PRINT BUNDLE', label: '', price: 300,
    group: 'RED', parts: ['Z1-P1-01', 'Z1-P1-02'],
  });
  assert.equal(byCode['ZK-PULL'].kind, 'pull');
  assert.equal(byCode['ZK-PULL'].full, 'RAFFLE PULL');
  assert.deepEqual([byCode['ZF-02'].kind, byCode['ZF-02'].full, byCode['ZF-02'].filmsEach], ['service', 'FIVE PHOTOS', 5]);
});

test('a label only where a name is there twice, and the group only where the name lacks it', () => {
  const { byCode } = makeCatalog(booth());
  assert.equal(byCode['Z1-P1-01'].label, 'PRINTS · FIRST SET');
  assert.equal(byCode['Z1-M1-01'].label, 'GOODS · SECOND SET');
  assert.equal(byCode['Z1-P1-02'].label, '');
  assert.equal(byCode['Z2-P1-01'].label, ''); // BIG PRINT again, but in another group
  assert.equal(byCode['Z1-P1-01'].full, 'RED BIG PRINT');
  assert.equal(byCode['ZX-C1'].full, 'CARD A1'); // group CARDS
  assert.equal(byCode['ZX-B1'].full, 'LIBRARY BOOK RED');
});

test('a booth without kuji or fan service', () => {
  const data = booth();
  data.kuji = null;
  data.fanService = null;
  data.promos = data.promos.filter(promo => promo.writtenAs === 'SET');
  assert.deepEqual(makeCatalog(data).groups.map(group => group.name), ['RED', 'BLUE', 'CARDS', 'LIBRARY']);
  assert.equal(countLeft(data).films, null);
  assert.deepEqual(checkBooth(data), []);
});

// ---- setup problems

test('no problems with a booth that is right', () => {
  assert.deepEqual(checkBooth(booth()), []);
});

test('names what is wrong with a bundle or a promo', () => {
  const promo = (data, code) => data.promos.find(promo => promo.code === code);
  const one = (change, expected) => {
    const data = booth();
    change(data);
    const problems = checkBooth(data);
    assert.equal(problems.length, 1, problems.join(' '));
    assert.match(problems[0], expected);
  };
  one(data => { data.bundles[0].code = 'Z9-P1'; }, /RED PRINT BUNDLE.*Z9-P1-/);
  one(data => { promo(data, 'ZC-PROMO').startsWith = ['KARD']; }, /3 CARDS FOR 100.*KARD/);
  one(data => { promo(data, 'ZB-A1').count = 3; }, /BOTH BOOKS: HOW MANY is 3, but 2/);
  one(data => { data.fanService.services.pop(); }, /ZF-03 is not on the fan service tab/);
  one(data => { promo(data, 'ZF-03').price = 450; }, /PRICE FOR ALL is not the price of 2/);
});

// ---- what is left

test('starts from the stock, and a bundle has as much as its scarcest part', () => {
  const { left, start, films } = countLeft(booth());
  assert.equal(left['Z1-P1-01'], 20);
  assert.equal(start['Z1-P1-01'], 20);
  assert.equal(left['Z1-P1'], 10);
  assert.equal(left['Z2-P1'], 0);
  assert.equal(left['ZK-PULL'], 5); // 1 + 4 prizes
  assert.equal(start['ZK-PULL'], 5);
  assert.equal(left['ZK-A1'], 1);
  assert.equal(films, 23); // 25, 2 wasted
  assert.equal(left['ZF-01'], 23);
  assert.equal(left['ZF-02'], 4);
});

test('takes off what the sheet has used, by type', () => {
  const data = booth();
  data.used = {
    'Z1-P1-01': { SALE: 3, FREE: 1, PRIZE: 1, OTHER: 7 },
    'Z1-P1': { SET: 2 },
    'ZB-A1': { SET: 1 }, // a SET promo takes one of each of its items
    'ZK-PULL': { SALE: 2, FREE: 1 },
    'ZK-B1': { PRIZE: 2, SALE: 1 },
    'ZK-FREE': { PROMO: 1 },
    'ZF-01': { SALE: 2 },
    'ZF-02': { SALE: 1 },
    'ZF-03': { FREE: 1 },
  };
  const { left, used, films } = countLeft(data);
  assert.equal(left['Z1-P1-01'], 20 - 5 - 2);
  assert.equal(used['Z1-P1-01'], 7);
  assert.equal(left['Z1-P1-02'], 10 - 2);
  assert.equal(left['Z1-P1'], 8);
  assert.equal(used['Z1-P1'], 2);
  assert.equal(left['ZX-B1'], 9);
  assert.equal(left['ZX-B2'], 9);
  assert.equal(left['ZK-PULL'], 2);
  assert.equal(left['ZK-B1'], 1);
  assert.equal(films, 23 - 2 - 5 - 1);
  assert.equal(left['ZF-01'], 15);
  assert.equal(left['ZF-02'], 3);
});

test('takes off unsent sales with their prizes, and the cart, but not sent or undone ones', () => {
  const sales = [
    saved([row('ZK-PULL', 1)], { prizes: [prize('ZK-B1')] }),
    saved([row('Z1-P1-01', 5)], { sent: true }), // already in data.used
    saved([row('Z1-P1-01', 7)], { undone: true }),
  ];
  const { left } = countLeft(booth(), { sales, cartRows: [row('Z1-P1', 1, 'SET'), row('Z1-P1-01', 2)] });
  assert.equal(left['ZK-PULL'], 4);
  assert.equal(left['ZK-B1'], 3);
  assert.equal(left['Z1-P1-01'], 20 - 2 - 1);
  assert.equal(left['Z1-P1-02'], 9);
});

test('a stock edit replaces the sheet number, the last one counting', () => {
  const data = booth();
  data.used = { 'Z2-P1-01': { SALE: 1 } };
  const edits = [
    { code: 'Z2-P1-01', old: 0, new: 3 }, { code: 'Z2-P1-01', old: 3, new: 6 }, { code: 'ZK-A1', old: 1, new: 3 },
  ];
  const { left, start } = countLeft(data, { edits });
  assert.equal(start['Z2-P1-01'], 6);
  assert.equal(left['Z2-P1-01'], 5);
  assert.equal(left['Z2-P1'], 5);
  assert.equal(left['ZK-PULL'], 7);
});

// ---- selling

const line = (code, qty = 1, price = null, name = '') => ({ code, name, qty, price });
const cart = (...lines) => ({ lines, off: {}, prizes: [], note: '', payment: 'CASH' });

test('cart rows: the type follows the price, a bundle is always SET, no code is OTHER', () => {
  const rows = cartRows(booth(), cart(
    line('Z1-P1-01', 2), line('Z1-P1-02', 1, 100), line('Z1-P1-02', 1, 0), line('Z1-M1-02'),
    line('Z1-P1'), line('Z2-P1', 1, 0), line('', 1, 50, 'Tip'), line('', 1, 0, 'Old print'),
  ));
  assert.deepEqual(rows, [
    { code: 'Z1-P1-01', item: 'RED BIG PRINT', qty: 2, type: 'SALE', price: 250 },
    { code: 'Z1-P1-02', item: 'RED SMALL PRINT', qty: 1, type: 'SALE', price: 100 },
    { code: 'Z1-P1-02', item: 'RED SMALL PRINT', qty: 1, type: 'FREE', price: 0 },
    { code: 'Z1-M1-02', item: 'RED STICKER', qty: 1, type: 'FREE', price: 0 }, // its normal price is 0
    { code: 'Z1-P1', item: 'RED PRINT BUNDLE', qty: 1, type: 'SET', price: 300 },
    { code: 'Z2-P1', item: 'BLUE PRINT BUNDLE', qty: 1, type: 'SET', price: 0 },
    { code: '', item: 'Tip', qty: 1, type: 'OTHER', price: 50 },
    { code: '', item: 'Old print', qty: 1, type: 'OTHER', price: 0 },
  ]);
  assert.equal(rowsTotal(rows), 500 + 100 + 300 + 50);
});

test('day totals: by payment, one date, without undone sales', () => {
  const sales = [
    saved([row('A', 2, 'SALE', 100)]),
    saved([row('A', 1, 'SALE', 70)], { payment: 'GCASH', sent: true }),
    saved([row('A', 1, 'SALE', 1000)], { undone: true }),
    saved([row('A', 1, 'SALE', 5000)], { date: '2026-01-16' }),
  ];
  assert.deepEqual(dayTotals(sales, '2026-01-15'), { cash: 200, gcash: 70, all: 270 });
});

test('new sales wait to be sent, oldest first', () => {
  const first = saved([], { id: 'first', tried: true });
  const second = saved([], { id: 'second' });
  const sales = [first, saved([], { sent: true }), second, saved([], { undone: true })];
  assert.deepEqual(changesToSend(sales, []), [{ kind: 'sale', sale: first }, { kind: 'sale', sale: second }]);
  assert.equal(dueText(sales, []), '2 sales');
  assert.equal(dueText([first], []), '1 sale');
  assert.equal(dueText([saved([], { sent: true })], []), '');
});

// ---- undo

test('undoing a sale the sheet already has gives its stock and prizes back', () => {
  const data = booth();
  data.used = { 'ZK-PULL': { SALE: 2 }, 'ZK-B1': { PRIZE: 2 } };
  const sale = extra => saved([row('ZK-PULL', 2)],
    { prizes: [prize('ZK-B1', 2)], sent: true, sentPrizes: [prize('ZK-B1', 2)], undone: true, ...extra });
  const left = extra => countLeft(data, { sales: [sale(extra)] }).left;
  assert.equal(left()['ZK-PULL'], 5);
  assert.equal(left()['ZK-B1'], 4);
  assert.equal(left({ undoSent: true })['ZK-PULL'], 3); // the sheet's numbers are up to date again
  // Never sent, so there is nothing to give back.
  assert.equal(left({ sent: false, sentPrizes: [], tried: true })['ZK-PULL'], 3);
  // Gives back what the sheet holds, not a later pick.
  assert.equal(left({ prizes: [prize('ZK-A1', 2)] })['ZK-A1'], 1);
});

test('an undo is sent if the sale is, or may be, in the sheet', () => {
  const sent = saved([], { id: 'sent', sent: true, undone: true });
  const tried = saved([], { id: 'tried', tried: true, undone: true });
  const never = saved([], { id: 'never', undone: true });
  const done = saved([], { id: 'done', sent: true, undone: true, undoSent: true });
  const fresh = saved([], { id: 'new' });
  assert.deepEqual(changesToSend([sent, never, fresh, tried, done], []), [
    { kind: 'undo', sale: sent }, { kind: 'sale', sale: fresh }, { kind: 'undo', sale: tried },
  ]);
  assert.equal(dueText([sent, fresh, tried], []), '+1, −2 sales');
  assert.equal(dueText([sent], []), '−1 sale');
  assert.equal(dueText([sent, tried], []), '−2 sales');
  assert.equal(dueText([never, done], []), '');
});
