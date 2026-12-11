/**
 * Turboanalisi - backend Apps Script.
 *
 * Va incollato nell'editor Apps Script del foglio "Turboanalisi"
 * (Estensioni > Apps Script) e pubblicato come applicazione web.
 * Tutte le richieste devono contenere il token salvato nelle proprietà
 * dello script (vedi setup()).
 *
 * Il foglio ha quattro schede:
 * - Misure: peso, girovita e passi, una riga al giorno, scritte dall'app;
 * - Giorni: kcal, macro e palestra di ogni giorno, ricopiati da Nutrition Panel
 *   e dalla Scheda allenamento con sincronizza() (i due fogli di origine si leggono soltanto);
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
// Giorni: A Data, B Kcal, C Proteine, D Carboidrati, E Lipidi, F Dieta stimata, G Allenamento (min), H Serie, I Volume (kg)
const G_COLS = 9;

// Impostazioni: valori in colonna B
const IMP = {
  SESSO: 4, ANNO: 5, ALTEZZA: 6,
  FINESTRA: 9, PESATE_MIN: 10, KCAL_KG: 11, FATTORE: 12, KCAL_PASSO: 13, KCAL_SERIE: 14, CAMBIO_GIORNO: 15, GIRO_MIN: 16,
  ID_NUTRITION: 18, ID_GYM: 19, ULTIMA_SYNC: 20,
};

// Nutrition Panel: Diario e Archivio hanno le stesse colonne
// A Data, B Ora, C Pasto, D Alimento, E Quantità, F Unità, G Kcal, H Proteine, I Carboidrati, J Lipidi, ...
const N = { DATA: 0, ALIMENTO: 3, QTA: 4, KCAL: 6, P: 7, C: 8, L: 9 };
const N_COLS = 10;
// Giorni stimati, come in Nutrition: voce di categoria "Stime" con quantità > 0,
// oppure segnato a mano in Impostazioni N:O (Data, sì/no) dalla riga 4, che vince sull'automatico.
const N_STIME_CAT = 'stime';
const N_STIMA_COL = 14;

// Scheda allenamento: Log e Archivio hanno le stesse colonne
// A Data, B Ora, C Sessione, D Giorno, E Esercizio, F Serie n°, G Carico (kg), H Rip, I Tipo, ...
const L = { DATA: 0, ORA: 1, SESS: 2, CARICO: 6, RIP: 7, TIPO: 8 };
const L_COLS = 9;
const L_VOLUME = 'volume (kg)'; // intestazione (chiave) della colonna Volume, calcolata dal foglio della palestra
// Sessioni: A ID, B Data, C Programma, D Giorno, E Inizio, F Fine, G Note
const S = { ID: 0, DATA: 1, INIZIO: 4, FINE: 5 };
const S_COLS = 6;

/* ------------------------------------------------------------------ */
/* Dall'editor                                                         */
/* ------------------------------------------------------------------ */

/** Genera il token di accesso (esegui una volta dall'editor). */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('TOKEN', token);
  }
  Logger.log('TOKEN: ' + token);
  return token;
}

/** Rigenera il token (invalida quello vecchio sul telefono). */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  return setup();
}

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

/**
 * Copia l'intero foglio nella cartella di backup con la data nel nome e tiene solo
 * le ultime BACKUP.TENERE copie. Una copia rinominata a mano non viene mai cestinata.
 */
function backupFoglio() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cartella = cartellaBackup_(ss);
  const nome = BACKUP.PREFISSO + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  let preso = false;
  try { lock.waitLock(60000); preso = true; } catch (err) { /* meglio un backup che nessuno */ }
  let copia;
  try {
    SpreadsheetApp.flush();
    copia = DriveApp.getFileById(ss.getId()).makeCopy(nome, cartella);
  } finally {
    if (preso) lock.releaseLock();
  }
  const r = ruotaBackup_(cartella, copia, nome);
  Logger.log('Backup creato: ' + nome + '. Copie tenute: ' + r.tenute +
    (r.cestinate.length ? '; nel cestino: ' + r.cestinate.join(', ') : '') + '.');
  return { nome: nome, tenute: r.tenute, cestinate: r.cestinate };
}

function cartellaBackup_(ss) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(BACKUP.PROP);
  if (id) {
    try {
      const c = DriveApp.getFolderById(id);
      if (!c.isTrashed()) return c;
    } catch (err) { /* cartella cancellata: la ricrea */ }
  }
  const padri = DriveApp.getFileById(ss.getId()).getParents();
  const padre = padri.hasNext() ? padri.next() : DriveApp.getRootFolder();
  const uguali = padre.getFoldersByName(BACKUP.CARTELLA);
  const c = uguali.hasNext() ? uguali.next() : padre.createFolder(BACKUP.CARTELLA);
  props.setProperty(BACKUP.PROP, c.getId());
  return c;
}

