// The screen: draws it, and reacts to taps. The math is in rules.js.
import { cartRows, changesToSend, checkBooth, countLeft, dayTotals, dueText, makeCatalog, rowsTotal } from './rules.js';
import { load, loadLink, save, saveLink } from './store.js';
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

// What this phone knows: { tab, pulledAt, data, mode, group, cart, sales }, or null before the first pull.
// sales holds every booth's sales, each with the tab it belongs to.
let state;
let catalog;
let sending = false;

function open() {
  state = load();
  catalog = state && makeCatalog(state.data);
  draw();
}

/** Saves and redraws. Returns false if the phone couldn't save. */
function keep() {
  let saved = true;
  try {
    save(state);
  } catch {
    saved = false;
    say('This phone could not save that. Free up some space, and write sales down until this message is gone.');
  }
  draw();
  return saved;
}

const boothSales = () => state.sales.filter(sale => sale.tab === state.tab);
const left = () => countLeft(state.data, { sales: boothSales(), cartRows: cartRows(state.data, state.cart) });

/** Date and time in Manila, such as 2026-01-15 and 09:05. */
function now() {
  const [date, time] = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).split(' '); // sv-SE writes 2026-01-15 09:05:00
  return { date, time: time.slice(0, 5) };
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
  const due = dueText(boothSales());
  if (due) return `Press UPDATE SHEET first. Still waiting to be sent: ${due}.`;
  return state.cart.lines.length ? 'Save or clear the current sale first.' : '';
}

function startPull() {
  if (pullBlocked()) return say(pullBlocked());
  const link = loadLink();
  if (link.url && link.key) pickBooth(link);
  else askLink(link);
}

function askLink(link) {
  const error = errorLine();
  openDialog('Connect to your sheet',
    ...field('url', 'Script URL', link.url), ...field('key', 'Key', link.key), error,
    el('div', { className: 'row' }, button('Cancel', closeDialog), button('Show booths', () => {
      const typed = { url: $('url').value.trim(), key: $('key').value.trim() };
      if (!typed.url || !typed.key) error.textContent = 'Paste the script URL and the key first.';
      else pickBooth(typed);
    }, 'main grow')));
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
  choose();
}

