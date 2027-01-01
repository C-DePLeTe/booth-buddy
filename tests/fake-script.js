// Runs the real apps-script/Code.gs against a pretend sheet kept in memory.
import fs from 'node:fs';
import vm from 'node:vm';

const HEADERS = ['SALE ID', 'DATE', 'TIME', 'CODE', 'ITEM', 'QTY', 'TYPE', 'PRICE', 'TOTAL', 'PAYMENT', 'BUYER / NOTE', 'STATUS', '', 'DAY', 'TOTAL'];

// The two rows that open every block in the stock tab. The second STOCK is a formula in the real sheet.
const block = (code, name, set, label) => [
  ['', code, name, '', set, '', '', 'SPECIFICATIONS', '', 'PRINTS'],
  ['', '', label, 'CODE', 'ITEMS', 'PRICES', '', 'STOCK', '', 'STOCK', 'REMAINING'],
];
const item = (code, name, price, stock) => ['', '', '', code, name, price, '', stock, '', 999, 999];
const TOTALS = ['', '', '', '', '', '', '', '', '', 999, 999];

// A made-up booth, laid out like the real tabs.
// Setup: three tables side by side, headers in row 3. Stock: a summary, then blocks under group names.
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
    ['SALES TAB', 'TEST SALES', '', '', '', '', '', '',
      'BUY 2 PULLS GET 1', 'RAFFLE PULL', 3, 200, 'ANY', 'ZK-FREE', 'PROMO'],
    ['FAN SERVICE TAB', 'FAKE FAN SERVICE', '', '', '', '', '', '',
      'BUY 2 PHOTOS GET 1', 'PHOTO ONLY', 3, 400, 'ANY', 'ZF-03', 'FREE'],
    ['KUJI CODE', 'ZK', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ],
  'FAKE STOCK': [
    ['TOTAL', 'FAKE', 'SUMMARY'],
    ['', 'ALL', 'TOTALS', '', 'PER SET', '', '', 'SPECIFICATIONS', '', 'PRINTS'],
    ['', 'CHARACTER', 'GROUP', '', 'SET', 'CODE', '', 'STOCK', '', 'STOCK', 'REMAINING'],
    ['', 'RED', 'PRINTS', '', 'FIRST SET', 'P1', '', 30, '', 30, 30],
    [],
    ['Z1', 'A SHOW', 'RED', '', 'DEFAULT'],
    ...block('P1', 'PRINTS', 'FIRST SET ', 'COSPLAY PRINTS'),
    item('Z1-P1-01', 'BIG PRINT', 250, 20),
    item('Z1-P1-02', 'SMALL PRINT ', 150, 10),
    TOTALS,
    ...block('M1', 'GOODS', 'SECOND SET', 'COSPLAY PRINTS'),
    item('Z1-M1-01', 'BIG PRINT', 200, 5),
    item('Z1-M1-02', 'STICKER', 0, 8),
    item('', 'PAPER BAG', 0, 10),
    TOTALS,
    [],
    ['Z2', 'A SHOW', 'BLUE', '', 'DEFAULT'],
    ...block('P1', 'PRINTS', 'THIRD SET', 'COSPLAY PRINTS'),
    item('Z2-P1-01', 'BIG PRINT', 250, 0),
    item('Z2-M1-01', 'PIN', 100, 7),
    TOTALS,
    [],
    ['ZC', 'MINE', 'CARDS ONLY PROMO', '', 'DEFAULT'],
    ...block('ZC', 'PROMO', '3 CARDS', 'PROMO'),
    item('ZC-PROMO', 'PROMO: 3 CARDS FOR 100', -50, ''),
    TOTALS,
    [],
    ['ZK', 'MINE', 'RAFFLE', '', 'DEFAULT'],
    ...block('ZK', 'RAFFLE', 'FIRST DRAW', 'PRIZES'),
    item('ZK-A1', 'A: BIG PRIZE', 800, 1),
    item('ZK-B1', 'B: SMALL PRIZE', 0, 4),
    item('ZK-PULL', 'RAFFLE PULL', 100, ''),
    item('ZK-FREE', 'FREE PULL', -100, ''),
    TOTALS,
  ],
  'FAKE FAN SERVICE': [
    ['FAKE CON'],
    ['', 'FILMS', '', '', '', '', '', 'FILM ORDERS'],
    ['', 'LEFTOVER', 'BOUGHT', 'TOTAL', 'USED', 'WASTED', '', 'ORDER', 'FILMS BOUGHT'],
    ['', 5, 20, 25, 3, 2, '', 'FIRST ORDER', 20],
    ['', 'FAN SERVICES'],
    ['CODE', 'SERVICE', 'PRICE', 'AVAILED', 'FILMS EACH'],
    ['ZF-01', 'PHOTO ONLY', 200, 0, 1],
    ['ZF-02', 'FIVE PHOTOS ', 900, 0, 5],
    ['ZF-03', 'FREE PHOTO', 0, 0, 1],
    ['', 'TOTAL', '', 0, ''],
  ],
});