/** Tocca solo i file dal nome esatto "PREFISSO aaaa-mm-gg". */
function ruotaBackup_(cartella, copia, nome) {
  const re = new RegExp('^' + BACKUP.PREFISSO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\d{4}-\\d{2}-\\d{2}$');
  const altre = [];
  const it = cartella.getFilesByType(MimeType.GOOGLE_SHEETS);
  while (it.hasNext()) {
    const f = it.next();
    if (f.getId() !== copia.getId() && re.test(f.getName())) altre.push(f);
  }
  const cestinate = [];
  const via = f => { f.setTrashed(true); cestinate.push(f.getName()); };
  altre.filter(f => f.getName() === nome).forEach(via);
  altre.filter(f => f.getName() !== nome)
    .sort((a, b) => (a.getName() < b.getName() ? 1 : -1))
    .slice(BACKUP.TENERE - 1)
    .forEach(via);
  return { tenute: Math.min(altre.length - cestinate.length + 1, BACKUP.TENERE), cestinate: cestinate };
}

/* ------------------------------------------------------------------ */
/* Web app                                                             */
/* ------------------------------------------------------------------ */

function doGet(e) {
  return json_({ ok: false, error: 'Usa POST' });
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'JSON non valido' });
  }
  return json_(handle_(body));
}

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
    minuti: num_(r[6]), serie: num_(r[7]), volume: num_(r[8]),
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
  return last > 1 ? s.getRange(2, 1, last - 1, G_COLS).getValues() : [];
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
  const vecchie = Math.max(s.getLastRow() - 1, 0);
  const righe = giorni.map(g => [parseDate_(g.data), round1_(g.kcal), round1_(g.p), round1_(g.c), round1_(g.l),
    g.stimato ? 'sì' : '', g.minuti || '', g.serie || '', g.volume || '']);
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
      data: k, kcal: d.kcal || 0, p: d.p || 0, c: d.c || 0, l: d.l || 0, stimato: Boolean(d.stimato),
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

function righe_(ss, nome, cols) {
  const s = ss.getSheetByName(nome);
  if (!s || s.getLastRow() < 2) return [];
  return s.getRange(2, 1, s.getLastRow() - 1, Math.min(cols, s.getMaxColumns())).getValues();
}

/**
 * Nutrition Panel: somma per giorno di kcal e macro dal Diario e dall'Archivio (i mesi condensati).
 * { 'yyyy-MM-dd': { kcal, p, c, l, stimato } }
 */
function leggiDieta_() {
  const ss = fonte_(IMP.ID_NUTRITION);
  const rows = righe_(ss, 'Archivio', N_COLS).concat(righe_(ss, 'Diario', N_COLS));
  const stime = nomiStime_(ss);
  const segnati = segnatiStima_(ss);
  const out = {};
  rows.forEach(r => {
    const k = cellDate_(r[N.DATA]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !String(r[N.ALIMENTO] || '').trim()) return;
    const d = out[k] || (out[k] = { kcal: 0, p: 0, c: 0, l: 0, stimato: false });
    d.kcal += num_(r[N.KCAL]); d.p += num_(r[N.P]); d.c += num_(r[N.C]); d.l += num_(r[N.L]);
    if (stime[key_(r[N.ALIMENTO])] && num_(r[N.QTA]) > 0) d.stimato = true;
  });
  Object.keys(segnati).forEach(k => { if (out[k]) out[k].stimato = segnati[k]; });
  return out;
}

/** Nomi (chiave) degli alimenti di categoria Stime nel foglio Alimenti di Nutrition. */
function nomiStime_(ss) {
  const out = {};
  righe_(ss, 'Alimenti', 10).forEach(r => {
    if (key_(r[9]) === N_STIME_CAT && String(r[0] || '').trim()) out[key_(r[0])] = true;
  });
  return out;
}

/** Giorni segnati a mano in Impostazioni N:O di Nutrition: { 'yyyy-MM-dd': true/false }. */
function segnatiStima_(ss) {
  const s = ss.getSheetByName('Impostazioni');
  const out = {};
  if (!s || s.getMaxColumns() < N_STIMA_COL + 1 || s.getLastRow() < 4) return out;
  s.getRange(4, N_STIMA_COL, s.getLastRow() - 3, 2).getValues().forEach(r => {
    const k = cellDate_(r[0]);
    const v = key_(r[1]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v) return;
    out[k] = v === 'sì' || v === 'si' || v === 'true' || v === 'vero' || v === 'x';
  });
  return out;
}

/**
 * Righe del Log (o dell'Archivio) della palestra, con in fondo (posizione L_COLS) il volume della serie:
 * quello della colonna Volume, che conta il peso corporeo negli esercizi a corpo libero e il doppio con
 * manubri e monolaterali; se la colonna manca o la cella è vuota, carico x ripetizioni.
 */
