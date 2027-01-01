// The screen: draws it, and reacts to taps. The math is in rules.js.
import { cartRows, changesToSend, checkBooth, countLeft, dayTotals, dueText, editStock, findPromos, makeCatalog, rowsTotal } from './rules.js';
import { load, loadLink, nextSend, save, saveLink } from './store.js';
import { ask } from './sync.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};
const button = (text, onclick, className = '') => el('button', { textContent: text, onclick, className });
const peso = amount => `${amount < 0 ? '−' : ''}₱${Math.abs(amount).toLocaleString('en')}`;
const say = text => { $('msg').textContent = text; };

const emptyCart = () => ({ lines: [], off: {}, prizes: [], note: '', payment: 'CASH' });

// What this phone knows: { tab, pulledAt, data, mode, group, cart, sales, edits }, or null before the first pull.
// sales holds every booth's sales, each with the tab it belongs to. edits are changes to the starting stock that
// aren't sent yet, so always of the current booth.
let state;
let catalog;
let sending = false;

function open(show = draw) {
  state = load();
  catalog = state && makeCatalog(state.data);
  show();
}

/** Saves and draws. Returns false if the phone couldn't save. */
function keep(show = draw) {
  let saved = true;
  try {
    save(state);
  } catch {
    saved = false;
    say('This phone could not save that. Free up some space, and write sales down until this message is gone.');
  }
  show();
  return saved;
}

const boothSales = () => state.sales.filter(sale => sale.tab === state.tab);
const left = () => countLeft(state.data, { sales: boothSales(), edits: state.edits, cartRows: [...cartRows(state.data, state.cart), ...state.cart.prizes] });

/** Date and time in Manila, such as 2026-01-15 and 09:05. */
function now() {
  const [date, time] = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).split(' '); // sv-SE writes 2026-01-15 09:05:00
  return { date, time: time.slice(0, 5) };
}

/** Unique, and readable in the sheet, such as 20260115-0905-a7f3. */
function newId({ date, time }) {
  const random = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  const id = `${date.replaceAll('-', '')}-${time.replace(':', '')}-${random}`;
  const taken = [...state.sales, ...state.edits].some(other => other.id === id);
  return taken ? newId({ date, time }) : id;
}

// ---- dialogs

function openDialog(title, ...children) {
  $('dialog').replaceChildren(el('h2', { id: 'dialog-title', textContent: title }), ...children);
  if (!$('dialog').open) $('dialog').showModal();
}
const closeDialog = () => $('dialog').close();
const field = (id, label, value) => [
  el('label', { htmlFor: id, textContent: label }),
  el('input', { id, value, autocomplete: 'off', autocapitalize: 'off', spellcheck: false }),
];
const errorLine = (text = '') => el('p', { className: 'err', role: 'alert', textContent: text });

// ---- pull from the sheet

/** Why a pull would lose something, or '' if it wouldn't. */
function pullBlocked() {
  if (!state) return '';
  const due = dueText(boothSales(), state.edits);
  if (due) return `Press UPDATE SHEET first. Still waiting to be sent: ${due}.`;
  return state.cart.lines.length ? 'Save or clear the current sale first.' : '';
}

function startPull() {
  const link = loadLink();
  const blocked = pullBlocked();
  // The URL or key can still be changed: without the right ones, what is waiting could never be sent.
  if (blocked) openDialog('Pull from sheet', el('p', { textContent: blocked }),
    el('div', { className: 'row' }, button('Change URL or key', () => askLink(link)), button('Close', closeDialog, 'main grow')));
  else if (link.url && link.key) pickBooth(link);
  else askLink(link);
}

function askLink(link) {
  const error = errorLine();
  openDialog('Connect to your sheet',
    ...field('url', 'Script URL', link.url), ...field('key', 'Key', link.key), error,
    el('div', { className: 'row' }, button('Cancel', closeDialog), button('Show booths', () => {
      const typed = { url: $('url').value.trim(), key: $('key').value.trim() };
      if (!typed.url || !typed.key) error.textContent = 'Paste the script URL and the key first.';
      else if (typed.url !== loadLink().url && state && dueText(boothSales(), state.edits)) warnNewUrl(typed);
      else pickBooth(typed);
    }, 'main grow')));
}

