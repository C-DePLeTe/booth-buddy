/**
 * BoothBuddy sheet script. Lives inside the TEST sheet (Extensions > Apps Script).
 * The line below limits it to the spreadsheet it is attached to.
 * @OnlyCurrentDoc
 */

const SALES_TAB = 'TEST SALES'; // goes away when the page sends the booth it picked
const HEADER_ROW = 3;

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
    case 'send': return send(request.sale);
    default: return { done: false, error: 'Unknown action.' };
  }
}

function send(sale) {
  // One request at a time, so two sends can't both think a sale is new.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const added = addSale(sale);
    SpreadsheetApp.flush(); // finish writing before the next request may look
    return { done: true, added };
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
  if (!boothTabs().includes(setupTab)) throw new Error(`There is no booth tab called ${setupTab}.`);
  const claim = codeClaimer();
  const skipped = []; // rows with a name but no code

  const { booth, bundles, promos } = readSetup(setupTab, claim);
  const promoCodes = promos.map(promo => promo.code);
  const rowsOf = tab => {
    if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab)) {
      throw new Error(`${setupTab} names a tab called "${tab}", but there isn't one.`);
    }
    return readTab(tab);
  };
  return {
    booth,
    bundles,
    promos,
    ...readStock(booth, booth.stockTab ? rowsOf(booth.stockTab) : [], promoCodes, claim, skipped),
    fanService: booth.fanServiceTab
      ? readFanService(booth.fanServiceTab, rowsOf(booth.fanServiceTab), promoCodes, claim, skipped)
      : null,
    used: readUsed(booth.salesTab, rowsOf(booth.salesTab)),
    skipped,
  };
}

/** Reads the setup tab's three tables, which sit side by side under one header row. */
function readSetup(tab, claim) {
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
    (kujiCode && item.code.startsWith(`${kujiCode}-`) ? prizes : items).push(item);
  });

  if (kujiCode && !pullItem) throw new Error(`${tab} has no ${kujiCode}-PULL row.`);
  return { items, kuji: kujiCode ? { pull: pullItem, prizes } : null };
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
    used[code] ??= {};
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

/** Adds all rows of a sale in one write. Returns false if its SALE ID is already there. */
function addSale(sale) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SALES_TAB);
  const headers = sheet.getRange(HEADER_ROW, 1, 1, sheet.getLastColumn()).getValues()[0];
  const col = columnFinder(headers, SALES_TAB);

  const lastRow = sheet.getLastRow();
  const ids = sheet.getRange(HEADER_ROW, col('SALE ID') + 1, lastRow - HEADER_ROW + 1, 1).getValues();
  if (ids.some(([id]) => id === sale.id)) return false;

  const width = col('STATUS') + 1; // stops before the day totals box on the right
  const firstRow = lastRow + 1;
  const values = [];
  const formats = [];
  sale.rows.forEach((item, i) => {
    const cell = name => sheet.getRange(firstRow + i, col(name) + 1).getA1Notation();
    const value = new Array(width).fill('');
    const format = new Array(width).fill('General');
    value[col('SALE ID')] = text(sale.id);
    value[col('DATE')] = dateNumber(sale.date);
    value[col('TIME')] = timeNumber(sale.time);
    value[col('CODE')] = text(item.code);
    value[col('ITEM')] = text(item.item);
    value[col('QTY')] = Number(item.qty);
    value[col('TYPE')] = text(item.type);
    value[col('PRICE')] = Number(item.price);
    value[col('TOTAL')] = `=${cell('QTY')}*${cell('PRICE')}`;
    value[col('PAYMENT')] = text(sale.payment);
    value[col('BUYER / NOTE')] = text(sale.note);
    format[col('DATE')] = 'mmm d';
    format[col('TIME')] = 'h:mm am/pm';
    format[col('PRICE')] = '"₱"#,##0';
    format[col('TOTAL')] = '"₱"#,##0';
    values.push(value);
    formats.push(format);
  });
  sheet.getRange(firstRow, 1, values.length, width).setValues(values).setNumberFormats(formats);
  return true;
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