function useBooth(tab, data) {
  const pulledAt = new Date().toLocaleString('en', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const next = makeCatalog(data);
  const group = next.groups.find(({ name }) => name === state?.group) ?? next.groups[0];
  const pulled = { tab, pulledAt, data, mode: 'sell', group: group?.name, cart: emptyCart(), sales: state?.sales ?? [] };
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

function remove(thing) {
  const lines = state.cart.lines.filter(line => line.code === thing.code);
  const line = lines.find(line => line.price === null) ?? lines[0];
  if (!line) return;
  line.qty--;
  state.cart.lines = state.cart.lines.filter(line => line.qty > 0);
  say('');
  keep();
}

function saveSale() {
  const { cart } = state;
  if (!cart.lines.length) return say('Add an item first.');
  const { date, time } = now();
  const random = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  const sale = {
    id: `${date.replaceAll('-', '')}-${time.replace(':', '')}-${random}`,
    tab: state.tab, date, time, payment: cart.payment, note: cart.note.trim(),
    rows: cartRows(state.data, cart), prizes: cart.prizes, promos: [],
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

function undo(sale) {
  sale.undone = true;
  if (!keep()) return;
  const mayBeInSheet = sale.sent || sale.tried;
  say(`Undid ${titleOf(sale)}, ${peso(rowsTotal(sale.rows))} ${PAYMENTS[sale.payment]}.${mayBeInSheet ? ' Press UPDATE SHEET to mark it undone there.' : ''}`);
}

function undoLast() {
  const last = boothSales().findLast(sale => !sale.undone);
  if (last) undo(last);
  else say('Nothing to undo.');
}

// ---- send to the sheet

const PER_REQUEST = 10; // small enough for the sheet to answer in time

async function update() {
  const changes = structuredClone(changesToSend(boothSales()));
  if (!changes.length) return say('Everything is already sent.');
  sending = true;
  say('Sending…');
  const failed = [];
  try {
    for (let i = 0; i < changes.length; i += PER_REQUEST) {
      const some = changes.slice(i, i + PER_REQUEST);
      // Remembered before sending: from here on the sheet may have it, answer or not.
      for (const { sale } of some) savedSale(sale).tried = true;
      if (!keep()) return;
      const answer = await ask(loadLink(), { action: 'send', booth: state.tab, changes: some });
      answer.results.forEach((result, n) => {
        if (result.done) markDone(some[n]);
        else failed.push(result.error);
      });
      state.data.used = answer.used;
      if (!keep()) return;
    }
    say(failed.length ? `${failed.length} not sent, still saved on this phone: ${failed.join(' ')}` : 'Done. Everything is in the sheet.');
  } catch (err) {
    say(err.message);
  } finally {
    sending = false;
    draw();
  }
}

const savedSale = ({ id }) => state.sales.find(sale => sale.id === id);

/** The change is what was sent. The sale itself may have changed while waiting for the answer. */
function markDone(change) {
  const sale = savedSale(change.sale);
  if (change.kind === 'undo') {
    sale.undoSent = true;
    return;
  }
  sale.sent = true;
  sale.sentPrizes = change.sale.prizes;
}

// ---- draw

const PAYMENTS = { CASH: 'Cash', GCASH: 'GCash' };
const MODES = ['sell', 'history'];
const press = (button, pressed) => { button.ariaPressed = String(pressed); };

function draw() {
  $('booth').textContent = state?.data.booth.name ?? 'BoothBuddy';
  $('pulled').textContent = state ? `Pulled ${state.pulledAt}` : 'Press PULL FROM SHEET to start.';
  for (const id of ['money', 'actions', 'warning', 'menu', 'chips', 'cart']) $(id).hidden = !state;
  $('pull').disabled = $('update').disabled = sending;
  if (!state) return;

  const today = dayTotals(boothSales(), now().date);
  $('money').textContent = `Today: ${peso(today.cash)} cash, ${peso(today.gcash)} GCash, ${peso(today.all)} in all`;
  const due = dueText(boothSales());
  $('update').textContent = `UPDATE SHEET (${due || '0 sales'})`;
  $('warning').hidden = !due;
  for (const mode of MODES) press($(`mode-${mode}`), mode === state.mode);
  $('chips').hidden = $('cart').hidden = state.mode !== 'sell';
  if (state.mode === 'history') return drawHistory();
  drawCart();

  $('chips').replaceChildren(...catalog.groups.map(({ name }) => {
    const chip = button(name, () => { state.group = name; keep(); });
    press(chip, name === state.group);
    return chip;
  }));

  const { left: leftOf, films } = left();
  const group = catalog.groups.find(({ name }) => name === state.group);
  const isFanService = group?.things.some(thing => thing.kind === 'service');
  $('list').replaceChildren(
    ...(isFanService ? [el('p', { className: 'sub', textContent: `${films} films left` })] : []),
    ...(group?.things ?? []).map(thing => drawThing(thing, leftOf[thing.code])));
}

function drawThing(thing, left) {
  const inCart = state.cart.lines.filter(line => line.code === thing.code).reduce((total, line) => total + line.qty, 0);
  const none = inCart ? 'none left after this' : 'sold out';
  const step = (text, label, onclick) => el('button', { className: 'step', textContent: text, ariaLabel: label, onclick });
  return el('div', { className: 'row item' }, el('div', { className: 'grow' }, thing.name,
    ...(thing.label ? [el('div', { className: 'sub', textContent: thing.label })] : []),
    el('div', { className: left < 1 ? 'sub out' : 'sub', textContent: `${peso(thing.price)} · ${left < 1 ? none : `${left} left`}` })),
  step('−', `Remove one ${thing.full}`, () => remove(thing)),
  el('span', { className: 'qty', textContent: inCart }),
  step('+', `Add one ${thing.full}`, () => add(thing)));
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
    const facts = [when, `${peso(rowsTotal(sale.rows))} ${PAYMENTS[sale.payment]}`, status].join(' · ');
    return el('div', { className: 'row item' }, el('div', { className: 'grow' },
      el('div', { className: sale.undone ? 'undone' : '', textContent: title }),
      el('div', { className: 'sub', textContent: facts }),
      ...(sale.note ? [el('div', { className: 'sub', textContent: `Note: ${sale.note}` })] : [])),
    ...(sale.undone ? [] : [Object.assign(button('Undo', () => undo(sale)), { ariaLabel: `Undo ${title}` })]));
  }));
  if (!sales.length) $('list').replaceChildren(el('p', { className: 'sub', textContent: 'No sales yet.' }));
}

function drawCart() {
  const { cart } = state;
  const rows = cartRows(state.data, cart);
  $('lines').replaceChildren(...cart.lines.map(line => {
    const { label, price } = catalog.byCode[line.code];
    return el('div', { className: 'row line' },
      el('span', { className: 'grow' }, line.name + (line.qty > 1 ? ` ×${line.qty}` : ''),
        ...(label ? [el('span', { className: 'sub', textContent: ` ${label}` })] : [])),
      el('span', { textContent: peso(line.qty * (line.price ?? price)) }));
  }));
  const count = cart.lines.reduce((total, line) => total + line.qty, 0);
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
window.onstorage = open;
navigator.storage?.persist?.(); // asks the browser not to clear this page's data by itself
open();
