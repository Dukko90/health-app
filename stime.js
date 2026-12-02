// Turboanalisi - calcoli delle stime. Stesse regole della Dashboard del foglio:
// se ne cambi una, cambia anche l'altra (e il README).

const DAY = 86400000;

function dayNum(s) { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAY); }
function mean(a) { return a.length ? a.reduce((t, x) => t + x, 0) / a.length : null; }

/** Retta dei minimi quadrati: { slope, at(x) } oppure null con meno di 2 punti o x tutte uguali. */
export function regression(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { slope, at: x => my + slope * (x - mx) };
}

/**
 * Stime alla data `fino` (yyyy-MM-dd; vuota = ultimo giorno con dati, come la Dashboard).
 * misure: [{ data, peso, girovita, passi }], giorni: [{ data, kcal, minuti }], imp: impostazioni dal foglio.
 * La finestra comprende i giorni con data > fino - finestra (come ">"&(B2-B3) nel foglio).
 */
export function stime(misure, giorni, imp, fino = '') {
  const finestra = imp.finestra || 28;
  const ultimo = fino || [...misure.map(m => m.data), ...giorni.map(g => g.data)].sort().pop() || '';
  const out = { fino: ultimo, finestra };
  if (!ultimo) return out;
  const fine = dayNum(ultimo);
  const dentro = s => { const d = dayNum(s); return d > fine - finestra && d <= fine; };
  const passate = misure.filter(m => m.data <= ultimo);

  const conPeso = passate.filter(m => m.peso != null).sort((a, b) => (a.data < b.data ? -1 : 1));
  const conGiro = passate.filter(m => m.girovita != null).sort((a, b) => (a.data < b.data ? -1 : 1));
  out.ultimoPeso = conPeso.length ? conPeso[conPeso.length - 1].peso : null;
  out.ultimoGirovita = conGiro.length ? conGiro[conGiro.length - 1].girovita : null;
  out.passiMedi = mean(passate.filter(m => m.passi != null && dentro(m.data)).map(m => m.passi));

  const pesate = conPeso.filter(m => dentro(m.data));
  out.pesate = pesate.length;
  out.pesateMin = imp.pesateMin || 7;
  out.trend = null; out.kgSettimana = null;
  if (pesate.length >= out.pesateMin) {
    const r = regression(pesate.map(m => dayNum(m.data)), pesate.map(m => m.peso));
    if (r) { out.trend = r.at(fine); out.kgSettimana = r.slope * 7; }
  }
  out.pesoCalcoli = out.trend != null ? out.trend : out.ultimoPeso;

  const g = giorni.filter(x => dentro(x.data));
  out.kcalMedie = mean(g.filter(x => x.kcal > 0).map(x => x.kcal));
  out.giorniDieta = g.filter(x => x.kcal > 0).length;
  out.minutiMedi = g.reduce((t, x) => t + (x.minuti || 0), 0) / finestra;

  const kcalKg = imp.kcalKg || 7700;
  out.reale = out.kcalMedie != null && out.kgSettimana != null ? out.kcalMedie - out.kgSettimana / 7 * kcalKg : null;

  const anno = Number(ultimo.slice(0, 4));
  out.basale = imp.sesso && imp.annoNascita && imp.altezza && out.pesoCalcoli != null
    ? 10 * out.pesoCalcoli + 6.25 * imp.altezza - 5 * (anno - imp.annoNascita) + (String(imp.sesso).toUpperCase() === 'F' ? -161 : 5)
    : null;
  out.formula = out.basale != null
    ? out.basale * (imp.fattore || 1.15) + (out.passiMedi || 0) * (imp.kcalPasso || 0.0005) * out.pesoCalcoli
      + (imp.met || 5) * out.pesoCalcoli * out.minutiMedi / 60
    : null;
  out.differenza = out.reale != null && out.formula != null ? out.reale - out.formula : null;
  out.bilancio = out.reale != null ? out.kcalMedie - out.reale : null;
  out.peso4 = out.trend != null ? out.trend + out.kgSettimana * 4 : null;
  out.peso8 = out.trend != null ? out.trend + out.kgSettimana * 8 : null;
  return out;
}

/** Media mobile semplice su `n` pesate (le ultime n fino a ciascuna), per la linea del grafico. */
export function mediaMobile(punti, n = 7) {
  return punti.map((p, i) => {
    const w = punti.slice(Math.max(0, i - n + 1), i + 1);
    return { data: p.data, v: mean(w.map(x => x.v)) };
  });
}