/** The made-up booth plus the cards and books its promos need, so the page accepts it. */
export const fullBooth = () => {
  const tabs = fakeBooth();
  const stock = tabs['FAKE STOCK'];
  stock.splice(stock.findIndex(cells => cells[0] === 'ZC'), 0,
    ['ZX', 'MINE', 'CARDS', '', 'DEFAULT'],
    ...block('C1', 'CARDS', 'SOLO', 'CARDS'),
    item('ZX-C1-01', 'CARD A1', 50, 9),
    item('ZX-C1-02', 'CARD C1', 50, 9),
    TOTALS,
    [],
    ['ZB', 'MINE', 'LIBRARY', '', 'DEFAULT'],
    ...block('B1', 'BOOKS', 'PAPERBACK', 'BOOKS'),
    item('ZB-B1-01', 'BOOK RED', 300, 3),
    item('ZB-B1-02', 'BOOK BLUE', 300, 2),
    TOTALS,
    []);
  return tabs;
};

// A cell may be given as { formula: '=2+3', value: 5 }.
const valueOf = cell => cell?.formula ? cell.value : cell ?? '';
const formulaOf = cell => cell?.formula ?? (String(cell).startsWith('FORMULA ') ? String(cell).slice(8) : '');

// Behaves like a Google sheet where the script could trip over it: a grid with a last row,
// writes only while locked, and errors that may only show up at the next flush.
function fakeSheet(name, cells, maxRows, book) {
  maxRows = Math.max(maxRows, cells.length);
  const filled = row => row.some(cell => cell !== '' && cell !== undefined);
  const lastRow = () => cells.findLastIndex(filled) + 1;
  const width = () => Math.max(1, ...cells.map(row => row.length));
  const sheet = {
    getName: () => name,
    getLastRow: lastRow,
    getLastColumn: width,
    getMaxRows: () => maxRows,
    insertRowsAfter(after, count) {
      if (after < cells.length) cells.splice(after, 0, ...Array.from({ length: count }, () => []));
      maxRows += count;
    },
    getDataRange: () => sheet.getRange(1, 1, Math.max(1, lastRow()), width()),
    getRange(row, col, rows = 1, cols = 1) {
      if (row < 1 || col < 1 || rows < 1 || cols < 1 || row + rows - 1 > maxRows) {
        throw new Error(`Outside the grid of ${name}: row ${row}, ${rows} rows, the grid has ${maxRows}.`);
      }
      const range = {
        getA1Notation: () => String.fromCharCode(64 + col) + row,
        getValues: () => Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => valueOf(cells[row - 1 + r]?.[col - 1 + c]))),
        getValue: () => valueOf(cells[row - 1]?.[col - 1]),
        getFormula: () => formulaOf(cells[row - 1]?.[col - 1]),
        setValues(values) {
          if (values.length !== rows || values.some(v => v.length !== cols)) throw new Error('The data does not fit the range.');
          if (!book.locked) throw new Error('Written without the lock.');
          const failure = book.failures.get(name);
          if (failure && failure.skip-- <= 0) {
            book.failures.delete(name);
            if (!failure.late) throw new Error(`Could not write to ${name}.`);
            book.pending = new Error(`Could not write to ${name}.`);
            return range;
          }
          // Like Sheets: a leading ' is dropped and means text, a leading = means formula.
          values.forEach((v, r) => {
            while (cells.length < row + r) cells.push([]);
            const line = cells[row - 1 + r];
            while (line.length < col - 1) line.push('');
            line.splice(col - 1, cols, ...v.map(x => typeof x === 'string' ? x.replace(/^=/, 'FORMULA =').replace(/^'/, '') : x));
          });
          return range;
        },
        setValue: value => range.setValues([[value]]),
        setNumberFormats: () => range,
      };
      return range;
    },
  };
  return sheet;
}

export function fakeScript({ key = 'right-key', headers = HEADERS, tabs = fakeBooth(), sales = [], maxRows = 1000 } = {}) {
  const cells = [['TITLE'], [], [...headers], ...sales];
  const book = { locked: false, failures: new Map(), pending: null };
  const all = { ...tabs, 'TEST SALES': cells };
  const sheets = Object.entries(all).map(([name, c]) => fakeSheet(name, c, maxRows, book));
  const spreadsheet = {
    getSheets: () => sheets,
    getSheetByName: name => sheets.find(sheet => sheet.getName() === name) ?? null,
    insertSheet(name, index) {
      if (spreadsheet.getSheetByName(name)) throw new Error(`There is already a tab called ${name}.`);
      all[name] = [];
      const sheet = fakeSheet(name, all[name], maxRows, book);
      sheets.splice(index, 0, sheet);
      return sheet;
    },
  };
  const flush = () => {
    const error = book.pending;
    book.pending = null;
    if (error) throw error;
  };
  const properties = new Map();
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush },
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => name === 'KEY' ? key : properties.get(name) ?? null, setProperty: (name, value) => properties.set(name, value) }) },
    LockService: { getScriptLock: () => ({ waitLock() { book.locked = true; }, releaseLock() { book.locked = false; } }) },
    ContentService: { MimeType: {}, createTextOutput: body => ({ setMimeType: () => body }) },
  });
  vm.runInContext(fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), context);
  const copy = value => JSON.parse(JSON.stringify(value));
  return {
    post: body => context.doPost({ postData: { contents: body } }),
    sales: () => copy(cells.slice(3)),
    tab: name => copy(all[name] ?? null),
    locked: () => book.locked,
    // A write to this tab fails (the next one, or after `skip` good ones), right away or (late) only at the next flush.
    failWrite: (name, { late = false, skip = 0 } = {}) => book.failures.set(name, { late, skip }),
  };
}