/** What is waiting goes to whichever sheet the URL belongs to. Can't be refused: a new deployment of the same sheet has a new URL too. */
function warnNewUrl(link) {
  openDialog('Is this the same sheet?',
    el('p', { textContent: `Still waiting to be sent: ${dueText(boothSales(), state.edits)}. With the new URL, this goes into the sheet of that URL. If that is another sheet, go back, cancel, and press UPDATE SHEET first.` }),
    el('div', { className: 'row' }, button('Use the new URL', () => pickBooth(link)), button('Back', () => askLink(link), 'main grow')));
}

async function pickBooth(link) {
  const title = 'Pull from sheet';
  const change = button('Change URL or key', () => askLink(link));
  const cancel = button('Cancel', closeDialog);
  const wait = text => openDialog(title, el('p', { textContent: text }), el('div', { className: 'row' }, cancel));
  const thisDialog = () => $('dialog').open && cancel.isConnected; // false once it is closed or shows something else

  wait('Reading the list of booths…');
  let booths;
  try {
    ({ booths } = await ask(link, { action: 'booths' }));
  } catch (err) {
    if (thisDialog()) openDialog(title, errorLine(err.message), el('div', { className: 'row' }, cancel, change, button('Try again', () => pickBooth(link), 'main grow')));
    return;
  }
  saveLink(link); // it works, so remember it
  if (!thisDialog()) return;

  const choose = (problem = '') => {
    const select = el('select', { id: 'tab' }, ...booths.map(tab => el('option', { textContent: tab, value: tab })));
    if (booths.includes(state?.tab)) select.value = state.tab;
    openDialog(title, el('label', { htmlFor: 'tab', textContent: 'Booth' }), select,
      errorLine(booths.length ? problem : 'No tab in the sheet ends in " SETUP".'),
      el('div', { className: 'row' }, cancel, change, button('Pull', () => pullBooth(select.value), 'main grow')));
  };
  const pullBooth = async tab => {
    wait(`Reading ${tab}…`);
    try {
      const data = await ask(link, { action: 'pull', booth: tab });
      const problems = checkBooth(data);
      if (problems.length) throw new Error(problems.join('\n'));
      if (!thisDialog()) return;
      if (pullBlocked()) throw new Error(pullBlocked()); // a sale was added in another window meanwhile
      useBooth(tab, data);
      closeDialog();
    } catch (err) {
      if (thisDialog()) choose(`${err.message}\nNothing was changed on this phone.`);
    }
  };
  choose(pullBlocked());
}

