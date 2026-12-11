// Le stime dell'app devono dare gli stessi numeri della Dashboard del foglio
// (provata il 2 dicembre 2026 con questi dati: 2.585 / 1.741 / 2.417 / +168 / -385 / 77,7 / 76,3;
// dal 3 dicembre la palestra si conta a serie: formula 2.357, differenza +228).
import assert from 'assert';
import { stime, statoComposizione } from '../stime.js';

const misure = [], giorni = [];
for (let i = 0; i < 20; i++) {
  const d = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
  misure.push({ data: d, peso: i % 2 === 0 ? 80 - 0.05 * i : null, girovita: i === 0 ? 90 : null, passi: 8000 });
  giorni.push({ data: d, kcal: 2200, minuti: i % 3 === 0 ? 60 : 0, serie: i % 3 === 0 ? 20 : 0 });
}
const imp = { sesso: 'M', annoNascita: 1990, altezza: 180, finestra: 28, pesateMin: 7, kcalKg: 7700, fattore: 1.15, kcalPasso: 0.0005, kcalSerie: 0.1 };
const s = stime(misure, giorni, imp);
const r = x => Math.round(x);
assert.strictEqual(s.fino, '2026-11-20');
assert.strictEqual(s.pesate, 10);
assert.strictEqual(Math.round(s.trend * 10) / 10, 79.1);
assert.strictEqual(Math.round(s.kgSettimana * 100) / 100, -0.35);
assert.strictEqual(s.minutiMedi, 15);
assert.strictEqual(s.serieMedie, 5);
assert.strictEqual(r(s.reale), 2585);
assert.strictEqual(r(s.basale), 1741);
assert.strictEqual(r(s.formula), 2357);
assert.strictEqual(r(s.differenza), 228);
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

// composizione corporea dal girovita (Dashboard righe 28-36, provata su una copia del foglio:
// 5 misure / 88,1 cm / -0,70 cm a sett. / 23,14% / 18,29 kg / 60,76 kg / -0,338 / -0,012 / Perdi grasso)
const mg = misure.map((m, i) => ({ ...m, girovita: i % 4 === 0 ? 90 - 0.1 * i : null }));
const c = stime(mg, giorni, imp);
const r3 = x => Math.round(x * 1000) / 1000;
assert.strictEqual(c.misureGiro, 5);
assert.strictEqual(r3(c.giroTrend), 88.1);
assert.strictEqual(r3(c.cmSettimana), -0.7);
assert.strictEqual(r3(c.grassoPerc), 23.137);
assert.strictEqual(r3(c.massaGrassa), 18.29);
assert.strictEqual(r3(c.massaMagra), 60.76);
assert.strictEqual(r3(c.grassoSettimana), -0.338);
assert.strictEqual(r3(c.magraSettimana), -0.012);
assert.strictEqual(c.composizione, 'Perdi grasso');
// con il girovita il dispendio reale separa grasso (7.700 kcal/kg) e massa magra (1.000 kcal/kg):
// 2200 - (-0,338 x 7700 + -0,012 x 1000) / 7 = 2.573 (Dashboard B17)
assert.strictEqual(s.metodo, 'peso');
assert.strictEqual(c.metodo, 'composizione');
assert.strictEqual(r(c.reale), 2573);
assert.strictEqual(r(c.bilancio), -373);
assert.strictEqual(r(c.differenza), 216);
// avvisi di stima non affidabile: pesate su 19 giorni, allenamenti iniziati da meno di 4 settimane
assert.strictEqual(c.avvisi.length, 2);
assert.ok(/coprono solo 19 giorni/.test(c.avvisi[0]));
assert.ok(/Allenamenti dal 1 nov/.test(c.avvisi[1]) && !/sembrano grasso/.test(c.avvisi[1]));
assert.ok(/sembrano grasso/.test(s.avvisi[1]), 'senza girovita l\'acqua si scambia per grasso');
assert.deepStrictEqual(poche.avvisi, []);
{
  // 60 giorni: pesate e allenamenti da tanto, creatina iniziata 10 giorni fa (dopo una pausa di un mese)
  const m2 = [], g2 = [];
  for (let i = 0; i < 60; i++) {
    const d = new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
    m2.push({ data: d, peso: 80, girovita: null, passi: 8000 });
    g2.push({ data: d, kcal: 2200, serie: i % 2 ? 15 : 0, creatina: i < 10 || i >= 50 ? 5 : 0 });
  }
  const a = stime(m2, g2, imp).avvisi;
  assert.strictEqual(a.length, 1);
  assert.ok(/^Creatina dal 21 ott/.test(a[0]), a[0]);
  // creatina da più di 4 settimane senza pause: nessun avviso
  assert.deepStrictEqual(stime(m2, g2.map(x => ({ ...x, creatina: 5 })), imp).avvisi, []);
}
// misure di girovita su meno di 14 giorni: percentuale sì, direzione no
const corte = stime(misure.map((m, i) => ({ ...m, girovita: i >= 10 && i % 3 === 0 ? 89 : null })), giorni, imp);
assert.strictEqual(corte.cmSettimana, null); assert.strictEqual(corte.composizione, null); assert.ok(corte.grassoPerc > 0);
// le etichette
assert.strictEqual(statoComposizione(-0.3, 0.2), 'Ricomposizione');
assert.strictEqual(statoComposizione(-0.3, -0.3), 'Perdi grasso e massa magra');
assert.strictEqual(statoComposizione(0.05, 0.2), 'Aumenti massa magra');
assert.strictEqual(statoComposizione(0.2, 0.2), 'Aumenti massa magra e grasso');
assert.strictEqual(statoComposizione(0.05, -0.05), 'Stabile');
console.log('stime: ' + (46 + 3) + ' controlli superati, uguali alla Dashboard');
