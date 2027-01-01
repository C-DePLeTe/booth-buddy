/**
 * BoothBuddy sheet script. Lives inside the TEST sheet (Extensions > Apps Script).
 * The line below limits it to the spreadsheet it is attached to.
 * @OnlyCurrentDoc
 */

const HEADER_ROW = 3; // of the setup tab and the sales tab
const SALES_COLUMNS = ['SALE ID', 'DATE', 'TIME', 'CODE', 'ITEM', 'QTY', 'TYPE', 'PRICE', 'TOTAL', 'PAYMENT', 'BUYER / NOTE', 'STATUS'];
const LOG_TAB = 'STOCK LOG';
const LOG_HEADERS = ['TIME', 'CODE', 'ITEM', 'OLD', 'NEW', 'CHANGE ID'];

function doPost(e) {
  let answer;
  try {
    answer = handle(JSON.parse(e.postData.contents));
  } catch (err) {
    answer = { done: false, error: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(answer))
    .setMimeType(ContentService.MimeType.JSON);
}

function handle(request) {
  const key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key) return { done: false, error: 'No KEY is set in Script Properties.' };
  if (request.key !== key) return { done: false, error: 'Wrong key.' };

  switch (request.action) {
    case 'booths': return { done: true, booths: boothTabs() };
    case 'pull': return { done: true, ...pull(request.booth) };
    case 'send': return send(request);
    default: return { done: false, error: 'Unknown action.' };
  }
}

/**
 * Makes each change, and answers for each one whether it is done. Doing the same change twice is safe:
 * the phone sends everything again when it got no answer.
 */
function send({ booth: setupTab, changes, phone, number }) {
  // One request at a time, so two sends can't both think a sale is new.
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // A request the phone gave up on can still arrive, even after a newer one. Doing it then could bring back an undone sale.
    const properties = PropertiesService.getScriptProperties();
    const newest = Number(properties.getProperty(`LAST SEND ${phone}`) ?? 0);
    if (!(number > newest)) return { done: false, error: 'A newer request came first.' };
    properties.setProperty(`LAST SEND ${phone}`, String(number));

    const { booth, promos } = readSetup(setupTab, codeClaimer());
    const readSales = () => readUsed(booth.salesTab, rowsOf(setupTab, booth.salesTab));
    readSales(); // a row it can't read stops here, before anything is written
    let sales = openSales(booth.salesTab);
    const make = {
      // A sale that is already there may be a retry that carries newer prizes.
      sale: ({ sale }) => sales.has(sale.id) ? sales.setPrizes(sale) : sales.add(sale, sale.rows.concat(sale.prizes)),
      prizes: ({ sale }) => sales.setPrizes(sale),
      stock: change => setStock(setupTab, booth, promos.map(promo => promo.code), change),
      undo: ({ sale }) => sales.undo(sale.id),
    };
    const results = changes.map(change => {
      try {
        make[change.kind](change);
        SpreadsheetApp.flush(); // a write that fails must fail its own change, not a later one
        return { done: true };
      } catch (err) {
        sales = openSales(booth.salesTab); // what is remembered of the tab may be wrong now
        return { done: false, error: err.message, sheetHas: err.sheetHas, written: err.written };
      }
    });
    return { done: true, results, used: readSales() };
  } finally {
    lock.releaseLock();
  }
}

/** Every tab ending in " SETUP" is a booth. */
function boothTabs() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .map(sheet => sheet.getName())
    .filter(name => name.endsWith(' SETUP'));
}

/** Everything the phone needs to know about one booth. Throws at the first thing it can't read. */
function pull(setupTab) {
  const claim = codeClaimer();
  const skipped = []; // rows with a name but no code

  const { booth, bundles, promos } = readSetup(setupTab, claim);
  const promoCodes = promos.map(promo => promo.code);
  const { items, kuji } = readStock(booth, booth.stockTab ? rowsOf(setupTab, booth.stockTab) : [], promoCodes, claim, skipped);
  return {
    booth,
    bundles,
    promos,
    items,
    kuji,
    fanService: booth.fanServiceTab
      ? readFanService(booth.fanServiceTab, rowsOf(setupTab, booth.fanServiceTab), promoCodes, claim, skipped)
      : null,
    used: readUsed(booth.salesTab, rowsOf(setupTab, booth.salesTab)),
    skipped,
  };
}

