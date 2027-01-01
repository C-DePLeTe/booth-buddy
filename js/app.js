// The screen: draws it, and reacts to taps. The math is in rules.js.
import { checkBooth, countLeft, makeCatalog } from './rules.js';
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

// What this phone knows: { tab, pulledAt, data, group }, or null before the first pull.
let state = load();
let catalog = state && makeCatalog(state.data);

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

function startPull() {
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
  const pulled = { tab, pulledAt, data, group: group?.name };
  save(pulled);
  [state, catalog] = [pulled, next];
  draw();
  say(`Pulled ${data.booth.name}.${data.skipped.length ? ` Left out, because they have no code: ${data.skipped.join(', ')}.` : ''}`);
}

// ---- draw

function draw() {
  $('booth').textContent = state?.data.booth.name ?? 'BoothBuddy';
  $('pulled').textContent = state ? `Pulled ${state.pulledAt}` : 'Press PULL FROM SHEET to start.';
  if (!state) return;

  $('chips').replaceChildren(...catalog.groups.map(({ name }) => {
    const chip = button(name, () => { state.group = name; save(state); draw(); });
    chip.ariaPressed = String(name === state.group);
    return chip;
  }));

  const { left, films } = countLeft(state.data, {});
  const group = catalog.groups.find(({ name }) => name === state.group);
  const isFanService = group?.things.some(thing => thing.kind === 'service');
  $('list').replaceChildren(
    ...(isFanService ? [el('p', { className: 'sub', textContent: `${films} films left` })] : []),
    ...(group?.things ?? []).map(thing => drawThing(thing, left[thing.code])));
}

function drawThing(thing, left) {
  return el('div', { className: 'row item' }, el('div', { className: 'grow' }, thing.name,
    ...(thing.label ? [el('div', { className: 'sub', textContent: thing.label })] : []),
    el('div', { className: left < 1 ? 'sub out' : 'sub', textContent: `${peso(thing.price)} · ${left < 1 ? 'sold out' : `${left} left`}` })));
}

$('pull').onclick = startPull;
draw();
