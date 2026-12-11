// Test del backend con fogli simulati: node tests/backend.test.js
const assert = require('assert');

const { Sheet, SS, contesto, d, t } = require('./fake-sheets');

function turbo() {
  const imp = [];
  imp[3] = ['Sesso', 'M']; imp[4] = ['Anno', 1990]; imp[5] = ['Altezza', 180];
  imp[8] = ['Finestra', 28]; imp[9] = ['Pesate', 7]; imp[10] = ['Kcal kg', 7700]; imp[11] = ['Fattore', 1.15];
  imp[12] = ['Passo', 0.0005]; imp[13] = ['Kcal serie', 0.1]; imp[14] = ['Cambio', 5];
  imp[17] = ['Nutrition', 'NUT']; imp[18] = ['Gym', 'GYM']; imp[19] = ['Sync', ''];
  for (let i = 0; i < 20; i++) imp[i] = imp[i] || [];
  return new SS('Turboanalisi', {
    Misure: new Sheet('Misure', [['Data', 'Peso (kg)', 'Girovita (cm)', 'Passi', 'Note']], 400),
    Giorni: new Sheet('Giorni', [['Data', 'Kcal']], 3, 9), // 9 colonne come il foglio vero prima della creatina
    Impostazioni: new Sheet('Impostazioni', imp, 20),
  });
}

/** Le schede Giorni di Nutrition e della palestra, come le scrivono i loro script (colonne in un ordine qualsiasi). */
function fonti() {
  const nut = new SS('Nutrition', {
    Giorni: new Sheet('Giorni', [
      ['Data', 'Kcal', 'Proteine', 'Carboidrati', 'Lipidi', 'Stimato', 'Creatina (g)', 'Voci'],
      [d('2026-10-31'), 341, 12, 72, 1.2, '', 0, 1],
      [d('2026-11-28'), 1080, 35.5, 141.6, 36, '', 0, 2],
      [d('2026-11-29'), 800, 30, 80, 35, 'sì', 5, 2],
    ]),
  });
  const gym = new SS('Gym', {
    Giorni: new Sheet('Giorni', [
      ['Data', 'Allenamenti', 'Minuti', 'Serie', 'Volume (kg)'],
      [d('2026-10-15'), 1, 60, 2, 1000],
      [d('2026-11-30'), 1, 113, 2, 1275.2],
      [d('2026-12-01'), 1, 50, 2, 960],
    ]),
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

prova('sync: dieta dalla scheda Giorni di Nutrition, giorni stimati compresi', () => {
  const r = call({ action: 'sync' });
  assert.ok(r.ok, r.error);
  const g = Object.fromEntries(r.giorni.map(x => [x.data, x]));
  assert.strictEqual(g['2026-10-31'].kcal, 341);
  assert.strictEqual(g['2026-11-28'].kcal, 1080);
  assert.strictEqual(g['2026-11-28'].stimato, false);
  assert.strictEqual(g['2026-11-29'].stimato, true);
});

prova('sync: creatina da Nutrition nella nuova colonna J di Giorni (aggiunta se manca)', () => {
  const s = f.turbo.sheets.Giorni;
  assert.strictEqual(s.getMaxColumns(), 10);
  assert.strictEqual(s.data[0][9], 'Creatina (g)');
  const g = Object.fromEntries(ctx.bootstrap_(0).giorni.map(x => [x.data, x]));
  assert.strictEqual(g['2026-11-29'].creatina, 5);
  assert.strictEqual(g['2026-11-28'].creatina, 0);
  assert.strictEqual(g['2026-12-01'].creatina, 0, 'giorno con sola palestra');
});

prova('sync: palestra dalla scheda Giorni, colonne trovate per intestazione', () => {
  const g = Object.fromEntries(ctx.bootstrap_(0).giorni.map(x => [x.data, x]));
  assert.deepStrictEqual([g['2026-11-30'].minuti, g['2026-11-30'].serie, g['2026-11-30'].volume], [113, 2, 1275]);
  assert.deepStrictEqual([g['2026-10-15'].minuti, g['2026-10-15'].serie, g['2026-10-15'].volume], [60, 2, 1000]);
  assert.strictEqual(g['2026-11-29'].serie, 0, 'giorno con sola dieta');
});

prova('sync: Giorni ordinati, ultima sincronizzazione scritta', () => {
  const date = ctx.bootstrap_(0).giorni.map(x => x.data);
  assert.deepStrictEqual(date, date.slice().sort());
  assert.ok(f.turbo.sheets.Impostazioni.data[19][1] instanceof Date);
});

prova('sync ripetuto con meno giorni non lascia righe vecchie', () => {
  f.NUT.sheets.Giorni.data.splice(1, 1);
  f.GYM.sheets.Giorni.data.splice(1, 1);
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
  assert.strictEqual(b.impostazioni.sesso, 'M'); assert.strictEqual(b.impostazioni.kcalKg, 7700); assert.strictEqual(b.impostazioni.giroMin, 4);
  assert.strictEqual(b.impostazioni.kcalSerie, 0.1);
  assert.ok(b.misure.every(m => m.data >= '2026-11-29' || b.oggi > '2026-12-05'));
});

prova('valori come testo (date gg/mm/aaaa, virgole) letti come numeri', () => {
  const g = fonti();
  g.NUT.sheets.Giorni.data = [['Data', 'Kcal', 'Proteine', 'Carboidrati', 'Lipidi', 'Stimato'], ['29/11/2026', '2300,0', '86,3', '258,8', '102,2', 'SI']];
  g.GYM.sheets.Giorni.data = [['Data', 'Serie', 'Volume (kg)', 'Minuti'], ['01/12/2026', '1', '115,7', '199']];
  const r = contesto(Object.assign({ turbo: turbo() }, g)).handle_({ token: 'segreto', action: 'sync' });
  const x = Object.fromEntries(r.giorni.map(y => [y.data, y]));
  assert.strictEqual(x['2026-11-29'].kcal, 2300); assert.strictEqual(x['2026-11-29'].c, 258.8); assert.strictEqual(x['2026-11-29'].stimato, true);
  assert.deepStrictEqual([x['2026-12-01'].minuti, x['2026-12-01'].volume], [199, 116]);
  assert.strictEqual(x['2026-11-29'].creatina, 0, 'Nutrition senza colonna Creatina: nessun errore');
});

prova('fonte senza scheda Giorni o senza una colonna: errore chiaro, Giorni di Turboanalisi intatta', () => {
  const g = fonti();
  delete g.GYM.sheets.Giorni;
  const f4 = Object.assign({ turbo: turbo() }, g);
  const r = contesto(f4).handle_({ token: 'segreto', action: 'sync' });
  assert.strictEqual(r.ok, false); assert.ok(/manca la scheda Giorni/.test(r.error), r.error);
  const g2 = fonti();
  g2.NUT.sheets.Giorni.data[0][1] = 'Calorie';
  const r2 = contesto(Object.assign({ turbo: turbo() }, g2)).handle_({ token: 'segreto', action: 'sync' });
  assert.ok(/manca la colonna Kcal/.test(r2.error), r2.error);
});

prova('ID della fonte mancante: errore chiaro', () => {
  f.turbo.sheets.Impostazioni.data[17][1] = '';
  const r = call({ action: 'sync' });
  assert.strictEqual(r.ok, false); assert.ok(/ID del foglio/.test(r.error));
});

console.log(`\n${n} controlli superati`);
