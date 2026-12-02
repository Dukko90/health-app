// Test del backend con fogli simulati: node tests/backend.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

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

function turbo() {
  const imp = [];
  imp[3] = ['Sesso', 'M']; imp[4] = ['Anno', 1990]; imp[5] = ['Altezza', 180];
  imp[8] = ['Finestra', 28]; imp[9] = ['Pesate', 7]; imp[10] = ['Kcal kg', 7700]; imp[11] = ['Fattore', 1.15];
  imp[12] = ['Passo', 0.0005]; imp[13] = ['MET', 5]; imp[14] = ['Cambio', 5];
  imp[17] = ['Nutrition', 'NUT']; imp[18] = ['Gym', 'GYM']; imp[19] = ['Sync', ''];
  for (let i = 0; i < 20; i++) imp[i] = imp[i] || [];
  return new SS('Turboanalisi', {
    Misure: new Sheet('Misure', [['Data', 'Peso (kg)', 'Girovita (cm)', 'Passi', 'Note']], 400),
    Giorni: new Sheet('Giorni', [['Data', 'Kcal']], 3),
    Impostazioni: new Sheet('Impostazioni', imp, 20),
  });
}

function fonti() {
  const nutImp = [];
  for (let i = 0; i < 3; i++) nutImp.push([]);
  const r = []; r[13] = d('2026-11-28'); r[14] = 'no'; nutImp.push(r); // 28/11 segnato a mano: non stimato
  const nut = new SS('Nutrition', {
    Diario: new Sheet('Diario', [
      ['Data'],
      [d('2026-11-28'), '', 'Pasto 1', 'Riso', 80, 'g', 280, 5.5, 61.6, 1],
      [d('2026-11-28'), '', 'Pasto 1', 'Stima pasto fuori', 1, 'porz', 800, 30, 80, 35],
      [d('2026-11-29'), '', 'Pasto 1', 'Stima pasto fuori', 1, 'porz', 800, 30, 80, 35],
      [d('2026-11-29'), '', 'Stabili', 'Creatina', 5, 'g', 0, 0, 0, 0],
      ['', '', '', '', '', '', '', '', '', ''],
    ]),
    Archivio: new Sheet('Archivio', [['Data'], [d('2026-10-31'), '', 'Pasto 1', 'Pasta', 100, 'g', 341, 12, 72, 1.2]]),
    Alimenti: new Sheet('Alimenti', [['Alimento'], ['Stima pasto fuori', 1, 'porz', 800, 30, 80, 35, 0, 0, 'Stime'], ['Riso', 100, 'g', 350, 7, 77, 0.6, 0, 0, 'Cereali']]),
    Impostazioni: new Sheet('Impostazioni', nutImp),
  });
  const gym = new SS('Gym', {
    Sessioni: new Sheet('Sessioni', [
      ['ID'],
      ['s1', d('2026-11-30'), 'A', 'Pull 1', t('11:21'), t('13:14')],
      ['s2', d('2026-12-01'), 'A', 'Push 1', t('09:50'), ''], // senza fine: si usa l'ultima serie
    ]),
    Log: new Sheet('Log', [
      ['Data'],
      [d('2026-11-30'), t('11:21'), 's1', 'Pull 1', 'Trazioni', 1, 0, 12, 'normale'],
      [d('2026-11-30'), t('11:31'), 's1', 'Pull 1', 'Flye', 1, 20, 10, 'normale'],
      [d('2026-11-30'), t('11:35'), 's1', 'Pull 1', 'Flye', 0, 10, 10, 'riscaldamento'],
      [d('2026-12-01'), t('09:55'), 's2', 'Push 1', 'Panca', 1, 60, 8, 'normale'],
      [d('2026-12-01'), t('10:40'), 's2', 'Push 1', 'Panca', 2, 60, 8, 'drop'],
    ]),
    Archivio: new Sheet('Archivio', [['Data'], [d('2026-10-15'), t('18:00'), 's0', 'Leg', 'Squat', 1, 100, 5, 'normale'], [d('2026-10-15'), t('19:00'), 's0', 'Leg', 'Squat', 2, 100, 5, 'normale']]),
  });
  return { NUT: nut, GYM: gym };
}

let n = 0;
const prova = (nome, fn) => { fn(); n++; console.log('ok  ' + nome); };

const f = Object.assign({ turbo: turbo() }, fonti());
const ctx = contesto(f);
const call = req => ctx.handle_(Object.assign({ token: 'segreto' }, req));
const misure = () => f.turbo.sheets.Misure.data.slice(1).filter(r => r.some(v => v !== '' && v !== undefined));

prova('token sbagliato: errore da riprovare, nessuna scrittura', () => {
  const r = ctx.handle_({ token: 'no', action: 'setMisura', date: '2026-12-01', peso: 80 });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.retry, true); assert.strictEqual(misure().length, 0);
});

prova('setMisura aggiunge una riga e accetta la virgola', () => {
  const r = call({ action: 'setMisura', date: '2026-12-01', peso: '80,4', rev: 3 });
  assert.ok(r.ok, r.error); assert.strictEqual(r.rev, 3);
  assert.strictEqual(misure().length, 1); assert.strictEqual(misure()[0][1], 80.4); assert.strictEqual(misure()[0][2], '');
});

prova('stessa misura inviata due volte (coda offline): nessun doppione', () => {
  call({ action: 'setMisura', date: '2026-12-01', peso: 80.4 });
  assert.strictEqual(misure().length, 1);
});

prova('un campo assente resta, uno nuovo si aggiunge', () => {
  call({ action: 'setMisura', date: '2026-12-01', passi: 9123.6 });
  assert.deepStrictEqual(misure()[0].slice(1, 4), [80.4, '', 9124]);
});