function useBooth(tab, data) {
  const pulledAt = new Date().toLocaleString('en', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const next = makeCatalog(data);
  const group = next.groups.find(({ name }) => name === state?.group) ?? next.groups[0];
  const pulled = { tab, pulledAt, data, mode: 'sell', group: group?.name, cart: emptyCart(), sales: state?.sales ?? [], edits: [] };
  save(pulled);
  open();
  say(`Pulled ${data.booth.name}.${data.skipped.length ? ` Left out, because they have no code: ${data.skipped.join(', ')}.` : ''}`);
}

// ---- the current sale

function add(thing) {
  if (left().left[thing.code] < 1) return say(`No more ${thing.full} left.`);
  const line = state.cart.lines.find(line => line.code === thing.code && line.price === null);
  if (line) line.qty++;
  else state.cart.lines.push({ code: thing.code, name: thing.full, qty: 1, price: null });
  say('');
  keep();
}

/** How many kuji prizes go with these rows: one for every pull. */
const pullsIn = rows => rows.filter(row => row.code === state.data.kuji?.pull.code).reduce((total, row) => total + row.qty, 0);
const countOf = rows => rows.reduce((total, row) => total + row.qty, 0);

function remove(thing) {
  const lines = state.cart.lines.filter(line => line.code === thing.code);
  const line = lines.find(line => line.price === null) ?? lines[0];
  if (!line) return;
  line.qty--;
  state.cart.lines = state.cart.lines.filter(line => line.qty > 0);
  while (countOf(state.cart.prizes) > pullsIn(state.cart.lines)) changePrize(state.cart, state.cart.prizes.at(-1), -1);
  say('');
  keep();
}

/** NaN if it isn't a whole number, 0 or more. */
const wholeNumber = text => /^\d+$/.test(text.trim()) ? Number(text) : NaN;
const moneyField = (id, label, value) => {
  const [name, input] = field(id, label, value);
  input.inputMode = 'numeric';
  return [name, input];
};

function priceDialog(line) {
  const normal = catalog.byCode[line.code]?.price;
  const error = errorLine();
  // Lines of the same thing at the same price become one line.
  const done = () => {
    const merged = [];
    for (const one of state.cart.lines) {
      const same = one.code && merged.find(other => other.code === one.code && other.price === one.price);
      if (same) same.qty += one.qty;
      else merged.push(one);
    }
    state.cart.lines = merged;
    closeDialog();
    keep();
  };
  const set = price => {
    if (Number.isNaN(price)) { error.textContent = 'Type a whole number, or tap Free.'; return; }
    line.price = price === normal ? null : price;
    done();
  };
  const freeOne = () => {
    line.qty--;
    state.cart.lines.push({ ...line, qty: 1, price: 0 });
    done();
  };
  openDialog(line.name, ...moneyField('price', 'Price each, in pesos', line.price ?? normal), error,
    el('div', { className: 'row' }, button('Free', () => set(0)), button('Set price', () => set(wholeNumber($('price').value)), 'main grow')),
    ...(line.qty > 1 ? [
      el('p', { className: 'sub', textContent: `This changes all ${line.qty}. To change only one, use the button below.` }),
      button('Make 1 of them free', freeOne),
    ] : []),
    el('div', { className: 'row' }, button('Cancel', closeDialog)));
}

function otherDialog() {
  const error = errorLine();
  const addOther = name => {
    const price = wholeNumber($('other-price').value);
    if (!name) { error.textContent = 'Type what it is.'; return; }
    if (Number.isNaN(price)) { error.textContent = 'Type the price as a whole number.'; return; }
    state.cart.lines.push({ code: '', name, qty: 1, price });
    closeDialog();
    say('');
    keep();
  };
  openDialog('Something not on the list',
    el('p', { className: 'sub', textContent: "Old prints, carry-over items or a tip. Stock isn't changed." }),
    ...field('other-name', 'What is it?', ''), ...moneyField('other-price', 'Price, in pesos', ''), error,
    el('div', { className: 'row' }, button('Add as tip', () => addOther('TIP')), button('Add item', () => addOther($('other-name').value.trim()), 'main grow')),
    el('div', { className: 'row' }, button('Cancel', closeDialog)));
}

/** Changes the prizes of the open sale or of a saved one. */
function changePrize(sale, { code, name, item = name }, by) {
  const qty = (sale.prizes.find(row => row.code === code)?.qty ?? 0) + by;
  const others = sale.prizes.filter(row => row.code !== code);
  sale.prizes = qty > 0 ? [...others, { code, item, qty, type: 'PRIZE', price: 0 }] : others;
}

function prizeDialog(find) {
  const sale = find(); // looked up again each time, because another window may have changed it
  const need = pullsIn(sale.rows ?? sale.lines);
  const picked = countOf(sale.prizes);
  const leftOf = left().left;
  const change = (prize, by) => {
    changePrize(find(), prize, by);
    keep();
    prizeDialog(find);
  };
  openDialog(`Prizes: ${picked} of ${need} picked`, ...state.data.kuji.prizes.map(prize => {
    const qty = sale.prizes.find(row => row.code === prize.code)?.qty ?? 0;
    const minus = step('−', `Remove ${prize.name}`, () => change(prize, -1));
    const plus = step('+', `Add ${prize.name}`, () => change(prize, 1));
    minus.disabled = !qty;
    plus.disabled = picked >= need || leftOf[prize.code] < 1;
    return el('div', { className: 'row item' },
      el('div', { className: 'grow' }, prize.name, el('div', { className: 'sub', textContent: `${Math.max(0, leftOf[prize.code])} left` })),
      minus, el('span', { className: 'qty', textContent: qty }), plus);
  }), el('div', { className: 'row' }, button('Done', closeDialog, 'main grow')));
}

const promoText = ({ name, times }) => name + (times > 1 ? ` ×${times}` : '');

function saveSale() {
  const { cart } = state;
  if (!cart.lines.length) return say('Add an item first.');
  const when = now();
  const sale = {
    id: newId(when), tab: state.tab, ...when, payment: cart.payment, note: cart.note.trim(),
    rows: cartRows(state.data, cart), prizes: cart.prizes,
    promos: findPromos(state.data, cart).filter(promo => !promo.off).map(promoText),
    tried: false, sent: false, sentPrizes: [], undone: false, undoSent: false,
  };
  state.sales.push(sale);
  state.cart = emptyCart();
  if (keep()) return say(`Saved ${peso(rowsTotal(sale.rows))} ${PAYMENTS[sale.payment]}.`);
  state.sales.pop(); // not saved, so the sale stays open
  state.cart = cart;
  draw();
}

// ---- undo

let lastUndo = -Infinity;

function undo(sale) {
  if (performance.now() - lastUndo < 500) return; // a double tap must not undo a second sale. Not Date.now: a clock can be set back
  sale.undone = true;
  if (!keep()) {
    sale.undone = false; // not saved, so it still counts
    return draw();
  }
  lastUndo = performance.now();
  const mayBeInSheet = sale.sent || sale.tried;
  say(`Undid ${titleOf(sale)}, ${peso(rowsTotal(sale.rows))} ${PAYMENTS[sale.payment]}.${mayBeInSheet ? ' Press UPDATE SHEET to mark it undone there.' : ''}`);
}

function undoLast() {
  const last = boothSales().findLast(sale => !sale.undone);
  if (last) undo(last);
  else say('Nothing to undo.');
}

// ---- starting stock

const stockedThings = () => [...state.data.items, ...(state.data.kuji?.prizes ?? [])];

/** The lowest starting stock that still covers what is sold or won. */
function lowestStart(code) {
  const { start, used, left: leftOf } = left();
  const { kuji } = state.data;
  // Every pull that was sold needs a prize.
  return kuji?.prizes.some(prize => prize.code === code) ? Math.max(used[code], start[code] - leftOf[kuji.pull.code]) : used[code];
}

function changeStart(code, name, change, show) {
  const old = left().start[code];
  const value = change(old);
  const min = lowestStart(code);
  // Raising is always fine, even if it is still below what was sold.
  if (Number.isNaN(value)) say('Type a whole number.');
  else if (value < min && value < old) say(`${name} can't go below ${min}, because of what is already sold or won.`);
  else {
    const when = now();
    state.edits = editStock(state.edits, { id: newId(when), code, item: name, old, new: value, ...when, tried: false });
    say('');
  }
  keep(show);
}

// While a count is being typed the list must stay: replacing the box would take the half-typed number.
const typingCount = () => document.activeElement.matches('input.count');
const drawAround = () => (typingCount() ? drawHeader : draw)();

/** The sheet's number was changed by someone else. Asks which one is right, one item at a time. */
function askConflicts([conflict, ...others]) {
  if (!conflict) return;
  const { code, sheetHas } = conflict;
  const mine = state.edits.filter(edit => edit.code === code);
  const wanted = mine.at(-1).new;
  const choose = value => {
    state.edits = state.edits.filter(edit => edit.code !== code);
    setSheetStock(code, sheetHas);
    const when = now();
    state.edits = editStock(state.edits, { ...mine.at(-1), ...when, id: newId(when), old: sheetHas, new: value, tried: false });
    closeDialog();
    keep();
    askConflicts(others);
  };
  openDialog(mine[0].item,
    el('p', { textContent: `You changed the starting stock from ${mine[0].old} to ${wanted}, but meanwhile the sheet was changed to ${sheetHas}. Which one is right?` }),
    el('div', { className: 'row' }, button(`${sheetHas}, from the sheet`, () => choose(sheetHas), 'grow'), button(`${wanted}, from this phone`, () => choose(wanted), 'grow')));
}

const setSheetStock = (code, stock) => { stockedThings().find(thing => thing.code === code).stock = stock; };

// ---- send to the sheet

const PER_REQUEST = 10; // small enough for the sheet to answer in time

async function update() {
  if (!dueText(boothSales(), state.edits)) return say('Everything is already sent.');
  sending = true;
  say('Sending…');
  const failed = new Map(); // why, for each change that didn't go through
  const conflicts = [];
  const idOf = change => change.id ?? change.sale.id;
  // Looked up again each time, because sales are saved, undone and changed while waiting for an answer.
  const nextChanges = () => structuredClone(changesToSend(boothSales(), state.edits)
    .filter(change => !failed.has(idOf(change))).slice(0, PER_REQUEST));
  try {
    for (let some = nextChanges(); some.length; some = nextChanges()) {
      const triedBefore = some.map(change => saved(change).tried);
      // Remembered before sending: from here on the sheet may have it, answer or not.
      for (const change of some) saved(change).tried = true;
      if (!keep(drawAround)) return;
      const answer = await ask(loadLink(), { action: 'send', booth: state.tab, changes: some, ...nextSend() });
      answer.results.forEach((result, n) => {
        if (result.done) markDone(some[n]);
        else {
          failed.set(idOf(some[n]), result.error);
          // Not written now and never tried before, so it surely isn't in the sheet.
          if (some[n].kind === 'stock' && !result.written && !triedBefore[n]) saved(some[n]).tried = false;
          if (result.sheetHas !== undefined) conflicts.push({ code: some[n].code, sheetHas: result.sheetHas });
        }
      });
      state.data.used = answer.used;
      if (!keep(drawAround)) return;
    }
    say(failed.size ? `${failed.size} not sent, still saved on this phone: ${[...failed.values()].join(' ')}` : 'Done. Everything is in the sheet.');
    // Once for each item, and only if its change is still waiting: a later change of the same item may have gone through.
    // Not over an open dialog or a count being typed: the change keeps waiting, so the next UPDATE SHEET asks.
    if (!$('dialog').open && !typingCount()) askConflicts(conflicts.filter(({ code }, i) => state.edits.some(edit => edit.code === code) && conflicts.findIndex(other => other.code === code) === i));
  } catch (err) {
    say(err.message);
  } finally {
    sending = false;
    drawAround();
  }
}

const savedSale = ({ id }) => state.sales.find(sale => sale.id === id);
const saved = change => change.kind === 'stock' ? state.edits.find(edit => edit.id === change.id) : savedSale(change.sale);

/** The change is what was sent. The sale itself may have changed while waiting for the answer. */
function markDone(change) {
  if (change.kind === 'stock') {
    setSheetStock(change.code, change.new);
    // Earlier changes of the same item are overtaken by this one.
    const at = state.edits.findIndex(edit => edit.id === change.id);
    state.edits = state.edits.filter((edit, i) => edit.code !== change.code || i > at);
    return;
  }
  const sale = savedSale(change.sale);
  sale.tried = false; // the sheet confirmed what it has
  if (change.kind === 'undo') {
    sale.undoSent = true;
    return;
  }
  sale.sent = true;
  sale.sentPrizes = change.sale.prizes;
}

// ---- draw

const PAYMENTS = { CASH: 'Cash', GCASH: 'GCash' };
const MODES = ['sell', 'stock', 'history'];
const press = (button, pressed) => { button.ariaPressed = String(pressed); };

function drawHeader() {
  $('booth').textContent = state?.data.booth.name ?? 'BoothBuddy';
  $('pulled').textContent = state ? `Pulled ${state.pulledAt}` : 'Press PULL FROM SHEET to start.';
  for (const id of ['money', 'actions', 'warning', 'menu', 'chips', 'cart']) $(id).hidden = !state;
  $('pull').disabled = $('update').disabled = sending;
  if (!state) return;

  const today = dayTotals(boothSales(), now().date);
  $('money').textContent = `Today: ${peso(today.cash)} cash, ${peso(today.gcash)} GCash, ${peso(today.all)} in all`;
  const due = dueText(boothSales(), state.edits);
  $('update').textContent = `UPDATE SHEET (${due || '0 sales'})`;
  $('warning').style.visibility = due ? '' : 'hidden'; // keeps its space, or the list would move under a tap
}

function draw() {
  drawHeader();
  if (!state) return;
  for (const mode of MODES) press($(`mode-${mode}`), mode === state.mode);
  $('chips').hidden = state.mode === 'history';
  $('cart').hidden = state.mode !== 'sell';
  if (state.mode === 'history') return drawHistory();
  drawCart();

  $('chips').replaceChildren(...catalog.groups.map(({ name }) => {
    const chip = button(name, () => { state.group = name; keep(); });
    press(chip, name === state.group);
    return chip;
  }), ...(state.mode === 'sell' ? [button('Other…', otherDialog)] : []));

  const group = catalog.groups.find(({ name }) => name === state.group);
  if (state.mode === 'stock') return drawStock(group);
  const { left: leftOf, films } = left();
  const isFanService = group?.things.some(thing => thing.kind === 'service');
  $('list').replaceChildren(
    ...(isFanService ? [el('p', { className: 'sub', textContent: `${films} films left` })] : []),
    ...(group?.things ?? []).map(thing => drawThing(thing, leftOf[thing.code])));
}

const step = (text, label, onclick) => el('button', { className: 'step', textContent: text, ariaLabel: label, onclick });

function drawThing(thing, left) {
  const inCart = state.cart.lines.filter(line => line.code === thing.code).reduce((total, line) => total + line.qty, 0);
  const none = inCart ? 'none left after this' : 'sold out';
  return el('div', { className: 'row item' }, el('div', { className: 'grow' }, thing.name,
    ...(thing.label ? [el('div', { className: 'sub', textContent: thing.label })] : []),
    el('div', { className: left < 1 ? 'sub out' : 'sub', textContent: `${peso(thing.price)} · ${left < 1 ? none : `${left} left`}` })),
  step('−', `Remove one ${thing.full}`, () => remove(thing)),
  el('span', { className: 'qty', textContent: inCart }),
  step('+', `Add one ${thing.full}`, () => add(thing)));
}

function drawStock(group) {
  const { left: leftOf, films, start, used } = left();
  const { kuji, fanService } = state.data;
  const note = text => el('p', { className: 'sub', textContent: text });
  // Leaving a box is often the start of a tap on something else. Drawing right away would move or replace what is being
  // tapped, so that waits until the tap is over.
  const drawLater = () => setTimeout(drawAround, 300);
  const row = ({ code, name, label }, fullName, verb) => el('div', { className: 'row item' },
    el('div', { className: 'grow' }, name,
      ...(label ? [el('div', { className: 'sub', textContent: label })] : []),
      el('div', { className: 'sub', textContent: `${used[code]} ${verb} · ${Math.max(0, leftOf[code])} left` })),
    step('−', `One less ${fullName}`, () => changeStart(code, fullName, old => old - 1)),
    el('input', {
      className: 'count', inputMode: 'numeric', value: start[code], ariaLabel: `Starting stock of ${fullName}`,
      onfocus() { this.select(); },
      onkeydown(event) { if (event.key === 'Enter') this.blur(); },
      onchange() {
        changeStart(code, fullName, () => wholeNumber(this.value), () => {});
        this.value = left().start[code]; // the old number again, if the new one was refused
      },
      onblur: drawLater,
    }),
    step('+', `One more ${fullName}`, () => changeStart(code, fullName, old => old + 1)));

  const kind = group?.things[0].kind;
  if (kind === 'service') {
    const { total, wasted } = fanService.films;
    $('list').replaceChildren(note(`${total} films in all, ${wasted} wasted, ${films} left. Change these in the sheet.`));
  } else if (kind === 'pull') {
    const pulls = start[kuji.pull.code];
    $('list').replaceChildren(note(`${pulls} prizes in all, so ${pulls} pulls to sell.`),
      ...kuji.prizes.map(prize => row(prize, prize.name, 'won')));
  } else {
    $('list').replaceChildren(...(group?.things ?? []).filter(thing => thing.kind === 'item')
      .map(thing => row(thing, thing.full, 'sold')));
  }
}

/** What was sold, in words. */
const titleOf = sale => sale.rows.filter(row => row.type !== 'PROMO')
  .map(row => row.item + (row.qty > 1 ? ` ×${row.qty}` : '') + (row.type === 'FREE' ? ' (free)' : '')).join(', ');

function drawHistory() {
  const sales = boothSales().reverse(); // newest first
  const today = now().date;
  $('list').replaceChildren(...sales.map(sale => {
    const title = titleOf(sale);
    const status = sale.undone ? 'undone' : sale.sent ? 'on the sheet' : 'not sent yet';
    const when = new Date(`${sale.date}T${sale.time}`).toLocaleString('en', { hour: 'numeric', minute: '2-digit', ...(sale.date === today ? {} : { month: 'short', day: 'numeric' }) });
    const need = pullsIn(sale.rows);
    const won = sale.prizes.map(row => row.item + (row.qty > 1 ? ` ×${row.qty}` : '')).join(', ');
    const toPick = need - countOf(sale.prizes);
    const facts = [when, `${peso(rowsTotal(sale.rows))} ${PAYMENTS[sale.payment]}`, status].join(' · ');
    return el('div', { className: 'row item' }, el('div', { className: 'grow' },
      el('div', { className: sale.undone ? 'undone' : '', textContent: title }),
      el('div', { className: 'sub', textContent: facts }),
      ...(sale.promos.length ? [el('div', { className: 'sub', textContent: sale.promos.join(', ') })] : []),
      ...(need ? [el('div', { className: 'sub', textContent: [won && `Won: ${won}`, toPick && `${toPick} prize${toPick === 1 ? '' : 's'} to pick`].filter(Boolean).join(' · ') })] : []),
      ...(sale.note ? [el('div', { className: 'sub', textContent: `Note: ${sale.note}` })] : [])),
    ...(need && !sale.undone ? [Object.assign(button('Prizes', () => prizeDialog(() => savedSale(sale))), { ariaLabel: `Prizes of ${title}` })] : []),
    ...(sale.undone ? [] : [Object.assign(button('Undo', () => undo(sale)), { ariaLabel: `Undo ${title}` })]));
  }));
  if (!sales.length) $('list').replaceChildren(el('p', { className: 'sub', textContent: 'No sales yet.' }));
}

function drawCart() {
  const { cart } = state;
  const rows = cartRows(state.data, cart);
  const need = pullsIn(cart.lines);
  const promos = findPromos(state.data, cart);
  const removeOther = line => { cart.lines = cart.lines.filter(other => other !== line); keep(); };
  $('lines').replaceChildren(...cart.lines.map(line => {
    const { label, price } = catalog.byCode[line.code] ?? {}; // nothing for Other and tips
    const total = line.qty * (line.price ?? price);
    return el('div', { className: 'row line' },
      el('span', { className: 'grow' }, line.name + (line.qty > 1 ? ` ×${line.qty}` : ''),
        ...(label ? [el('span', { className: 'sub', textContent: ` ${label}` })] : [])),
      ...(line.code ? [] : [button('Remove', () => removeOther(line))]),
      Object.assign(button(total ? peso(total) : 'Free', () => priceDialog(line)), { ariaLabel: `Change the price of ${line.name}` }));
  }), ...promos.map(promo => el('div', { className: 'row line' },
    el('span', { className: promo.off ? 'grow undone' : 'grow', textContent: promoText(promo) }),
    el('span', { textContent: promo.off ? '' : peso(-promo.discount) }),
    Object.assign(button(promo.off ? 'Use' : 'Skip', () => { cart.off[promo.code] = !promo.off; keep(); }), { ariaLabel: `${promo.off ? 'Use' : 'Skip'} promo ${promo.name}` }))),
  ...(need ? [el('div', { className: 'row line' },
    el('span', { className: 'grow', textContent: `Prizes: ${countOf(cart.prizes)} of ${need} picked` }),
    button('Pick', () => prizeDialog(() => state.cart)))] : []));
  const count = countOf(cart.lines);
  $('count').textContent = count ? `${count} item${count === 1 ? '' : 's'}` : 'Nothing added yet';
  $('total').textContent = peso(rowsTotal(rows));
  if ($('note').value !== cart.note) $('note').value = cart.note;
  for (const payment in PAYMENTS) press($(`pay-${payment}`), payment === cart.payment);
}

// ---- buttons

$('pull').onclick = startPull;
$('update').onclick = update;
$('undo').onclick = undoLast;
$('save').onclick = saveSale;
for (const mode of MODES) $(`mode-${mode}`).onclick = () => { state.mode = mode; say(''); keep(); };
$('note').oninput = () => { state.cart.note = $('note').value; keep(); };
for (const payment in PAYMENTS) $(`pay-${payment}`).onclick = () => { state.cart.payment = payment; keep(); };
// The page may be open twice, as a tab and from the home screen. Both must work on the same sales.
// (Not on an iPhone: there, the home screen page has its own storage.)
window.onstorage = () => {
  closeDialog(); // it may show a sale or a line that is gone or changed
  open(drawAround);
};
navigator.serviceWorker?.register('sw.js'); // lets the page open without signal
navigator.storage?.persist?.(); // asks the browser not to clear this page's data by itself
open();
