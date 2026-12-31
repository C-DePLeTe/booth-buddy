/**
 * BoothBuddy sheet script. Lives inside the TEST sheet (Extensions > Apps Script).
 * The line below limits it to the spreadsheet it is attached to.
 * @OnlyCurrentDoc
 */

const SALES_TAB = 'TEST SALES'; // Milestone 2 reads this from the setup tab instead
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

  // One request at a time, so two sends can't both think a sale is new.
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const added = addSale(request.sale);
    SpreadsheetApp.flush(); // finish writing before the next request may look
    return { done: true, added };
  } finally {
    lock.releaseLock();
  }
}

/** Adds all rows of a sale in one write. Returns false if its SALE ID is already there. */
function addSale(sale) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SALES_TAB);
  const headers = sheet.getRange(HEADER_ROW, 1, 1, sheet.getLastColumn()).getValues()[0];
  const col = name => {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`Column ${name} is missing from ${SALES_TAB}.`);
    return i;
  };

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
