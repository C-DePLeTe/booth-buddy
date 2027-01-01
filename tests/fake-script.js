// Runs the real apps-script/Code.gs against a pretend sheet kept in memory.
import fs from 'node:fs';
import vm from 'node:vm';

const HEADERS = ['SALE ID', 'DATE', 'TIME', 'CODE', 'ITEM', 'QTY', 'TYPE', 'PRICE', 'TOTAL', 'PAYMENT', 'BUYER / NOTE', 'STATUS', '', 'DAY', 'TOTAL'];

// A made-up booth, laid out like the real setup tab: three tables side by side, headers in row 3.
// Stray spaces are on purpose, the real sheet has them too.
export const fakeBooth = () => ({
  'FAKE CON SETUP': [
    ['BOOTH', '', '', 'BUNDLES', '', '', '', '', 'PROMOS'],
    ['Notes', '', '', 'Notes', '', '', '', '', 'Notes'],
    ['SETTING', 'VALUE', '', 'BLOCK', 'NAME IN THE APP', 'BUNDLE PRICE', 'ITEMS', '',
      'PROMO NAME', 'ITEM NAMES STARTING WITH', 'HOW MANY', 'PRICE FOR ALL', 'MIX', 'CODE', 'WRITTEN AS'],
    ['BOOTH NAME', 'FAKE CON ', '', 'Z1-P1', 'RED PRINT BUNDLE ', 300, 'ALL', '',
      '3 CARDS FOR 100', 'CARD A, CARD C', 3, 100, 'ANY', 'ZC-PROMO', 'PROMO'],
    ['STOCK TAB', 'FAKE STOCK', '', 'Z2-P1', 'BLUE PRINT BUNDLE', 250, 'ALL', '',
      'BOTH BOOKS', 'BOOK,', 2, 450, 'ONE OF EACH', 'ZB-A1', 'SET'],
    ['SALES TAB', 'TEST SALES', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['FAN SERVICE TAB', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['KUJI CODE', 'ZK', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ],
  'FAKE STOCK': [['']],
});

function fakeSheet(name, cells) {
  const width = () => Math.max(...cells.map(row => row.length));
  const sheet = {
    getName: () => name,
    getLastRow: () => cells.length,
    getLastColumn: width,
    getDataRange: () => sheet.getRange(1, 1, cells.length, width()),
    getRange: (row, col, rows = 1, cols = 1) => ({
      getA1Notation: () => String.fromCharCode(64 + col) + row,
      getValues: () => Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => cells[row - 1 + r]?.[col - 1 + c] ?? '')),
      setValues(values) {
        // Like Sheets: a leading ' is dropped and means text, a leading = means formula.
        values.forEach((v, r) => {
          cells[row - 1 + r] = v.map(x => typeof x === 'string' ? x.replace(/^=/, 'FORMULA =').replace(/^'/, '') : x);
        });
        return this;
      },
      setNumberFormats() { return this; },
    }),
  };
  return sheet;
}

export function fakeScript({ key = 'right-key', headers = HEADERS, tabs = fakeBooth() } = {}) {
  const cells = [['TITLE'], [], [...headers]];
  const sheets = Object.entries({ ...tabs, 'TEST SALES': cells }).map(([name, c]) => fakeSheet(name, c));
  const spreadsheet = {
    getSheets: () => sheets,
    getSheetByName: name => sheets.find(sheet => sheet.getName() === name) ?? null,
  };
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => key }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: body => ({ setMimeType: () => body }) },
  });
  vm.runInContext(fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), context);
  return {
    post: body => context.doPost({ postData: { contents: body } }),
    sales: () => JSON.parse(JSON.stringify(cells.slice(3))),
  };
}
