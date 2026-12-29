import FormulaParser from 'fast-formula-parser';
import SSF from 'ssf';

const { FormulaError } = FormulaParser;
const isFormula = (v) => typeof v === 'string' && v.length > 1 && v.startsWith('=');

export function columnName(col) {
  let name = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Returns value(sheetName, row, col), which works out formulas the way Excel does. Rows and columns start at 0. */
export function calculator(sheets) {
  const byName = new Map(sheets.map((s) => [s.name.toLowerCase(), { ...s, width: s.cells.reduce((w, r) => Math.max(w, r.length), 0) }]));
  const done = new Map();
  const keyOf = (sheet, row, col) => `${sheet.name}\n${row}\n${col}`;
  const known = (name, row, col) => {
    const sheet = byName.get(name.toLowerCase());
    if (!sheet) return FormulaError.REF;
    const raw = sheet.cells[row]?.[col]?.[0] ?? null;
    return isFormula(raw) ? done.get(keyOf(sheet, row, col)) ?? FormulaError.NAME : raw;
  };
  const each = ({ sheet, from, to }, visit) => { // a range such as C:C ends where the sheet ends
    const found = byName.get(sheet.toLowerCase());
    const lastRow = Math.max(from.row, Math.min(to.row, found?.cells.length || 0));
    const lastCol = Math.max(from.col, Math.min(to.col, found?.width || 0));
    return Array.from({ length: lastRow - from.row + 1 }, (_r, r) => Array.from({ length: lastCol - from.col + 1 },
      (_c, c) => visit(sheet, from.row + r - 1, from.col + c - 1)));
  };
  // The parser cannot start a second formula inside the first, so the cells a formula needs are worked out before it.
  const needs = new FormulaParser.DepParser();
  const parser = new FormulaParser({
    onCell: ({ sheet, row, col }) => known(sheet, row - 1, col - 1),
    onRange: (range) => each(range, known),
  });
  const value = (name, row, col) => {
    const sheet = byName.get(name.toLowerCase());
    const raw = sheet?.cells[row]?.[col]?.[0];
    if (!isFormula(raw)) return known(name, row, col);
    const key = keyOf(sheet, row, col);
    if (!done.has(key)) {
      done.set(key, new FormulaError('#CIRC!')); // what a formula that needs itself finds
      const place = { sheet: sheet.name, row: row + 1, col: col + 1 };
      try {
        needs.parse(raw.slice(1), place).forEach((n) => (n.from ? each(n, value) : value(n.sheet, n.row - 1, n.col - 1)));
        done.set(key, parser.parse(raw.slice(1), place));
      } catch (e) {
        done.set(key, e instanceof FormulaError && e.error !== '#ERROR!' ? e : FormulaError.NAME);
      }
    }
    return done.get(key);
  };
  return value;
}

/** The text a cell shows. */
export function display(value, format = 'General') {
  if (value === null || value === undefined) return '';
  if (value instanceof FormulaError) return value.error;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'object') return '#VALUE!';
  try { return SSF.format(format, value); } catch { return String(value); }
}

/** The text a user edits. */
export function editable(value, format = 'General') {
  if (typeof value === 'number' && SSF.is_date(format)) return SSF.format(/h/i.test(format) ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd', value);
  if (typeof value === 'number' && format.includes('%')) return `${Number((value * 100).toPrecision(15))}%`;
  return value === null || value === undefined ? '' : typeof value === 'boolean' ? display(value) : String(value);
}

/** Turns typed text into the number, date, true/false or text that Excel would store. */
export function parse(typed, format = 'General') {
  const text = typed.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''); // eslint-disable-line no-control-regex -- Excel files cannot hold these
  const t = text.trim();
  if (!t) return null;
  if (format === '@') return text;
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  const number = t.match(/^(-?)[$€£₹]?((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)(%?)$/);
  // Codes such as 007 and very long ids stay text.
  if (number && !/^0\d/.test(number[2]) && number[2].replace(/\D/g, '').length <= 15) {
    const n = Number(number[1] + number[2].replace(/,/g, ''));
    return number[3] || (format.includes('%') && !/[$€£₹]/.test(t)) ? Number((n / 100).toPrecision(15)) : n;
  }
  const day = SSF.is_date(format) && t.match(/^(\d{4})-(\d\d?)-(\d\d?)(?: (\d\d?):(\d\d)(?::(\d\d))?)?$/);
  if (day) {
    const [y, m, d, h = 0, min = 0, s = 0] = day.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
    const at = new Date(Date.UTC(y, m - 1, d));
    if (at.getUTCMonth() === m - 1 && at.getUTCDate() === d) return at.getTime() / 86400000 + 25569 + (h * 3600 + min * 60 + s) / 86400;
  }
  return text;
}