/** The cells of a tab that the setup tab names. */
function rowsOf(setupTab, tab) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab)) {
    throw new Error(`${setupTab} names a tab called "${tab}", but there isn't one.`);
  }
  return readTab(tab);
}

/** Reads the setup tab's three tables, which sit side by side under one header row. */
function readSetup(tab, claim) {
  if (!boothTabs().includes(tab)) throw new Error(`There is no booth tab called ${tab}.`);
  const rows = readTab(tab);
  const col = columnFinder(rows[HEADER_ROW - 1], tab);

  // The rows of one table. Rows where that table is empty are left out.
  const table = names => rows.slice(HEADER_ROW)
    .map((cells, i) => sheetRow(tab, HEADER_ROW + 1 + i, col, cells))
    .filter(row => names.some(name => row.get(name) !== ''));

  const settings = table(['SETTING']);
  const setting = name => {
    const row = settings.find(row => row.get('SETTING') === name);
    if (!row) throw new Error(`${name} is missing from ${tab}.`);
    return String(row.get('VALUE')); // blank means this booth doesn't have it
  };

  return {
    booth: {
      name: setting('BOOTH NAME'),
      stockTab: setting('STOCK TAB'),
      salesTab: setting('SALES TAB'),
      fanServiceTab: setting('FAN SERVICE TAB'),
      kujiCode: setting('KUJI CODE'),
    },
    bundles: table(['BLOCK', 'NAME IN THE APP', 'BUNDLE PRICE', 'ITEMS']).map(row => {
      row.oneOf('ITEMS', ['ALL']);
      return {
        code: claim(row, 'BLOCK'),
        name: row.filled('NAME IN THE APP'),
        price: row.number('BUNDLE PRICE'),
      };
    }),
    promos: table(['PROMO NAME', 'ITEM NAMES STARTING WITH', 'HOW MANY', 'PRICE FOR ALL', 'MIX', 'CODE', 'WRITTEN AS']).map(row => ({
      code: claim(row, 'CODE'),
      name: row.filled('PROMO NAME'),
      startsWith: row.filled('ITEM NAMES STARTING WITH').split(',').map(start => start.trim()).filter(Boolean),
      count: row.check(Number.isInteger(row.get('HOW MANY')) && row.get('HOW MANY') > 0, 'HOW MANY', 'is not a whole number above 0.'),
      price: row.number('PRICE FOR ALL'),
      mix: row.oneOf('MIX', ['ANY', 'ONE OF EACH']),
      writtenAs: row.oneOf('WRITTEN AS', ['PROMO', 'FREE', 'SET']),
    })),
  };
}

/**
 * Reads the stock tab. A block opens with a SPECIFICATIONS row (block name, set name) and a header row.
 * The row above those two holds the group name, but only when a new group starts.
 */
