/**
 * Turboanalisi - backend Apps Script.
 *
 * Va incollato nell'editor Apps Script del foglio "Turboanalisi"
 * (Estensioni > Apps Script) e pubblicato come applicazione web.
 * Tutte le richieste devono contenere il token salvato nelle proprietà
 * dello script (vedi setup()).
 * Token, richieste, lock, backup e scrittura della scheda Giorni stanno in Comune.gs,
 * il file comune alle tre app: nel progetto Apps Script vanno caricati tutti e due.
 *
 * Il foglio ha quattro schede:
 * - Misure: peso, girovita e passi, una riga al giorno, scritte dall'app;
 * - Giorni: kcal, macro e palestra di ogni giorno, ricopiati con sincronizza() dalle schede Giorni
 *   di Nutrition Panel e della Scheda allenamento (i due fogli di origine si leggono soltanto);
 * - Dashboard: formule sulle due schede sopra;
 * - Impostazioni: profilo, parametri di calcolo, ID dei fogli di origine.
 */

const SH = {
  MISURE: 'Misure',
  GIORNI: 'Giorni',
  IMPOSTAZIONI: 'Impostazioni',
};
const TZ = 'Europe/Rome';

// Misure: A Data, B Peso (kg), C Girovita (cm), D Passi, E Note
const M = { DATA: 0, PESO: 1, GIRO: 2, PASSI: 3, NOTE: 4 };
const M_COLS = 5;
// Giorni: A Data, B Kcal, C Proteine, D Carboidrati, E Lipidi, F Dieta stimata, G Allenamento (min), H Serie, I Volume (kg),
// J Creatina (g) (aggiunta a dicembre 2026: se manca la crea sync_)
const G_COLS = 10;
const G_CREATINA = 'Creatina (g)';

// Impostazioni: valori in colonna B
const IMP = {
  SESSO: 4, ANNO: 5, ALTEZZA: 6,
  FINESTRA: 9, PESATE_MIN: 10, KCAL_KG: 11, FATTORE: 12, KCAL_PASSO: 13, KCAL_SERIE: 14, CAMBIO_GIORNO: 15, GIRO_MIN: 16,
  ID_NUTRITION: 18, ID_GYM: 19, ULTIMA_SYNC: 20,
};

// Fogli di origine: Nutrition Panel e Scheda allenamento tengono ciascuno una scheda Giorni (una riga per giorno)
// con le loro regole già applicate (giorni stimati, riscaldamento, volume, giorno che cambia alle 5).
// Qui si legge solo quella, cercando le colonne per intestazione.
const FONTI = {
  dieta: { riga: IMP.ID_NUTRITION, app: 'Nutrition', colonne: { kcal: 'Kcal', p: 'Proteine', c: 'Carboidrati', l: 'Lipidi', stimato: 'Stimato', creatina: 'Creatina (g)' }, facoltative: ['creatina'] },
  palestra: { riga: IMP.ID_GYM, app: 'della palestra', colonne: { serie: 'Serie', volume: 'Volume (kg)', minuti: 'Minuti' } },
};

/* ------------------------------------------------------------------ */
/* Dall'editor                                                         */
/* ------------------------------------------------------------------ */

/**
 * Da eseguire dall'editor (una volta, e di nuovo quando cambiano i trigger): installa
 * - sincronizza ogni mattina all'ora di cambio giorno (il giorno prima è ormai chiuso);
 * - backupFoglio ogni domenica alle 4.
 * Sostituisce solo i propri trigger.
 */
