// Turboanalisi - calcoli delle stime. Stesse regole della Dashboard del foglio:
// se ne cambi una, cambia anche l'altra (e il README).

const DAY = 86400000;
// Composizione corporea: sotto queste soglie (a settimana) il valore si considera fermo.
// Il girovita si misura con circa 1 cm di errore, quindi le variazioni piccole sono rumore.
export const SOGLIA_KG = 0.1;   // kg di grasso o di massa magra a settimana
export const SPAN_GIRO = 14;    // giorni minimi tra la prima e l'ultima misura di girovita
// Energia di un kg di tessuto: il grasso vale kcalKg (Impostazioni, 7.700); la massa magra è soprattutto acqua
// (muscolo, glicogeno e l'acqua trattenuta dalla creatina), quindi vale molto meno.
export const KCAL_MAGRA = 1000;
// Affidabilità del dispendio reale: sotto queste soglie l'app avvisa che la stima non è ancora affidabile.
export const SPAN_PESO = 21;     // giorni minimi coperti dalle pesate nella finestra
export const ADATTAMENTO = 28;   // giorni dopo l'inizio di creatina o allenamenti in cui acqua e glicogeno salgono
export const PAUSA = 21;         // giorni senza creatina o allenamenti dopo cui si considera una ripresa

const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
function giornoBreve(s) { const [, m, d] = s.split('-').map(Number); return `${d} ${MESI[m - 1]}`; }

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
 * misure: [{ data, peso, girovita, passi }], giorni: [{ data, kcal, minuti, serie, creatina }], imp: impostazioni dal foglio.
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
  // serie allenanti (senza riscaldamento) al giorno: misurano la palestra meglio della durata, che dipende dalle pause
  out.serieMedie = g.reduce((t, x) => t + (x.serie || 0), 0) / finestra;

  const kcalKg = imp.kcalKg || 7700;

  const anno = Number(ultimo.slice(0, 4));
  out.basale = imp.sesso && imp.annoNascita && imp.altezza && out.pesoCalcoli != null
    ? 10 * out.pesoCalcoli + 6.25 * imp.altezza - 5 * (anno - imp.annoNascita) + (String(imp.sesso).toUpperCase() === 'F' ? -161 : 5)
    : null;
  out.formula = out.basale != null
    ? out.basale * (imp.fattore || 1.15) + (out.passiMedi || 0) * (imp.kcalPasso || 0.0005) * out.pesoCalcoli
      + (imp.kcalSerie || 0.1) * out.pesoCalcoli * out.serieMedie
    : null;
  out.peso4 = out.trend != null ? out.trend + out.kgSettimana * 4 : null;
  out.peso8 = out.trend != null ? out.trend + out.kgSettimana * 8 : null;

  // Composizione corporea dal girovita: Relative Fat Mass (Woolcott e Bergman 2018),
  // % grasso = 64 (uomo) o 76 (donna) - 20 x altezza / girovita.
  const girovite = conGiro.filter(m => dentro(m.data));
  out.misureGiro = girovite.length;
  out.giroMin = imp.giroMin || 4;
  out.giroTrend = null; out.cmSettimana = null;
  const span = girovite.length ? dayNum(girovite[girovite.length - 1].data) - dayNum(girovite[0].data) : 0;
  if (girovite.length >= out.giroMin && span >= SPAN_GIRO) {
    const r = regression(girovite.map(m => dayNum(m.data)), girovite.map(m => m.girovita));
    if (r) { out.giroTrend = r.at(fine); out.cmSettimana = r.slope * 7; }
  }
  const giro = out.giroTrend != null ? out.giroTrend : out.ultimoGirovita;
  out.grassoPerc = imp.sesso && imp.altezza && giro
    ? (String(imp.sesso).toUpperCase() === 'F' ? 76 : 64) - 20 * imp.altezza / giro : null;
  out.massaGrassa = out.grassoPerc != null && out.pesoCalcoli != null ? out.pesoCalcoli * out.grassoPerc / 100 : null;
  out.massaMagra = out.massaGrassa != null ? out.pesoCalcoli - out.massaGrassa : null;
  // variazione settimanale: derivata di peso x %grasso rispetto a peso e girovita
  out.grassoSettimana = out.cmSettimana != null && out.kgSettimana != null && out.grassoPerc != null
    ? out.kgSettimana * out.grassoPerc / 100 + out.pesoCalcoli * 20 * imp.altezza / giro ** 2 / 100 * out.cmSettimana : null;
  out.magraSettimana = out.grassoSettimana != null ? out.kgSettimana - out.grassoSettimana : null;
  out.composizione = statoComposizione(out.grassoSettimana, out.magraSettimana);

  // Dispendio reale: kcal mangiate meno l'energia di quello che il corpo ha guadagnato o perso.
  // Con il girovita si separano grasso (kcalKg) e massa magra (KCAL_MAGRA): così l'acqua di creatina
  // e glicogeno non si scambia per grasso. Senza, tutto il peso vale kcalKg (come la Dashboard).
  out.metodo = null; out.reale = null;
  if (out.kcalMedie != null && out.kgSettimana != null) {
    out.metodo = out.grassoSettimana != null ? 'composizione' : 'peso';
    const kcalSett = out.metodo === 'composizione'
      ? out.grassoSettimana * kcalKg + out.magraSettimana * KCAL_MAGRA
      : out.kgSettimana * kcalKg;
    out.reale = out.kcalMedie - kcalSett / 7;
  }
  out.differenza = out.reale != null && out.formula != null ? out.reale - out.formula : null;
  out.bilancio = out.reale != null ? out.kcalMedie - out.reale : null;
  out.avvisi = avvisi(out, pesate, giorni.filter(x => x.data <= ultimo), fine);
  return out;
}

