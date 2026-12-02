// Finti fogli Google e servizi Apps Script per provare Code.gs in Node.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- finto foglio Google ---------- */
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j];
        row.push(v === undefined ? '' : v);
      }
      out.push(row);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    vals.forEach((row, i) => row.forEach((v, j) => {
      const ri = this.r - 1 + i;
      while (this.sh.data.length <= ri) this.sh.data.push([]);
      this.sh.data[ri][this.c - 1 + j] = v;
    }));
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  clearContent() { return this.setValues(Array.from({ length: this.nr }, () => Array(this.nc).fill(''))); }
}
class Sheet {
  constructor(name, data, maxRows = 1000) { this.name = name; this.data = data.map(r => r.slice()); this.maxRows = maxRows; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some(v => v !== '' && v !== undefined)) return i + 1;
    return 0;
  }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return 26; }
  getRange(r, c, nr = 1, nc = 1) {
    if (r + nr - 1 > this.maxRows) throw new Error('fuori griglia');
    return new Range(this, r, c, nr, nc);
  }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  insertRowBefore(r) { this.data.splice(r - 1, 0, []); this.maxRows++; }
  insertRowsAfter(r, n) { this.maxRows += n; }
}
class SS {
  constructor(name, sheets, tz = 'Europe/Rome') { this.name = name; this.sheets = sheets; this.tz = tz; }
  getSheetByName(n) { return this.sheets[n] || null; }
  getName() { return this.name; }
  getSpreadsheetTimeZone() { return this.tz; }
}
const pad = n => ('0' + n).slice(-2);
const d = s => { const [y, m, g] = s.split('-').map(Number); return new Date(y, m - 1, g); };
const t = hhmm => { const [h, m] = hhmm.split(':').map(Number); return new Date(1899, 11, 30, h, m); };

function contesto(fogli) {
  const props = { TOKEN: 'segreto' };
  const ctx = {
    console, Date, JSON, Object, Array, Math, Number, String, RegExp, Error,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => fogli.turbo,
      openById: id => { if (!fogli[id]) throw new Error('non trovato'); return fogli[id]; },
      flush() {},
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Utilities: {
      formatDate(date, tz, fmt) {
        const y = date.getFullYear(), m = pad(date.getMonth() + 1), g = pad(date.getDate());
        const H = pad(date.getHours()), Mi = pad(date.getMinutes());
        return fmt.replace('yyyy', y).replace('MM', m).replace('dd', g).replace('HH', H).replace('mm', Mi).replace(/'/g, '');
      },
      getUuid: () => 'x',
    },
    Logger: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  return ctx;
}

module.exports = { Range, Sheet, SS, contesto, d, t };