function readStock({ stockTab: tab, kujiCode }, rows, promoCodes, claim, skipped) {
  const items = [];
  const prizes = [];
  const stockCells = {}; // code: [row, column], counted from 1
  let pullItem;
  let group = '';
  let block;

  rows.forEach((cells, i) => {
    if (cells.includes('SPECIFICATIONS')) {
      const headers = rows[i + 1] ?? [];
      if (!block && !headers.includes('ITEMS')) return; // the summary at the top, not a block
      const col = columnFinder(headers, `${tab} row ${i + 2}`);
      const labelCol = headers.findIndex(header => header !== '');
      group = rows[i - 1]?.[labelCol] || group;
      block = { col, labelCol, headerAt: i + 1, name: cells[labelCol], set: cells[col('ITEMS')] };
      return;
    }
    if (!block || i === block.headerAt) return;

    const row = sheetRow(tab, i + 1, block.col, cells);
    if (row.get('CODE') === '') {
      // A group name row also has text under ITEMS, so it isn't an item that lacks its code.
      const isGroupName = rows[i + 1]?.includes('SPECIFICATIONS') && cells[block.labelCol] !== '';
      if (row.get('ITEMS') !== '' && !isGroupName) skipped.push(`${row.where}: ${row.get('ITEMS')}`);
      return;
    }
    if (promoCodes.includes(String(row.get('CODE')))) return;

    const item = {
      code: claim(row, 'CODE'),
      name: row.filled('ITEMS'),
      price: row.number('PRICES'),
      group,
      block: block.name,
      set: block.set,
    };
    if (kujiCode && item.code === `${kujiCode}-PULL`) {
      pullItem = item; // has no stock number: what is left follows from the prizes
      return;
    }
    item.stock = row.number('STOCK');
    stockCells[item.code] = [i + 1, block.col('STOCK') + 1];
    (kujiCode && item.code.startsWith(`${kujiCode}-`) ? prizes : items).push(item);
  });

  if (kujiCode && !pullItem) throw new Error(`${tab} has no ${kujiCode}-PULL row.`);
  return { items, kuji: kujiCode ? { pull: pullItem, prizes } : null, stockCells };
}

/** Reads the films table and the services below it. */
function readFanService(tab, rows, promoCodes, claim, skipped) {
  const headerAt = name => {
    const i = rows.findIndex(cells => cells.includes(name));
    if (i < 0) throw new Error(`Column ${name} is missing from ${tab}.`);
    return i;
  };
  const rowAt = (i, header) => sheetRow(tab, i + 1, columnFinder(rows[header], `${tab} row ${header + 1}`), rows[i] ?? []);

  const filmsHeader = headerAt('WASTED');
  const films = rowAt(filmsHeader + 1, filmsHeader);
  const servicesHeader = headerAt('SERVICE');
  const services = [];
  for (let i = servicesHeader + 1; i < rows.length; i++) {
    const row = rowAt(i, servicesHeader);
    const name = row.get('SERVICE');
    if (row.get('CODE') === '') {
      if (name !== '' && name !== 'TOTAL') skipped.push(`${row.where}: ${name}`);
      continue;
    }
    // A free service from a promo stays in the list, because it uses films too. The page doesn't sell it.
    const isPromo = promoCodes.includes(String(row.get('CODE')));
    services.push({
      code: isPromo ? String(row.get('CODE')) : claim(row, 'CODE'),
      name: row.filled('SERVICE'),
      price: row.number('PRICE'),
      filmsEach: row.number('FILMS EACH'),
    });
  }
  return { films: { total: films.number('TOTAL'), wasted: films.number('WASTED') }, services };
}

/** Adds up the sales tab as { code: { TYPE: quantity } }, leaving out UNDONE rows. */
function readUsed(tab, rows) {
  const col = columnFinder(rows[HEADER_ROW - 1] ?? [], tab);
  const used = {};
  rows.slice(HEADER_ROW).forEach((cells, i) => {
    const row = sheetRow(tab, HEADER_ROW + 1 + i, col, cells);
    const code = row.get('CODE');
    if (code === '') return; // something not on the list, or a tip
    if (row.check(['', 'UNDONE'].includes(row.get('STATUS')), 'STATUS', 'must be blank or UNDONE.') === 'UNDONE') return;
    const type = row.oneOf('TYPE', ['SALE', 'SET', 'FREE', 'PRIZE', 'PROMO', 'OTHER']);
    used[code] = used[code] ?? {};
    used[code][type] = (used[code][type] ?? 0) + row.number('QTY');
  });
  return used;
}

/** All cells of a tab, without stray spaces around text. */
function readTab(tab) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab).getDataRange().getValues()
    .map(row => row.map(cell => typeof cell === 'string' ? cell.trim() : cell));
}

/** Finds columns by header text, so moving a column doesn't break anything. Counts from 0. */
function columnFinder(headers, tab) {
  return name => {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`Column ${name} is missing from ${tab}.`);
    return i;
  };
}