prova('misura dimenticata di un giorno precedente va in ordine di data', () => {
  call({ action: 'setMisura', date: '2026-12-03', peso: 80 });
  call({ action: 'setMisura', date: '2026-11-30', girovita: 88 });
  const date = misure().map(r => ctx.cellDate_(r[0]));
  assert.deepStrictEqual(date, ['2026-11-30', '2026-12-01', '2026-12-03']);
});

prova('valore fuori intervallo rifiutato senza toccare il foglio', () => {
  const r = call({ action: 'setMisura', date: '2026-12-01', peso: 8000 });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.retry, false); assert.strictEqual(misure()[1][1], 80.4);
});

prova('nota che sembra una formula diventa testo', () => {
  call({ action: 'setMisura', date: '2026-12-03', note: '=HYPERLINK("x")' });
  assert.strictEqual(misure()[2][4], '\'=HYPERLINK("x")');
});

prova('svuotare tutti i campi elimina la riga', () => {
  const r = call({ action: 'setMisura', date: '2026-11-30', girovita: null });
  assert.strictEqual(r.eliminata, true); assert.strictEqual(misure().length, 2);
});

prova('data non valida rifiutata', () => {
  assert.strictEqual(call({ action: 'setMisura', date: '31/12', peso: 80 }).ok, false);
});

prova('sync: dieta da Diario + Archivio, giorni stimati automatici e a mano', () => {
  const r = call({ action: 'sync' });
  assert.ok(r.ok, r.error);
  const g = Object.fromEntries(r.giorni.map(x => [x.data, x]));
  assert.strictEqual(g['2026-10-31'].kcal, 341);
  assert.strictEqual(g['2026-11-28'].kcal, 1080);
  assert.strictEqual(g['2026-11-28'].stimato, false, 'segnato "no" a mano vince');
  assert.strictEqual(g['2026-11-29'].stimato, true, 'voce di categoria Stime');
  assert.strictEqual(g['2026-11-29'].kcal, 800);
});

prova('sync: palestra senza riscaldamento, durata da Sessioni o dalle serie', () => {
  const g = Object.fromEntries(ctx.bootstrap_(0).giorni.map(x => [x.data, x]));
  assert.deepStrictEqual([g['2026-11-30'].minuti, g['2026-11-30'].serie, g['2026-11-30'].volume], [113, 2, 200]);
  assert.deepStrictEqual([g['2026-12-01'].minuti, g['2026-12-01'].serie, g['2026-12-01'].volume], [50, 2, 960]);
  assert.deepStrictEqual([g['2026-10-15'].minuti, g['2026-10-15'].serie, g['2026-10-15'].volume], [60, 2, 1000], 'sessione archiviata');
});

prova('sync: Giorni ordinati, scheda allargata se serve, ultima sincronizzazione scritta', () => {
  const date = ctx.bootstrap_(0).giorni.map(x => x.data);
  assert.deepStrictEqual(date, date.slice().sort());
  assert.ok(f.turbo.sheets.Impostazioni.data[19][1] instanceof Date);
});

prova('sync ripetuto con meno giorni non lascia righe vecchie', () => {
  f.NUT.sheets.Archivio.data = [['Data']];
  f.GYM.sheets.Archivio.data = [['Data']];
  const r = call({ action: 'sync' });
  assert.ok(!r.giorni.some(x => x.data < '2026-11-01'));
  assert.strictEqual(f.turbo.sheets.Giorni.getLastRow() - 1, r.giorni.length);
});

prova('le fonti non vengono mai modificate', () => {
  const prima = JSON.stringify(fonti());
  const g = fonti();
  const f2 = Object.assign({ turbo: turbo() }, g);
  contesto(f2).handle_({ token: 'segreto', action: 'sync' });
  assert.strictEqual(JSON.stringify(g), prima);
});

prova('bootstrap: impostazioni lette e limite di giorni', () => {
  const b = call({ action: 'bootstrap', days: 3 });
  assert.strictEqual(b.impostazioni.sesso, 'M'); assert.strictEqual(b.impostazioni.kcalKg, 7700);
  assert.ok(b.misure.every(m => m.data >= '2026-11-29' || b.oggi > '2026-12-05'));
});

prova('valori come testo (date gg/mm/aaaa, virgole, orari "HH:mm") letti come numeri', () => {
  const g = fonti();
  g.NUT.sheets.Diario.data = [['Data'], ['29/11/2026', '', 'Colazione', 'Cenone', '2300', 'kcal', '2300,0', '86,3', '258,8', '102,2']];
  g.GYM.sheets.Sessioni.data = [['ID'], ['s9', '01/12/2026', 'A', 'Push 1', '09:50', '13:09']];
  g.GYM.sheets.Log.data = [['Data'], ['01/12/2026', '10:57', 's9', 'Push 1', 'Cable', '1', '8,9', '13', 'normale']];
  g.GYM.sheets.Archivio.data = [['Data']]; g.NUT.sheets.Archivio.data = [['Data']];
  const f3 = Object.assign({ turbo: turbo() }, g);
  const r = contesto(f3).handle_({ token: 'segreto', action: 'sync' });
  const x = Object.fromEntries(r.giorni.map(y => [y.data, y]));
  assert.strictEqual(x['2026-11-29'].kcal, 2300); assert.strictEqual(x['2026-11-29'].c, 258.8);
  assert.deepStrictEqual([x['2026-12-01'].minuti, x['2026-12-01'].volume], [199, 116]);
});

prova('ID della fonte mancante: errore chiaro', () => {
  f.turbo.sheets.Impostazioni.data[17][1] = '';
  const r = call({ action: 'sync' });
  assert.strictEqual(r.ok, false); assert.ok(/ID del foglio/.test(r.error));
});

console.log(`\n${n} controlli superati`);
