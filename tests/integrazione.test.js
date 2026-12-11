// Integrazione tra le tre app: gli script veri di Nutrition e della palestra scrivono le loro schede Giorni,
// lo script di Turboanalisi le legge con sync. Servono i repository accanto: ~/Projects/{nutrition-app,gym-app}.
// node tests/integrazione.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Sheet, SS, contesto, d } = require('./fake-sheets');

const NUT_DIR = path.join(__dirname, '../../nutrition-app/apps-script');
const GYM_DIR = path.join(__dirname, '../../gym-app/apps-script');
if (!fs.existsSync(NUT_DIR) || !fs.existsSync(GYM_DIR)) {
  console.log('salto: mancano i repository nutrition-app e gym-app accanto a questo');
  process.exit(0);
}

const LOG = ['Data', 'Ora', 'Sessione', 'Giorno', 'Esercizio', 'Serie n°', 'Carico (kg)', 'Rip', 'Tipo', 'Cedimento', 'Note',
  'ID', 'Ordine', 'Monolaterale', 'Peso corporeo (kg)', 'e1RM (kg)', 'Volume (kg)'];
const impNut = Array.from({ length: 20 }, () => []);
impNut[8][1] = 'Pasto 1';
const NUT = new SS('Nutrition Panel 2.0', {
  Diario: new Sheet('Diario', [['Data', 'Ora', 'Pasto', 'Alimento', 'Quantità', 'Unità', 'Kcal', 'P', 'C', 'L', 'I', 'S', 'ID', 'Ordine']], 60),
  Alimenti: new Sheet('Alimenti', [['Alimento'], ['Riso', 100, 'g', 350, 7, 77, 0.6, 0.4, 0.2, 'Cereali'], ['Stima cena', 1, 'porz', 700, 40, 60, 30, 0, 0, 'Stime']]),
  Ricette: new Sheet('Ricette', [['Ricetta']]),
  Ingredienti: new Sheet('Ingredienti', [['Ricetta']]),
  Impostazioni: new Sheet('Impostazioni', impNut, 40),
}, 'Europe/Rome', 'NUT');
const impGym = [['Impostazione', 'Valore', '', 'Programma', '', '', 'Giorni', '', 'Codice', 'Gruppo', '', 'Attrezzo', 'Passo']];
impGym.push(['Programma attivo', 'A', '', 'A', '', '', 'Push', '', 'P', 'Petto', '', 'Bilanciere', 2.5]);
impGym.push(['Recupero', 120, '', '', '', '', '', '', '', '', '', 'Manubri', 2]);
impGym.push(['Turboanalisi', 'TURBO_ID_FINTO_1234567890123456']);
const GYM = new SS('Scheda allenamento 2.0', {
  Programma: new Sheet('Programma', [['Programma']]),
  Esercizi: new Sheet('Esercizi', [['Esercizio', 'Gruppo', '', 'Attrezzo'], ['Panca', 'P', '', 'Bilanciere'], ['Curl', 'P', '', 'Manubri']]),
  Log: new Sheet('Log', [LOG], 100),
  Sessioni: new Sheet('Sessioni', [['ID', 'Data', 'Programma', 'Giorno', 'Inizio', 'Fine', 'Note']]),
  Impostazioni: new Sheet('Impostazioni', impGym, 10),
}, 'Europe/Rome', 'GYM');
const impT = Array.from({ length: 20 }, () => []);
Object.assign(impT, { 3: ['Sesso', 'M'], 4: ['Anno', 1998], 5: ['Altezza', 178], 8: ['F', 28], 9: ['P', 7], 10: ['K', 7700], 11: ['F', 1.15],
  12: ['P', 0.0005], 13: ['S', 0.1], 14: ['C', 5], 15: ['G', 4], 17: ['N', 'NUT'], 18: ['G', 'GYM'], 19: ['S', ''] });
const TURBO = new SS('Turboanalisi', {
  Misure: new Sheet('Misure', [['Data', 'Peso (kg)'], [d('2026-12-01'), 80]], 50),
  Giorni: new Sheet('Giorni', [['Data']], 50),
  Impostazioni: new Sheet('Impostazioni', impT, 20),
}, 'Europe/Rome', 'TURBO_ID_FINTO_1234567890123456');
const fogli = { NUT, GYM, TURBO_ID_FINTO_1234567890123456: TURBO };

const nut = contesto(fogli, { attivo: 'NUT', dir: NUT_DIR });
const gym = contesto(fogli, { attivo: 'GYM', dir: GYM_DIR });
const turbo = contesto(fogli, { attivo: 'TURBO_ID_FINTO_1234567890123456' });
const call = (c, req) => { const r = c.handle_(Object.assign({ token: 'segreto' }, req)); return r && r.s ? JSON.parse(r.s) : r; };

let n = 0;
const prova = (nome, fn) => { fn(); n++; console.log('ok  ' + nome); };

prova('Nutrition e palestra scrivono le loro schede Giorni dall\'app', () => {
  assert.ok(call(nut, { action: 'add', entries: [
    { id: 'a', date: '2026-12-09', pasto: 'Pasto 1', alimento: 'Riso', quantita: 200 },
    { id: 'b', date: '2026-12-10', pasto: 'Pasto 1', alimento: 'Stima cena', quantita: 1 },
  ] }).ok);
  assert.ok(call(gym, { action: 'addSets', sets: [
    { id: 's1', sessione: 'x', data: '2026-12-10', ora: '18:00', giorno: 'Push', esercizio: 'Panca', n: 1, carico: 80, rip: 6 },
    { id: 's2', sessione: 'x', data: '2026-12-10', ora: '18:10', giorno: 'Push', esercizio: 'Curl', n: 1, carico: 10, rip: 10 },
    { id: 's3', sessione: 'x', data: '2026-12-10', ora: '17:55', giorno: 'Push', esercizio: 'Panca', n: 0, carico: 40, rip: 10, tipo: 'riscaldamento' },
  ] }).ok);
  assert.ok(NUT.getSheetByName('Giorni') && GYM.getSheetByName('Giorni'));
});

prova('Turboanalisi le legge: kcal, stimati, serie senza riscaldamento, volume con i manubri doppi', () => {
  const r = call(turbo, { action: 'sync' });
  assert.ok(r.ok, r.error);
  const g = Object.fromEntries(r.giorni.map(x => [x.data, x]));
  assert.deepStrictEqual([g['2026-12-09'].kcal, g['2026-12-09'].stimato], [700, false]);
  assert.deepStrictEqual([g['2026-12-10'].kcal, g['2026-12-10'].stimato], [700, true]);
  assert.deepStrictEqual([g['2026-12-10'].serie, g['2026-12-10'].volume, g['2026-12-10'].minuti], [2, 680, 15]);
});

prova('una modifica in un\'app arriva a Turboanalisi al sync successivo', () => {
  call(nut, { action: 'update', id: 'a', quantita: 100 });
  call(gym, { action: 'deleteSet', id: 's2' });
  const g = Object.fromEntries(call(turbo, { action: 'sync' }).giorni.map(x => [x.data, x]));
  assert.strictEqual(g['2026-12-09'].kcal, 350);
  assert.deepStrictEqual([g['2026-12-10'].serie, g['2026-12-10'].volume], [1, 480]);
});

prova('la palestra legge il peso corporeo da Turboanalisi', () => {
  const b = call(gym, { action: 'bootstrap' });
  assert.deepStrictEqual(b.pesoCorporeo, { kg: 80, data: '2026-12-01' });
});

console.log(`\n${n} controlli superati`);