/** One row, read by header text. Every complaint names the tab and the row. */
function sheetRow(tab, number, col, cells) {
  const where = `${tab} row ${number}`;
  const get = name => cells[col(name)];
  const check = (ok, name, problem) => {
    if (!ok) throw new Error(`${where}: ${name} ${problem}`);
    return get(name);
  };
  return {
    where,
    get,
    check,
    filled: name => String(check(get(name) !== '', name, 'is empty.')),
    number: name => check(typeof get(name) === 'number', name, 'is not a number.'),
    oneOf: (name, allowed) => check(allowed.includes(get(name)), name, `must be ${allowed.join(' or ')}.`),
  };
}

/** Returns a function that reads a row's code, and complains if an earlier row already has it. */
function codeClaimer() {
  const takenBy = new Map();
  return (row, name) => {
    const code = row.filled(name);
    row.check(!takenBy.has(code), name, `${code} is already used in ${takenBy.get(code)}.`);
    takenBy.set(code, row.where);
    return code;
  };
}

/** The sales tab, ready to be written to. Rows are only ever added or marked UNDONE, never deleted. */
function openSales(tab) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab);
  const rows = readTab(tab);
  const find = columnFinder(rows[HEADER_ROW - 1] ?? [], tab);
  const col = Object.fromEntries(SALES_COLUMNS.map(name => [name, find(name)]));
  const width = Math.max(...Object.values(col)) + 1; // stops before the day totals box on the right

  // The row numbers of a sale, counted from 1.
  const rowsWith = id => rows
    .map((cells, i) => i + 1)
    .filter(n => n > HEADER_ROW && String(rows[n - 1][col['SALE ID']]) === id);
  const liveRowsWith = id => rowsWith(id).filter(n => rows[n - 1][col['STATUS']] !== 'UNDONE');
  const markUndone = numbers => numbers.forEach(n => {
    sheet.getRange(n, col['STATUS'] + 1).setValue('UNDONE');
    rows[n - 1][col['STATUS']] = 'UNDONE';
  });

  /** Writes all rows at once, so a sale can't be half written. */
  const add = (sale, items) => {
    // Not getLastRow: the day totals box can reach further down than the sales.
    const lastRow = rows.reduce((last, cells, i) => cells.slice(0, width).some(cell => cell !== '') ? i + 1 : last, HEADER_ROW);
    const firstRow = lastRow + 1;
    makeRoom(sheet, lastRow + items.length);
    const values = [];
    const formats = [];
    items.forEach((item, i) => {
      const cell = name => sheet.getRange(firstRow + i, col[name] + 1).getA1Notation();
      const value = new Array(width).fill('');
      const format = new Array(width).fill('General');
      value[col['SALE ID']] = text(sale.id);
      value[col['DATE']] = dateNumber(sale.date);
      value[col['TIME']] = timeNumber(sale.time);
      value[col['CODE']] = text(item.code);
      value[col['ITEM']] = text(item.item);
      value[col['QTY']] = Number(item.qty);
      value[col['TYPE']] = text(item.type);
      value[col['PRICE']] = Number(item.price);
      value[col['TOTAL']] = `=${cell('QTY')}*${cell('PRICE')}`;
      value[col['PAYMENT']] = text(sale.payment);
      value[col['BUYER / NOTE']] = text(sale.note);
      format[col['DATE']] = 'mmm d';
      format[col['TIME']] = 'h:mm am/pm';
      format[col['PRICE']] = '"₱"#,##0';
      format[col['TOTAL']] = '"₱"#,##0';
      values.push(value);
      formats.push(format);
    });
    sheet.getRange(firstRow, 1, values.length, width).setValues(values).setNumberFormats(formats);
    // Remembered as it would be read back: without the ' that marks text.
    values.forEach((value, i) => {
      rows[lastRow + i] = value.map(cell => typeof cell === 'string' ? cell.replace(/^'/, '') : cell);
    });
  };

  return {
    has: id => rowsWith(id).length > 0,
    add,
    /** Already undone, or never there: either way the sale doesn't count, so there is nothing left to do. */
    undo: id => markUndone(liveRowsWith(id)),
    /** Makes the sheet's prizes match the phone's: marks the old ones UNDONE and adds the new ones. */
    setPrizes(sale) {
      if (!rowsWith(sale.id).length) throw new Error('This sale is not in the sheet.');
      const live = liveRowsWith(sale.id);
      if (!live.length) return; // undone, so it has no prizes either
      const old = live.filter(n => rows[n - 1][col['TYPE']] === 'PRIZE');
      const list = prizes => prizes.map(([code, qty]) => `${code} x${qty}`).sort().join();
      const now = list(old.map(n => [rows[n - 1][col['CODE']], rows[n - 1][col['QTY']]]));
      if (now === list(sale.prizes.map(prize => [prize.code, prize.qty]))) return;
      markUndone(old);
      if (sale.prizes.length) add(sale, sale.prizes);
    },
  };
}

/** Sheets refuses to write below the last row of the grid, so rows are added first. */
function makeRoom(sheet, lastRow) {
  const max = sheet.getMaxRows();
  if (lastRow > max) sheet.insertRowsAfter(max, lastRow - max);
}

/** Changes one starting stock cell and notes it in the log. A change ID that is in the log is done. */
function setStock(setupTab, booth, promoCodes, change) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const log = spreadsheet.getSheetByName(LOG_TAB);
  const logged = log && log.getLastRow() > 0 ? readTab(LOG_TAB) : [LOG_HEADERS];
  const col = columnFinder(logged[0], LOG_TAB);
  LOG_HEADERS.forEach(col); // a missing header stops here, before the cell is changed
  if (logged.slice(1).some(cells => String(cells[col('CHANGE ID')]) === change.id)) return;

  const stock = readStock(booth, rowsOf(setupTab, booth.stockTab), promoCodes, codeClaimer(), []);
  const [row, column] = stock.stockCells[change.code] ?? [];
  if (!row) throw new Error(`${change.code} is not in ${booth.stockTab} anymore.`);
  const cell = spreadsheet.getSheetByName(booth.stockTab).getRange(row, column);
  const sheetHas = cell.getValue();
  if (cell.getFormula() || typeof sheetHas !== 'number') {
    throw new Error(`${booth.stockTab} row ${row}: STOCK is not a typed number.`);
  }
  // If the number is already the new one, an earlier try stopped before it reached the log.
  if (sheetHas !== change.new && sheetHas !== change.old) {
    throw Object.assign(new Error(`The sheet says ${sheetHas}, not ${change.old}.`), { sheetHas });
  }
  try {
    cell.setValue(change.new);
    SpreadsheetApp.flush(); // the log must not say done before the cell is written
    logStock(log, logged[0], change);
    SpreadsheetApp.flush();
  } catch (err) {
    throw Object.assign(new Error(err.message), { written: true }); // the cell may have the new number by now
  }
}

