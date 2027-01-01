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
    case 'pull': return { done: true, ...readSetup(request.booth) };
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

/** Reads the setup tab's three tables, which sit side by side under one header row. */
function readSetup(tab) {
  if (!boothTabs().includes(tab)) throw new Error(`There is no booth tab called ${tab}.`);
  const rows = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab).getDataRange().getValues();
  const col = columnFinder(rows[HEADER_ROW - 1], tab);

  // The rows of one table, each as { get, where }. Rows where that table is empty are left out.
  const table = names => rows.slice(HEADER_ROW)
    .map((row, i) => ({
      get: name => typeof row[col(name)] === 'string' ? row[col(name)].trim() : row[col(name)],
      where: `${tab} row ${HEADER_ROW + 1 + i}`,
    }))
    .filter(row => names.some(name => row.get(name) !== ''));
  const check = (ok, row, name, problem) => {
    if (!ok) throw new Error(`${row.where}: ${name} ${problem}`);
    return row.get(name);
  };
  const filled = (row, name) => String(check(row.get(name) !== '', row, name, 'is empty.'));
  const number = (row, name) => check(typeof row.get(name) === 'number', row, name, 'is not a number.');
  const oneOf = (row, name, allowed) =>
    check(allowed.includes(row.get(name)), row, name, `must be ${allowed.join(' or ')}.`);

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
      oneOf(row, 'ITEMS', ['ALL']);
      return {
        code: filled(row, 'BLOCK'),
        name: filled(row, 'NAME IN THE APP'),
        price: number(row, 'BUNDLE PRICE'),
      };
    }),
    promos: table(['PROMO NAME', 'ITEM NAMES STARTING WITH', 'HOW MANY', 'PRICE FOR ALL', 'MIX', 'CODE', 'WRITTEN AS']).map(row => ({
      code: filled(row, 'CODE'),
      name: filled(row, 'PROMO NAME'),
      startsWith: filled(row, 'ITEM NAMES STARTING WITH').split(',').map(start => start.trim()).filter(Boolean),
      count: check(Number.isInteger(row.get('HOW MANY')) && row.get('HOW MANY') > 0, row, 'HOW MANY', 'is not a whole number above 0.'),
      price: number(row, 'PRICE FOR ALL'),
      mix: oneOf(row, 'MIX', ['ANY', 'ONE OF EACH']),
      writtenAs: oneOf(row, 'WRITTEN AS', ['PROMO', 'FREE', 'SET']),
    })),
  };
}

/** Finds columns by header text, so moving a column doesn't break anything. Counts from 0. */
function columnFinder(headers, tab) {
  return name => {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`Column ${name} is missing from ${tab}.`);
    return i;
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