function righePalestra_(ss, nome) {
  const rows = righe_(ss, nome, L_COLS);
  if (!rows.length) return rows;
  const s = ss.getSheetByName(nome);
  const col = s.getRange(1, 1, 1, s.getMaxColumns()).getValues()[0].map(key_).indexOf(L_VOLUME) + 1;
  const vol = col ? s.getRange(2, col, rows.length, 1).getValues() : [];
  return rows.map((r, i) => {
    const v = vol[i] ? num_(vol[i][0]) : 0;
    return r.concat(v > 0 ? v : num_(r[L.CARICO]) * num_(r[L.RIP]));
  });
}

/**
 * Scheda allenamento: per giorno minuti di allenamento, serie e volume in kg (vedi righePalestra_),
 * senza le serie di riscaldamento, come nell'app della palestra.
 * La durata viene da Sessioni (Inizio-Fine); se manca la fine, dalla prima all'ultima serie registrata.
 * { 'yyyy-MM-dd': { minuti, serie, volume } }
 */
function leggiPalestra_() {
  const ss = fonte_(IMP.ID_GYM);
  const log = righePalestra_(ss, 'Archivio').concat(righePalestra_(ss, 'Log'));
  const sess = righe_(ss, 'Sessioni', S_COLS);
  const tz = ss.getSpreadsheetTimeZone() || TZ; // gli orari vanno letti nel fuso con cui il foglio li ha scritti
  const out = {};
  const giorno = k => out[k] || (out[k] = { minuti: 0, serie: 0, volume: 0 });
  const orari = {}; // sessione -> { data, min, max } in minuti dalla mezzanotte, dalle serie
  log.forEach(r => {
    const k = cellDate_(r[L.DATA]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
    const id = String(r[L.SESS] || '');
    const t = minutiDi_(r[L.ORA], tz);
    if (id && t !== null) {
      const o = orari[id] || (orari[id] = { data: k, min: t, max: t });
      o.min = Math.min(o.min, t); o.max = Math.max(o.max, t);
    }
    if (key_(r[L.TIPO]) === 'riscaldamento') return;
    const g = giorno(k);
    g.serie += 1;
    g.volume += r[L_COLS];
  });
  const viste = {};
  sess.forEach(r => {
    const id = String(r[S.ID] || '');
    const k = cellDate_(r[S.DATA]);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
    viste[id] = true;
    const ini = minutiDi_(r[S.INIZIO], tz);
    const fin = minutiDi_(r[S.FINE], tz);
    const o = orari[id];
    let durata = 0;
    if (ini !== null && fin !== null) durata = fin >= ini ? fin - ini : fin + 1440 - ini;
    else if (o) durata = o.max - Math.min(o.min, ini === null ? o.min : ini);
    if (durata > 0) giorno(k).minuti += durata;
  });
  // sessioni di cui restano solo le serie (es. archiviate)
  Object.keys(orari).forEach(id => {
    if (viste[id]) return;
    const o = orari[id];
    if (o.max > o.min) giorno(o.data).minuti += o.max - o.min;
  });
  Object.keys(out).forEach(k => { out[k].volume = Math.round(out[k].volume); });
  return out;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Scheda mancante: ' + name);
  return s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!expected) throw retry_('Token non configurato: esegui setup() nell\'editor Apps Script');
  if (!token || String(token) !== expected) throw retry_('Token non valido');
}

/** Errore passeggero: l'app non scarta l'operazione, la riprova più tardi. */
function retry_(msg) {
  const err = new Error(msg);
  err.retry = true;
  return err;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    throw retry_('Foglio occupato da un\'altra operazione: riprovo più tardi');
  }
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function num_(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return isFinite(n) ? n : 0;
}

function numOrNull_(v) {
  return v === '' || v === null || v === undefined ? null : num_(v);
}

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

/** Testo per una cella: se comincia con = + - @ lo forzo a testo con l'apostrofo. */
function txt_(v) {
  const s = String(v === null || v === undefined ? '' : v).trim().slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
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

function parseDate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) throw new Error('Data non valida: ' + s);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function cellDate_(v) {
  if (v instanceof Date) return fmtDate_(v);
  if (typeof v === 'string') {
    const it = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
    if (it) return it[3] + '-' + ('0' + it[2]).slice(-2) + '-' + ('0' + it[1]).slice(-2);
    return v.trim();
  }
  return '';
}

/**
 * Minuti dalla mezzanotte di un orario del foglio: una data del 1899 (letta nel fuso del foglio)
 * oppure un testo "HH:mm". null se vuoto.
 */
function minutiDi_(v, tz) {
  if (v instanceof Date) {
    const s = Utilities.formatDate(v, tz || TZ, 'HH:mm').split(':');
    return Number(s[0]) * 60 + Number(s[1]);
  }
  const m = /^(\d{1,2})[:.](\d{2})/.exec(String(v || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