/** Inizio dell'ultimo periodo con `campo` > 0 (dopo almeno PAUSA giorni senza, o dall'inizio dei dati), oppure null. */
function ultimoInizio(giorni, campo) {
  const si = giorni.filter(x => (x[campo] || 0) > 0).map(x => x.data).sort();
  let inizio = null, prima = null;
  si.forEach(d => { if (prima == null || dayNum(d) - dayNum(prima) > PAUSA) inizio = d; prima = d; });
  return inizio;
}

/** Perché il dispendio reale non è ancora affidabile (lista vuota = affidabile). */
function avvisi(out, pesate, giorni, fine) {
  const a = [];
  if (out.reale == null) return a;
  const span = pesate.length ? dayNum(pesate[pesate.length - 1].data) - dayNum(pesate[0].data) + 1 : 0;
  if (span < SPAN_PESO) {
    a.push(`Le pesate coprono solo ${span} giorni: il peso oscilla di circa un chilo da un giorno all'altro, servono almeno ${SPAN_PESO / 7} settimane.`);
  }
  const acqua = out.metodo === 'peso' ? ', che dal solo peso sembrano grasso' : '';
  const cre = ultimoInizio(giorni, 'creatina');
  if (cre && fine - dayNum(cre) < ADATTAMENTO) {
    a.push(`Creatina dal ${giornoBreve(cre)}: nelle prime ${ADATTAMENTO / 7} settimane i muscoli trattengono 1–2 kg d'acqua${acqua}.`);
  }
  const all = ultimoInizio(giorni, 'serie');
  if (all && fine - dayNum(all) < ADATTAMENTO) {
    a.push(`Allenamenti dal ${giornoBreve(all)}: nelle prime ${ADATTAMENTO / 7} settimane i muscoli si riempiono di glicogeno e acqua${acqua}.`);
  }
  return a;
}

/** Etichetta da variazione settimanale di grasso e massa magra (kg). Stessa regola della Dashboard. */
export function statoComposizione(g, m) {
  if (g == null || m == null) return null;
  const su = x => x > SOGLIA_KG, giu = x => x < -SOGLIA_KG;
  if (giu(g)) return su(m) ? 'Ricomposizione' : giu(m) ? 'Perdi grasso e massa magra' : 'Perdi grasso';
  if (su(g)) return su(m) ? 'Aumenti massa magra e grasso' : giu(m) ? 'Aumenti grasso, perdi massa magra' : 'Aumenti grasso';
  return su(m) ? 'Aumenti massa magra' : giu(m) ? 'Perdi massa magra' : 'Stabile';
}

/** Media mobile semplice su `n` pesate (le ultime n fino a ciascuna), per la linea del grafico. */
export function mediaMobile(punti, n = 7) {
  return punti.map((p, i) => {
    const w = punti.slice(Math.max(0, i - n + 1), i + 1);
    return { data: p.data, v: mean(w.map(x => x.v)) };
  });
}