function installaTrigger() {
  const gestiti = ['sincronizza', 'backupFoglio'];
  ScriptApp.getProjectTriggers()
    .filter(t => gestiti.indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sincronizza').timeBased().everyDays(1).atHour(cambioGiorno_()).inTimezone(TZ).create();
  ScriptApp.newTrigger('backupFoglio').timeBased().onWeekDay(ScriptApp.WeekDay[BACKUP.GIORNO])
    .atHour(BACKUP.ORA).inTimezone(TZ).create();
  Logger.log('Trigger installati: sincronizza ogni mattina alle ' + cambioGiorno_() +
    ', backupFoglio ogni domenica alle ' + BACKUP.ORA + '.');
}

/** Ricopia in Giorni i dati di Nutrition e della Scheda allenamento (anche dal trigger). */
function sincronizza() {
  const r = withLock_(() => sync_());
  Logger.log('Giorni sincronizzati: ' + r.giorni + ' (dieta ' + r.dieta + ', palestra ' + r.palestra + ').');
  return r;
}

/** Prova rapida dall'editor: legge le fonti senza scrivere nulla e stampa gli ultimi giorni. */
function test() {
  const giorni = unisci_(leggiDieta_(), leggiPalestra_());
  Logger.log('Giorni trovati: %s', giorni.length);
  giorni.slice(-7).forEach(g => Logger.log(JSON.stringify(g)));
}

/* ------------------------------------------------------------------ */
/* Backup settimanale                                                  */
/* ------------------------------------------------------------------ */

const BACKUP = {
  CARTELLA: 'Backup Turboanalisi', // sottocartella creata accanto al foglio
  PREFISSO: 'Turboanalisi - backup ', // + data aaaa-mm-gg
  TENERE: 8,
  GIORNO: 'SUNDAY', ORA: 4,
  PROP: 'BACKUP_CARTELLA_ID',
};

/* ------------------------------------------------------------------ */
/* Web app                                                             */
/* ------------------------------------------------------------------ */

function handle_(req) {
  try {
    checkToken_(req.token);
    switch (req.action) {
      case 'ping':
        return { ok: true, sheet: ss_().getName(), oggi: oggi_() };
      case 'bootstrap':
        return Object.assign({ ok: true }, bootstrap_(Number(req.days) || 0));
      case 'sync':
        return Object.assign({ ok: true }, withLock_(() => sync_()), bootstrap_(Number(req.days) || 0));
      case 'setMisura':
        return Object.assign({ ok: true, rev: req.rev }, withLock_(() => setMisura_(req)));
      default:
        throw new Error('Azione sconosciuta: ' + req.action);
    }
  } catch (err) {
    // retry: errore passeggero (token, foglio occupato): l'app tiene l'operazione in coda e riprova
    return { ok: false, error: String((err && err.message) || err), retry: Boolean(err && err.retry) };
  }
}

/* ------------------------------------------------------------------ */
/* Lettura per l'app                                                   */
/* ------------------------------------------------------------------ */

/**
 * Tutto quello che serve all'app: impostazioni, misure e giorni.
 * days > 0 limita misure e giorni agli ultimi N giorni (0 = tutto).
 */
function bootstrap_(days) {
  const dal = days > 0 ? fmtDate_(new Date(parseDate_(oggi_()).getTime() - (days - 1) * 864e5)) : '';
  return {
    oggi: oggi_(),
    impostazioni: impostazioni_(),
    misure: misureRows_().rows.map(rowToMisura_).filter(m => m.data >= dal),
    giorni: giorniRows_().map(rowToGiorno_).filter(g => g.data >= dal),
  };
}

function impostazioni_() {
  const v = sheet_(SH.IMPOSTAZIONI).getRange(1, 2, IMP.ULTIMA_SYNC, 1).getValues().map(r => r[0]);
  const at = r => v[r - 1];
  const sync = at(IMP.ULTIMA_SYNC);
  return {
    sesso: String(at(IMP.SESSO) || '').trim().toUpperCase(),
    annoNascita: num_(at(IMP.ANNO)) || null,
    altezza: num_(at(IMP.ALTEZZA)) || null,
    finestra: num_(at(IMP.FINESTRA)) || 28,
    pesateMin: num_(at(IMP.PESATE_MIN)) || 7,
    kcalKg: num_(at(IMP.KCAL_KG)) || 7700,
    fattore: num_(at(IMP.FATTORE)) || 1.15,
    kcalPasso: num_(at(IMP.KCAL_PASSO)) || 0.0005,
    kcalSerie: num_(at(IMP.KCAL_SERIE)) || 0.1,
    cambioGiorno: cambioGiorno_(at(IMP.CAMBIO_GIORNO)),
    giroMin: num_(at(IMP.GIRO_MIN)) || 4,
    ultimaSync: sync instanceof Date ? Utilities.formatDate(sync, TZ, "yyyy-MM-dd'T'HH:mm") : '',
  };
}

function rowToMisura_(r) {
  return {
    data: cellDate_(r[M.DATA]),
    peso: numOrNull_(r[M.PESO]),
    girovita: numOrNull_(r[M.GIRO]),
    passi: numOrNull_(r[M.PASSI]),
    note: String(r[M.NOTE] || ''),
  };
}

function rowToGiorno_(r) {
  return {
    data: cellDate_(r[0]),
    kcal: num_(r[1]), p: num_(r[2]), c: num_(r[3]), l: num_(r[4]),
    stimato: key_(r[5]) === 'sì' || key_(r[5]) === 'si',
    minuti: num_(r[6]), serie: num_(r[7]), volume: num_(r[8]), creatina: num_(r[9]),
  };
}

/* ------------------------------------------------------------------ */
/* Misure                                                              */
/* ------------------------------------------------------------------ */

function misureRows_() {
  const s = sheet_(SH.MISURE);
  const last = s.getLastRow();
  return { sheet: s, rows: last > 1 ? s.getRange(2, 1, last - 1, M_COLS).getValues() : [] };
}

/**
 * Scrive le misure di un giorno: { date: 'yyyy-MM-dd', peso, girovita, passi, note }.
 * Un campo assente resta com'è; null o '' lo svuota. È idempotente: inviarla due volte
 * (coda offline) dà lo stesso risultato. Se il giorno resta senza nessun valore la riga
 * viene tolta (niente righe vuote nei dati).
 */
function setMisura_(req) {
  const data = cellDate_(req.date);
  parseDate_(data);
  const t = misureRows_();
  const idx = t.rows.findIndex(r => cellDate_(r[M.DATA]) === data);
  const prima = idx >= 0 ? rowToMisura_(t.rows[idx]) : { data: data, peso: null, girovita: null, passi: null, note: '' };
  const m = Object.assign({}, prima);
  if ('peso' in req) m.peso = misuraNum_(req.peso, 'Peso', 20, 400);
  if ('girovita' in req) m.girovita = misuraNum_(req.girovita, 'Girovita', 30, 250);
  if ('passi' in req) {
    m.passi = misuraNum_(req.passi, 'Passi', 0, 150000);
    if (m.passi !== null) m.passi = Math.round(m.passi);
  }
  if ('note' in req) m.note = txt_(req.note);

  const vuota = m.peso === null && m.girovita === null && m.passi === null && !m.note;
  const riga = [parseDate_(data), cella_(m.peso), cella_(m.girovita), cella_(m.passi), m.note];
  if (idx >= 0) {
    if (vuota) t.sheet.deleteRow(idx + 2);
    else t.sheet.getRange(idx + 2, 1, 1, M_COLS).setValues([riga]);
  } else if (!vuota) {
    // in ordine di data: di solito in fondo, ma una misura dimenticata può andare in mezzo
    let pos = t.rows.length;
    while (pos > 0 && cellDate_(t.rows[pos - 1][M.DATA]) > data) pos--;
    if (pos === t.rows.length) {
      t.sheet.getRange(t.rows.length + 2, 1, 1, M_COLS).setValues([riga]);
    } else {
      t.sheet.insertRowBefore(pos + 2);
      t.sheet.getRange(pos + 2, 1, 1, M_COLS).setValues([riga]);
    }
  }
  return { misura: vuota ? { data: data, peso: null, girovita: null, passi: null, note: '' } : m, eliminata: vuota && idx >= 0 };
}

/** Numero di una misura: null se vuoto, altrimenti deve stare nell'intervallo plausibile. */
function misuraNum_(v, nome, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!isFinite(n) || n < min || n > max) throw new Error(nome + ' non valido: ' + v);
  return Math.round(n * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Sincronizzazione con Nutrition e Scheda allenamento                 */
/* ------------------------------------------------------------------ */

function giorniRows_() {
  const s = sheet_(SH.GIORNI);
  const last = s.getLastRow();
  const nc = Math.min(G_COLS, s.getMaxColumns()); // prima del primo sync la colonna J può mancare
  return last > 1 ? s.getRange(2, 1, last - 1, nc).getValues().map(r => r.concat(Array(G_COLS - nc).fill(''))) : [];
}

/**
 * Rilegge le due fonti e riscrive per intero la scheda Giorni, che contiene solo dati derivati.
 * Le fonti si aprono in sola lettura: nessuna scrittura parte mai verso di loro.
 */
function sync_() {
  const dieta = leggiDieta_();
  const palestra = leggiPalestra_();
  const giorni = unisci_(dieta, palestra);
  const s = sheet_(SH.GIORNI);
  if (s.getMaxColumns() < G_COLS) s.insertColumnsAfter(s.getMaxColumns(), G_COLS - s.getMaxColumns());
  if (s.getRange(1, G_COLS).getValue() !== G_CREATINA) s.getRange(1, G_COLS).setValue(G_CREATINA);
  const vecchie = Math.max(s.getLastRow() - 1, 0);
  const righe = giorni.map(g => [parseDate_(g.data), round1_(g.kcal), round1_(g.p), round1_(g.c), round1_(g.l),
    g.stimato ? 'sì' : '', g.minuti || '', g.serie || '', g.volume || '', g.creatina || '']);
  if (righe.length > s.getMaxRows() - 1) s.insertRowsAfter(s.getMaxRows(), righe.length - (s.getMaxRows() - 1));
  if (righe.length) s.getRange(2, 1, righe.length, G_COLS).setValues(righe);
  if (vecchie > righe.length) s.getRange(righe.length + 2, 1, vecchie - righe.length, G_COLS).clearContent();
  sheet_(SH.IMPOSTAZIONI).getRange(IMP.ULTIMA_SYNC, 2).setValue(new Date());
  return { giorni: giorni.length, dieta: Object.keys(dieta).length, palestra: Object.keys(palestra).length };
}

/** Unisce i giorni di dieta e palestra in una lista ordinata per data. */
function unisci_(dieta, palestra) {
  const tutte = {};
  Object.keys(dieta).concat(Object.keys(palestra)).forEach(k => { tutte[k] = true; });
  return Object.keys(tutte).sort().map(k => {
    const d = dieta[k] || {};
    const g = palestra[k] || {};
    return {
      data: k, kcal: d.kcal || 0, p: d.p || 0, c: d.c || 0, l: d.l || 0, stimato: Boolean(d.stimato), creatina: d.creatina || 0,
      minuti: g.minuti || 0, serie: g.serie || 0, volume: g.volume || 0,
    };
  });
}

function fonte_(riga) {
  const id = String(sheet_(SH.IMPOSTAZIONI).getRange(riga, 2).getValue() || '').trim();
  if (!id) throw new Error('Manca l\'ID del foglio di origine in Impostazioni (riga ' + riga + ')');
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    throw new Error('Non riesco ad aprire il foglio di origine ' + id + ': ' + ((err && err.message) || err));
  }
}

/**
 * La scheda Giorni di un foglio di origine: { 'yyyy-MM-dd': { campo: valore } } con i campi di f.colonne.
 * Errore chiaro se manca la scheda (script dell'altra app non aggiornato) o una colonna.
 */
function giorniFonte_(f) {
  const ss = fonte_(f.riga);
  const s = ss.getSheetByName('Giorni');
  if (!s) throw new Error('Nel foglio ' + ss.getName() + ' manca la scheda Giorni: aggiorna lo script dell\'app ' + f.app);
  const last = s.getLastRow();
  const nc = Math.min(s.getMaxColumns(), 20);
  const vals = s.getRange(1, 1, Math.max(last, 1), nc).getValues();
  const head = vals[0].map(key_);
  const idx = {};
  Object.keys(f.colonne).forEach(c => {
    idx[c] = head.indexOf(key_(f.colonne[c]));
    if (idx[c] < 0 && (f.facoltative || []).indexOf(c) >= 0) { delete idx[c]; return; }
    if (idx[c] < 0) throw new Error('Nella scheda Giorni di ' + ss.getName() + ' manca la colonna ' + f.colonne[c]);
  });
  const out = {};
  vals.slice(1).forEach(r => {
    const k = cellDate_(r[0]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
    const g = {};
    Object.keys(idx).forEach(c => { g[c] = r[idx[c]]; });
    out[k] = g;
  });
  return out;
}

/** Nutrition Panel: { 'yyyy-MM-dd': { kcal, p, c, l, stimato, creatina } } (creatina in grammi, 0 se la colonna manca). */
function leggiDieta_() {
  const g = giorniFonte_(FONTI.dieta);
  Object.keys(g).forEach(k => {
    const x = g[k];
    g[k] = { kcal: num_(x.kcal), p: num_(x.p), c: num_(x.c), l: num_(x.l), stimato: key_(x.stimato) === 'si' || key_(x.stimato) === 'sì', creatina: round1_(num_(x.creatina)) };
  });
  return g;
}

/** Scheda allenamento: { 'yyyy-MM-dd': { minuti, serie, volume } } (serie senza riscaldamento, volume in kg). */
function leggiPalestra_() {
  const g = giorniFonte_(FONTI.palestra);
  Object.keys(g).forEach(k => {
    const x = g[k];
    g[k] = { minuti: num_(x.minuti), serie: num_(x.serie), volume: Math.round(num_(x.volume)) };
  });
  return g;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function cella_(v) {
  return v === null || v === undefined ? '' : v;
}

function round1_(n) {
  return Math.round(n * 10) / 10;
}

/** Chiave per confrontare i nomi: maiuscole, spazi agli estremi e accenti non contano. */
function key_(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

function cambioGiorno_(v) {
  if (v === undefined) v = sheet_(SH.IMPOSTAZIONI).getRange(IMP.CAMBIO_GIORNO, 2).getValue();
  const n = Math.round(num_(v));
  return n >= 0 && n <= 12 && v !== '' ? n : 5;
}

function fmtDate_(d) {
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}

/** Giorno in corso (yyyy-MM-dd): prima dell'ora di cambio giorno è ancora il giorno prima. */
function oggi_(now) {
  now = now || new Date();
  const h = Number(Utilities.formatDate(now, TZ, 'HH'));
  return fmtDate_(h < cambioGiorno_() ? new Date(now.getTime() - 864e5) : now);
}

