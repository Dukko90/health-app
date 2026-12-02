// Le stime dell'app devono dare gli stessi numeri della Dashboard del foglio
// (provata il 2 dicembre 2026 con questi dati: 2.585 / 1.741 / 2.417 / +168 / -385 / 77,7 / 76,3).
import assert from 'assert';
import { stime } from '../stime.js';

const misure = [], giorni = [];
for (let i = 0; i < 20; i++) {
  const d = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
  misure.push({ data: d, peso: i % 2 === 0 ? 80 - 0.05 * i : null, girovita: i === 0 ? 90 : null, passi: 8000 });
  giorni.push({ data: d, kcal: 2200, minuti: i % 3 === 0 ? 60 : 0 });
}
const imp = { sesso: 'M', annoNascita: 1990, altezza: 180, finestra: 28, pesateMin: 7, kcalKg: 7700, fattore: 1.15, kcalPasso: 0.0005, met: 5 };
const s = stime(misure, giorni, imp);
const r = x => Math.round(x);
assert.strictEqual(s.fino, '2026-11-20');
assert.strictEqual(s.pesate, 10);
assert.strictEqual(Math.round(s.trend * 10) / 10, 79.1);
assert.strictEqual(Math.round(s.kgSettimana * 100) / 100, -0.35);
assert.strictEqual(s.minutiMedi, 15);
assert.strictEqual(r(s.reale), 2585);
assert.strictEqual(r(s.basale), 1741);
assert.strictEqual(r(s.formula), 2417);
assert.strictEqual(r(s.differenza), 168);
assert.strictEqual(r(s.bilancio), -385);
assert.ok(Math.abs(s.peso4 - 77.65) < 1e-6);
assert.ok(Math.abs(s.peso8 - 76.25) < 1e-6);
assert.strictEqual(s.ultimoGirovita, 90);

// il giorno in corso (dopo `fino`) non entra nelle statistiche
const conOggi = stime([...misure, { data: '2026-11-21', peso: 200, passi: 99999 }], [...giorni, { data: '2026-11-21', kcal: 9999, minuti: 600 }], imp, '2026-11-20');
assert.strictEqual(Math.round(conOggi.reale), 2585); assert.strictEqual(conOggi.ultimoPeso, s.ultimoPeso); assert.strictEqual(conOggi.minutiMedi, 15);
// poche pesate: niente tendenza né dispendio reale
const poche = stime(misure.slice(0, 6), giorni.slice(0, 6), imp);
assert.strictEqual(poche.trend, null); assert.strictEqual(poche.reale, null);
// senza profilo: niente basale
assert.strictEqual(stime(misure, giorni, { ...imp, sesso: '' }).formula, null);
// nessun dato
assert.deepStrictEqual(Object.keys(stime([], [], imp)), ['fino', 'finestra']);
console.log('stime: 19 controlli superati, uguali alla Dashboard');