/** Adds a row to the log, and makes the log if there is none. */
function logStock(log, headers, change) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  log = log ?? spreadsheet.insertSheet(LOG_TAB, spreadsheet.getSheets().length);
  if (log.getLastRow() === 0) log.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
  const entry = {
    'TIME': [dateNumber(change.date) + timeNumber(change.time), 'mmm d, h:mm am/pm'],
    'CODE': [text(change.code), 'General'],
    'ITEM': [text(change.item), 'General'],
    'OLD': [change.old, '0'],
    'NEW': [change.new, '0'],
    'CHANGE ID': [text(change.id), 'General'],
  };
  const columns = headers.map(header => entry[header] ?? ['', 'General']);
  const next = log.getLastRow() + 1;
  makeRoom(log, next);
  log.getRange(next, 1, 1, columns.length)
    .setValues([columns.map(([value]) => value)])
    .setNumberFormats([columns.map(([, format]) => format)]);
}

/** A leading ' makes Sheets keep the rest as plain text, even if it starts with =. */
function text(value) {
  return value ? "'" + value : '';
}

/** '2026-01-15' to the day number Sheets uses, so the sheet's timezone can't shift it. */
function dateNumber(date) {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000 + 25569;
}

/** '09:05' to a fraction of a day. */
function timeNumber(time) {
  const [h, m] = time.split(':').map(Number);
  return (h * 60 + m) / 1440;
}
