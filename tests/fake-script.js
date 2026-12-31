// Runs the real apps-script/Code.gs against a pretend sheet kept in memory.
import fs from 'node:fs';
import vm from 'node:vm';

const HEADERS = ['SALE ID', 'DATE', 'TIME', 'CODE', 'ITEM', 'QTY', 'TYPE', 'PRICE', 'TOTAL', 'PAYMENT', 'BUYER / NOTE', 'STATUS', '', 'DAY', 'TOTAL'];

export function fakeScript({ key = 'right-key', headers = HEADERS } = {}) {
  const cells = [['TITLE'], [], [...headers]];
  const sheet = {
    getLastRow: () => cells.length,
    getLastColumn: () => headers.length,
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
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet }), flush() {} },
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
