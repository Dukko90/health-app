// Turboanalisi - PWA collegata al foglio Google tramite Apps Script.
// Nessuna dipendenza: lo stato vive in localStorage e nel foglio.
import { stime, mediaMobile } from './stime.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const APP_VERSION = '2026-12-11.3';
const API_TIMEOUT = 45 * 1000;
const SYNC_MAX_AGE = 30 * 60 * 1000; // ricopio da Nutrition e palestra se l'ultima volta è più vecchia
const NS = 'ta:';

const store = {
  get(k, d) { try { const v = localStorage.getItem(NS + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch { /* quota o modalità privata */ } },
};

// Le tre misure: passo dei pulsanti − / + e limiti come nello script
const CAMPI = [
  { k: 'peso', nome: 'Peso', unita: 'kg', passo: 0.1, min: 20, max: 400, dec: 2 },
  { k: 'girovita', nome: 'Girovita', unita: 'cm', passo: 0.5, min: 30, max: 250, dec: 1 },
  { k: 'passi', nome: 'Passi', unita: 'passi', passo: 500, min: 0, max: 150000, dec: 0 },
];

const state = {
  cfg: store.get('cfg', { url: '', token: '' }),
  data: store.get('data', null),        // { oggi, impostazioni, misure, giorni }
  outbox: store.get('outbox', []),      // [{ type: 'misura', date, fields }]
  view: 'today',
  day: null,                            // giorno mostrato nell'inserimento
  range: store.get('range', 28),
  conOggi: store.get('conOggi', ''),    // giorno in cui hai scelto "Con oggi": vale fino al cambio giorno
  syncing: false, loading: false, opSeq: 0, inflight: null, stale: false,
};

/* ------------------------------------------------------------------ */
/* Utilità                                                             */
/* ------------------------------------------------------------------ */

function pad(n) { return String(n).padStart(2, '0'); }
function dateStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return dateStr(d); }
function imp() { return (state.data && state.data.impostazioni) || {}; }
/** Giorno in corso: prima dell'ora di cambio giorno (di solito le 5) vale ancora il giorno prima. */
function todayStr() {
  const d = new Date();
  if (d.getHours() < (imp().cambioGiorno ?? 5)) d.setDate(d.getDate() - 1);
  return dateStr(d);
}
/** Ultimo giorno delle statistiche: ieri (oggi è incompleto), oppure oggi se hai scelto "Con oggi". */
function conOggi() { return state.conOggi === todayStr(); }
function fineStime() { return conOggi() ? todayStr() : addDays(todayStr(), -1); }
/** Selettore "Fino a ieri | Con oggi", uguale in Oggi e Storico. */
function periodoSeg() {
  return `<div class="seg periodo-seg">
    <button type="button" data-p="ieri"${conOggi() ? '' : ' class="on"'}>Fino a ieri</button><button type="button" data-p="oggi"${conOggi() ? ' class="on"' : ''}>Con oggi</button>
  </div>`;
}
function numIn(v) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}
function fmt(n, dec = 0) {
  return n == null || !isFinite(n) ? '–' : Number(n).toLocaleString('it-IT', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: 'always' });
}
function fmtIn(n, dec) { return n == null ? '' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: dec, useGrouping: false }); }
function signed(n, dec = 0) { return n == null ? '–' : (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n), dec); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function prettyDay(s) {
  const t = todayStr();
  if (s === t) return 'Oggi';
  if (s === addDays(t, -1)) return 'Ieri';
  const txt = parseDate(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}
function shortDay(s) { return parseDate(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }); }

let toastTimer, toastFade;
function hideToast() {
  const t = $('#toast');
  clearTimeout(toastTimer);
  if (t.hidden) return;
  t.classList.add('out');
  clearTimeout(toastFade);
  toastFade = setTimeout(() => { t.hidden = true; t.classList.remove('out'); }, 250);
}
function toast(msg, action) {
  const t = $('#toast');
  clearTimeout(toastFade);
  t.classList.remove('out');
  t.innerHTML = esc(msg) + (action ? ` <button type="button">${esc(action.label)}</button>` : '');
  t.hidden = false;
  if (action) $('button', t).onclick = () => { hideToast(); action.fn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 5000 : 2800);
}

/* ------------------------------------------------------------------ */
/* Dati locali                                                         */
/* ------------------------------------------------------------------ */

function misure() { return (state.data && state.data.misure) || []; }
function giorni() { return (state.data && state.data.giorni) || []; }
function misuraDi(date) { return misure().find(m => m.data === date) || null; }
function giornoDi(date) { return giorni().find(g => g.data === date) || null; }
function saveData() { store.set('data', state.data); }

/** Applica una modifica alle misure di un giorno nello stato locale (come fa lo script nel foglio). */
function applicaMisura(date, fields) {
  if (!state.data) state.data = { impostazioni: {}, misure: [], giorni: [] };
  const list = state.data.misure;
  let m = list.find(x => x.data === date);
  if (!m) { m = { data: date, peso: null, girovita: null, passi: null, note: '' }; list.push(m); list.sort((a, b) => (a.data < b.data ? -1 : 1)); }
  Object.assign(m, fields);
  if (m.peso == null && m.girovita == null && m.passi == null && !m.note) state.data.misure = list.filter(x => x !== m);
  saveData();
}

/* ------------------------------------------------------------------ */
/* API e coda                                                          */
/* ------------------------------------------------------------------ */

const pausa = ms => new Promise(r => { setTimeout(r, ms); });
/** Aspetta che finiscano la lettura dal foglio e l'invio della coda già in corso. */
async function attendi() { while (state.loading || state.syncing) await pausa(150); }

/**
 * Pulsante che fa partire un aggiornamento: finché dura mostra una rotella e il testo "testo".
 * Resta così almeno mezzo secondo, perché si veda anche quando la risposta è immediata; altri tocchi non fanno nulla.
 */
async function conRotella(btn, testo, fn) {
  if (btn.classList.contains('busy')) return;
  const prima = btn.textContent;
  btn.classList.add('busy');
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = testo;
  try {
    await Promise.all([fn(), pausa(500)]);
  } finally {
    btn.classList.remove('busy');
    btn.removeAttribute('aria-busy');
    btn.textContent = prima;
  }
}

function configured() { return Boolean(state.cfg.url && state.cfg.token); }

class ServerError extends Error { constructor(msg, retry = false) { super(msg); this.retry = retry; } }

/** Chiamata allo script. Sempre in POST con text/plain: niente preflight e il token non finisce in un URL. */
async function api(action, body = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT);
  try {
    const res = await fetch(state.cfg.url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, action, token: state.cfg.token }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    let data;
    try { data = await res.json(); } catch (err) {
      if (ctrl.signal.aborted) throw err;
      throw new Error('Risposta non valida dallo script (URL corretto?)');
    }
    if (!data.ok) throw new ServerError(data.error || 'Errore sconosciuto', Boolean(data.retry));
    return data;
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error('Lo script non risponde (rete lenta?)');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function saveOutbox() { store.set('outbox', state.outbox); updateSyncDot(); }

/** Accoda una modifica; quelle dello stesso giorno ancora in attesa si fondono in una. */
function queue(date, fields) {
  state.opSeq++;
  const prev = state.outbox.find(o => o.type === 'misura' && o.date === date && !(state.inflight && state.inflight === o));
  if (prev) Object.assign(prev.fields, fields);
  else state.outbox.push({ type: 'misura', date, fields: { ...fields } });
  saveOutbox();
  flush();
}

async function flush() {
  if (state.syncing || !configured() || !state.outbox.length || !navigator.onLine) { updateSyncDot(); rileggiSeServe(); return; }
  state.syncing = true;
  updateSyncDot();
  try {
    while (state.outbox.length) {
      const op = state.outbox[0];
      state.inflight = op;
      try {
        await api('setMisura', { date: op.date, ...op.fields });
        state.outbox = state.outbox.filter(o => o !== op);
        saveOutbox();
      } catch (err) {
        if (err instanceof ServerError && !err.retry) {
          state.outbox = state.outbox.filter(o => o !== op); // rifiutata dal foglio: non deve bloccare la coda
          saveOutbox();
          if (/sconosciuta/i.test(err.message)) toast('Serve la nuova versione dello script (Gestisci deployment, Nuova versione)');
          else toast('Non salvato nel foglio: ' + err.message);
        } else {
          if (err instanceof ServerError) toast('Sincronizzazione in pausa: ' + err.message);
          break; // rete assente o errore passeggero: resta in coda
        }
      }
    }
  } finally {
    state.inflight = null;
    state.syncing = false;
    updateSyncDot();
    if (!rileggiSeServe() && !editing()) renderToday();
  }
}

/**
 * Rilegge il foglio. Con sync = true lo script prima ricopia i dati di Nutrition e della palestra.
 * Le misure lette sostituiscono quelle locali solo se non ci sono modifiche in coda o fatte nel frattempo.
 */
async function loadData({ sync = false, showToast = false } = {}) {
  if (!configured() || state.loading) return;
  state.loading = true;
  const seq = state.opSeq;
  try {
    const data = await api(sync ? 'sync' : 'bootstrap');
    const tieniMisure = state.outbox.length || state.opSeq !== seq;
    const vecchie = misure();
    state.data = { oggi: data.oggi, impostazioni: data.impostazioni, giorni: data.giorni, misure: tieniMisure ? vecchie : data.misure };
    if (tieniMisure) state.stale = true;
    saveData();
    if (showToast) toast(sync ? 'Aggiornato da Nutrition e palestra' : 'Dati aggiornati dal foglio');
  } catch (err) {
    if (showToast || !state.data) toast('Non riesco a leggere il foglio: ' + err.message);
  } finally {
    state.loading = false;
    if (!editing()) render();
  }
}

function rileggiSeServe() {
  if (!state.stale || state.outbox.length || state.syncing || state.loading || !navigator.onLine) return false;
  state.stale = false;
  loadData();
  return true;
}

/** All'apertura: lettura veloce, poi ricopia da Nutrition e palestra se l'ultima volta è vecchia. */
async function refresh() {
  if (!configured()) return;
  await loadData();
  const last = imp().ultimaSync ? new Date(imp().ultimaSync).getTime() : 0;
  if (Date.now() - last > SYNC_MAX_AGE) loadData({ sync: true });
}

function updateSyncDot() {
  const dot = $('#syncDot');
  dot.className = 'sync-dot' + (!navigator.onLine ? ' offline' : state.outbox.length || state.syncing ? ' pending' : '');
  const qi = $('#queueInfo');
  if (qi) {
    const u = imp().ultimaSync;
    qi.textContent = (state.outbox.length ? `${state.outbox.length} modifiche in attesa di essere inviate al foglio. ` : 'Misure tutte salvate nel foglio. ')
      + (u ? `Dati di Nutrition e palestra copiati il ${new Date(u).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : '');
  }
}

function editing() {
  const a = document.activeElement;
  return Boolean(a && a.matches && a.matches('input'));
}

/* ------------------------------------------------------------------ */
/* Vista Oggi                                                          */
/* ------------------------------------------------------------------ */

function render() {
  renderToday();
  if (state.view === 'history') renderHistory();
  if (state.view === 'settings') renderSettings();
}

function renderToday() {
  if (!state.day || state.day > todayStr()) state.day = todayStr();
  renderSummary();
  renderEntry();
  renderDay();
}

function renderSummary() {
  // le statistiche si fermano a ieri (il giorno in corso è incompleto), salvo "Con oggi"
  const s = stime(misure(), giorni(), imp(), fineStime());
  const fino = conOggi() ? 'fino a oggi' : 'fino a ieri';
  const el = $('#summary');
  if (!state.data) {
    el.innerHTML = `<div class="card"><h2>Benvenuto</h2><div class="empty">Collega lo script in Impostazioni per vedere le stime.</div></div>`;
    $('#composizione').innerHTML = '';
    return;
  }
  const trendCls = s.kgSettimana == null ? '' : s.kgSettimana < 0 ? 'down' : 'up';
  const hero = s.reale != null
    ? `<div class="hero"><b>${fmt(s.reale)}</b><span>kcal al giorno</span></div>
       <div class="hero-sub">Dispendio reale dei ${s.finestra} giorni ${fino}${conOggi() ? ' (oggi è ancora incompleto)' : ''}, da quanto mangi e da come cambia il peso.</div>`
    : `<div class="empty">Per il dispendio reale servono almeno ${s.pesateMin} pesate nei ${s.finestra} giorni ${fino}: ne hai ${s.pesate || 0}${s.giorniDieta ? '' : ', e nessun giorno di dieta registrato'}.</div><div style="height:12px"></div>`;
  el.innerHTML = `${periodoSeg()}
  <div class="card">
    <h2>Dispendio energetico</h2>
    ${hero}
    <div class="stats">
      <div class="stat"><small>Kcal medie</small><b>${fmt(s.kcalMedie)}</b><span>${s.giorniDieta || 0} giorni registrati</span></div>
      <div class="stat"><small>Bilancio medio</small><b>${signed(s.bilancio)}</b><span>${s.bilancio == null ? 'kcal al giorno' : s.bilancio < 0 ? 'deficit, kcal al giorno' : 'surplus, kcal al giorno'}</span></div>
      <div class="stat"><small>Peso di tendenza</small><b>${fmt(s.trend ?? s.ultimoPeso, 1)} kg</b><span class="${trendCls}">${s.kgSettimana == null ? (s.ultimoPeso != null ? 'ultima pesata' : 'nessuna pesata') : signed(s.kgSettimana, 2) + ' kg a settimana'}</span></div>
      <div class="stat"><small>Da formula</small><b>${fmt(s.formula)}</b><span>${s.formula == null ? 'completa il profilo nel foglio' : s.differenza == null ? 'kcal al giorno' : 'reale ' + signed(s.differenza) + ' kcal'}</span></div>
    </div>
    ${s.peso4 != null ? `<div class="stats" style="margin-top:8px">
      <div class="stat"><small>Tra 4 settimane</small><b>${fmt(s.peso4, 1)} kg</b><span>con l'apporto attuale</span></div>
      <div class="stat"><small>Tra 8 settimane</small><b>${fmt(s.peso8, 1)} kg</b><span>con l'apporto attuale</span></div>
    </div>` : ''}
  </div>`;
  $('#composizione').innerHTML = cardComposizione(s);
}

/** Composizione corporea dal girovita: stima di massa grassa e direzione (grasso o massa magra). */
function cardComposizione(s) {
  const i = imp();
  let corpo;
  if (!i.sesso || !i.altezza) {
    corpo = `<div class="empty">Completa sesso e altezza nel foglio per stimare la massa grassa.</div>`;
  } else if (s.grassoPerc == null) {
    corpo = `<div class="empty">Inserisci il girovita per stimare la massa grassa.</div>`;
  } else {
    const kg = (x, cls) => `<span class="${x == null ? '' : x < -0.1 ? cls[0] : x > 0.1 ? cls[1] : ''}">${x == null ? '–' : signed(x, 2) + ' kg a settimana'}</span>`;
    const manca = s.composizione ? '' : s.kgSettimana == null
      ? `servono ${s.pesateMin} pesate nei ${s.finestra} giorni (ne hai ${s.pesate || 0})`
      : `servono ${s.giroMin} misure di girovita su almeno 2 settimane (ne hai ${s.misureGiro})`;
    corpo = `${s.composizione
      ? `<div class="hero"><b class="hero-txt">${esc(s.composizione)}</b></div><div class="hero-sub">Direzione degli ultimi ${s.finestra} giorni, da come cambiano insieme peso e girovita.</div>`
      : `<div class="empty">Per capire se perdi grasso o muscolo ${manca}.</div><div style="height:12px"></div>`}
    <div class="stats">
      <div class="stat"><small>Massa grassa stimata</small><b>${fmt(s.grassoPerc, 0)}%</b><span>${fmt(s.massaGrassa, 1)} kg, margine ±5 punti</span></div>
      <div class="stat"><small>Girovita${s.giroTrend != null ? ' di tendenza' : ''}</small><b>${fmt(s.giroTrend ?? s.ultimoGirovita, 1)} cm</b><span class="${s.cmSettimana == null ? '' : s.cmSettimana < 0 ? 'down' : 'up'}">${s.cmSettimana == null ? 'ultima misura' : signed(s.cmSettimana, 2) + ' cm a settimana'}</span></div>
      <div class="stat"><small>Grasso</small><b>${fmt(s.massaGrassa, 1)} kg</b>${kg(s.grassoSettimana, ['down', 'up'])}</div>
      <div class="stat"><small>Massa magra</small><b>${fmt(s.massaMagra, 1)} kg</b>${kg(s.magraSettimana, ['up', 'down'])}</div>
    </div>
    <p class="muted small" style="margin:10px 0 0">Stima indiretta (Relative Fat Mass): il valore assoluto può sbagliare di circa 5 punti, la direzione è più affidabile. La massa magra comprende muscoli, acqua e glicogeno: nelle prime settimane di dieta scende anche senza perdere muscolo. Misura il girovita all'ombelico, al mattino a digiuno, a fine espirazione, 1 o 2 volte a settimana.</p>`;
  }
  return `<div class="card"><h2>Composizione corporea</h2>${corpo}</div>`;
}

function renderEntry() {
  const day = state.day;
  $('#dayLabel').textContent = prettyDay(day);
  $('#dayNext').disabled = day >= todayStr();
  const m = misuraDi(day) || {};
  const pending = state.outbox.some(o => o.date === day);
  $('#entryList').innerHTML = CAMPI.map(c => `
    <div class="entry-row${pending && state.outbox.find(o => o.date === day).fields[c.k] !== undefined ? ' pending' : ''}" data-k="${c.k}">
      <div class="lbl"><b>${c.nome}</b><small>${c.unita}${ultimoTxt(c, day)}</small></div>
      <div class="stepper">
        <button type="button" data-d="-1" aria-label="Meno">−</button>
        <input type="text" inputmode="${c.dec ? 'decimal' : 'numeric'}" autocomplete="off" placeholder="–" value="${fmtIn(m[c.k], c.dec)}" aria-label="${c.nome}">
        <button type="button" data-d="1" aria-label="Più">+</button>
      </div>
    </div>`).join('');
  $$('#entryList .entry-row').forEach(bindEntryRow);
}

/** "· ultimo 80,4 il 28 nov" sotto il nome, se il giorno mostrato non ha ancora quel valore. */
function ultimoTxt(c, day) {
  const m = misuraDi(day);
  if (m && m[c.k] != null) return '';
  const prev = misure().filter(x => x.data < day && x[c.k] != null).pop();
  return prev ? ` · ultimo ${fmt(prev[c.k], c.dec ? 1 : 0)} il ${shortDay(prev.data)}` : '';
}

function bindEntryRow(row) {
  const c = CAMPI.find(x => x.k === row.dataset.k);
  const input = $('input', row);
  const round = v => Math.round(v * 100) / 100;
  const save = v => {
    const day = state.day;
    const prima = (misuraDi(day) || {})[c.k] ?? null;
    if (v === prima) return;
    applicaMisura(day, { [c.k]: v });
    queue(day, { [c.k]: v });
    if (v == null) {
      toast(`${c.nome} tolto`, { label: 'Annulla', fn: () => { applicaMisura(day, { [c.k]: prima }); queue(day, { [c.k]: prima }); renderToday(); } });
    }
    renderSummary(); renderDay();
  };
  // toccando il campo il valore si seleziona, così scrivendo lo sostituisci
  let fresh = false;
  input.addEventListener('focus', () => { fresh = true; input.select(); setTimeout(() => { if (document.activeElement === input) input.select(); }, 0); });
  input.addEventListener('mouseup', e => { if (fresh) e.preventDefault(); fresh = false; });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  input.addEventListener('change', () => {
    const v = numIn(input.value);
    if (v === null) { save(null); return; }
    if (!isFinite(v) || v < c.min || v > c.max) {
      toast(`${c.nome}: valore tra ${fmt(c.min)} e ${fmt(c.max)}`);
      input.value = fmtIn((misuraDi(state.day) || {})[c.k], c.dec);
      return;
    }
    const n = c.dec ? round(v) : Math.round(v);
    input.value = fmtIn(n, c.dec);
    save(n);
  });
  $$('button', row).forEach(b => {
    // i pulsanti non tolgono il fuoco al campo: la tastiera, se aperta, resta aperta
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', () => {
      const cur = numIn(input.value);
      let v;
      if (cur === null || !isFinite(cur)) {
        // campo vuoto: il primo tocco propone l'ultimo valore registrato
        const prev = misure().filter(x => x.data < state.day && x[c.k] != null).pop();
        v = prev ? prev[c.k] : (c.k === 'passi' ? 5000 : null);
        if (v == null) { input.focus(); return; }
      } else {
        v = c.dec ? round(cur + Number(b.dataset.d) * c.passo) : Math.round(cur + Number(b.dataset.d) * c.passo);
      }
      if (v < c.min) { if (c.k === 'passi' && cur !== null) { input.value = ''; save(null); } return; }
      if (v > c.max) return;
      input.value = fmtIn(v, c.dec);
      save(v);
      row.classList.add('pending');
    });
  });
}

function renderDay() {
  const g = giornoDi(state.day);
  const el = $('#dayCard');
  if (!state.data) { el.hidden = true; return; }
  el.hidden = false;
  const kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  el.innerHTML = `<h2>Dal diario e dalla palestra</h2>` + (g
    ? `<div>${kv('Kcal' + (g.stimato ? '<span class="badge">stimato</span>' : ''), fmt(g.kcal))}
        ${kv('Proteine · carboidrati · lipidi', `${fmt(g.p)} · ${fmt(g.c)} · ${fmt(g.l)} g`)}
        ${kv('Allenamento', g.minuti ? `${fmt(g.minuti)} min · ${fmt(g.serie)} serie · ${fmt(g.volume)} kg` : 'riposo')}</div>`
    : `<div class="empty">Nessun dato di Nutrition o della palestra per questo giorno.</div>`)
    + `<p class="muted small" style="margin:10px 0 0">${imp().ultimaSync ? 'Copiati dai due fogli il ' + new Date(imp().ultimaSync).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '.' : 'Non ancora copiati dai due fogli.'}</p>`;
}

/* ------------------------------------------------------------------ */
/* Vista Storico                                                       */
/* ------------------------------------------------------------------ */

function renderHistory() {
  $$('#rangeSeg button').forEach(b => b.classList.toggle('on', Number(b.dataset.r) === state.range));
  const el = $('#charts');
  if (!state.data) { el.innerHTML = '<div class="card"><div class="empty">Collega lo script in Impostazioni.</div></div>'; return; }
  const fine = fineStime(); // oggi è incompleto: lo storico si ferma a ieri, salvo "Con oggi"
  const inizio = addDays(fine, -(state.range - 1));
  const dates = [];
  for (let d = inizio; d <= fine; d = addDays(d, 1)) dates.push(d);
  const M = Object.fromEntries(misure().map(m => [m.data, m]));
  const G = Object.fromEntries(giorni().map(g => [g.data, g]));

  // peso: pesate e media mobile sulle ultime 7 pesate
  const pesate = misure().filter(m => m.peso != null).map(m => ({ data: m.data, v: m.peso }));
  const mm = Object.fromEntries(mediaMobile(pesate, 7).map(p => [p.data, p.v]));
  // dispendio reale giorno per giorno: la stessa stima, calcolata con i dati fino a quel giorno
  const reale = dates.map(d => (G[d] || M[d] ? stime(misure(), giorni(), imp(), d).reale : null));

  const cards = [];
  // medie del periodo mostrato: kcal e proteine sui giorni con il diario, passi sui giorni con i passi
  const media = a => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);
  const dieta = dates.map(d => G[d]).filter(g => g && g.kcal > 0);
  const conPassi = dates.map(d => M[d]).filter(m => m && m.passi != null);
  const stimati = dieta.filter(g => g.stimato).length;
  cards.push(`<div class="card medie"><h2>Medie del periodo<small>${state.range === 28 ? '4 settimane' : state.range === 91 ? '3 mesi' : '1 anno'} ${conOggi() ? 'fino a oggi' : 'fino a ieri'}</small></h2>
    <div class="stats">
      <div class="stat"><small>Kcal</small><b>${fmt(media(dieta.map(g => g.kcal)))}</b><span>${dieta.length} giorni${stimati ? `, ${stimati} stimati` : ''}</span></div>
      <div class="stat"><small>Passi</small><b>${fmt(media(conPassi.map(m => m.passi)))}</b><span>${conPassi.length} giorni</span></div>
    </div>
    <div class="stats tre" style="margin-top:8px">
      <div class="stat"><small>Proteine</small><b>${fmt(media(dieta.map(g => g.p)))} g</b></div>
      <div class="stat"><small>Carboidrati</small><b>${fmt(media(dieta.map(g => g.c)))} g</b></div>
      <div class="stat"><small>Grassi</small><b>${fmt(media(dieta.map(g => g.l)))} g</b></div>
    </div></div>`);
  cards.push(chartCard('peso', 'Peso', 'kg', [
    { name: 'Pesata', type: 'dot', color: 'var(--s-green)', values: dates.map(d => (M[d] ? M[d].peso : null)) },
    { name: 'Media 7 pesate', type: 'line', color: 'var(--s-green)', values: dates.map(d => mm[d] ?? null) },
  ], dates, 1));
  cards.push(chartCard('kcal', 'Kcal e dispendio reale', 'kcal', [
    { name: 'Kcal mangiate', type: 'bar', color: 'var(--s-blue)', values: dates.map(d => (G[d] && G[d].kcal ? G[d].kcal : null)), est: dates.map(d => Boolean(G[d] && G[d].stimato)) },
    { name: 'Dispendio reale', type: 'line', color: 'var(--s-green)', values: reale },
  ], dates, 0, true));
  cards.push(chartCard('passi', 'Passi', 'passi', [
    { name: 'Passi', type: 'bar', color: 'var(--s-blue)', values: dates.map(d => (M[d] ? M[d].passi : null)) },
  ], dates, 0));
  if (dates.some(d => M[d] && M[d].girovita != null)) {
    cards.push(chartCard('giro', 'Girovita', 'cm', [
      { name: 'Girovita', type: 'dot', color: 'var(--s-green)', values: dates.map(d => (M[d] ? M[d].girovita : null)) },
    ], dates, 1));
  }
  // la tabella: ogni valore dei grafici si legge anche senza toccarli
  const righe = dates.slice().reverse().filter(d => M[d] || G[d]).map(d => {
    const m = M[d] || {}, g = G[d] || {};
    return `<div class="dr"><span>${shortDay(d)}</span><span>${fmt(m.peso, 1)}</span><span>${g.kcal ? fmt(g.kcal) + (g.stimato ? '*' : '') : '–'}</span><span>${fmt(m.passi)}</span><span>${g.serie ? fmt(g.serie) + (g.volume ? `<small>${fmt(g.volume)} kg</small>` : '') : '–'}</span></div>`;
  });
  cards.push(`<div class="card"><h2>Giorno per giorno</h2>${righe.length
    ? `<div class="days"><div class="dr head"><span>Giorno</span><span>Peso</span><span>Kcal</span><span>Passi</span><span>Serie</span></div>${righe.join('')}</div><p class="muted small">* giorno stimato · serie e kg di palestra senza riscaldamento${conOggi() ? ' · oggi è incluso ma ancora incompleto' : ''}</p>`
    : '<div class="empty">Nessun dato in questo periodo.</div>'}</div>`);
  el.innerHTML = periodoSeg() + cards.join('');
  $$('.chart', el).forEach(c => drawChart(c));
}

const chartData = {};
function chartCard(id, title, unit, series, dates, dec, legend = series.length > 1) {
  chartData[id] = { series, dates, dec, unit };
  const leg = legend ? `<div class="legend">${series.map(s => `<span><i class="${s.type === 'line' ? 'ln' : s.type === 'dot' ? 'dot' : ''}" style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}${series.some(s => s.est && s.est.some(Boolean)) ? `<span><i class="est" style="background:var(--s-blue);color:var(--s-blue)"></i>Giorno stimato</span>` : ''}</div>` : '';
  const has = series.some(s => s.values.some(v => v != null));
  return `<div class="card"><h2>${esc(title)}<small>${esc(unit)}</small></h2>${leg}${has ? `<div class="chart" data-id="${id}"></div>` : '<div class="empty">Nessun dato in questo periodo.</div>'}</div>`;
}

/** Scala "bella" per l'asse: 4 tacche circa, da un minimo a un massimo arrotondati. */
function niceScale(min, max, zero) {
  if (zero) min = Math.min(0, min);
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  const dec = Math.min(2, (String(Math.round(step * 1e6) / 1e6).split('.')[1] || '').length);
  return { lo, hi, ticks, dec };
}

function drawChart(box) {
  const { series, dates, dec, unit } = chartData[box.dataset.id];
  const W = box.clientWidth || 320, H = 170, L = 40, R = 6, T = 8, B = 20;
  const all = series.flatMap(s => s.values.filter(v => v != null));
  const zero = series.some(s => s.type === 'bar');
  const sc = niceScale(Math.min(...all), Math.max(...all), zero);
  const n = dates.length;
  const bw = (W - L - R) / n;
  const x = i => L + bw * (i + 0.5);
  const y = v => T + (H - T - B) * (1 - (v - sc.lo) / (sc.hi - sc.lo || 1));
  const parts = [];
  sc.ticks.forEach(t => {
    parts.push(`<line class="gl" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`);
    parts.push(`<text class="ax" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${fmt(t, sc.dec)}</text>`);
  });
  parts.push(`<line class="base" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`);
  // etichette dei giorni: 4 o 5 lungo l'asse
  const every = Math.max(1, Math.ceil(n / 5));
  for (let i = n - 1; i >= 0; i -= every) parts.push(`<text class="ax" x="${x(i)}" y="${H - 5}" text-anchor="middle">${shortDay(dates[i])}</text>`);
  series.forEach(s => {
    if (s.type === 'bar') {
      const w = Math.max(1, bw - 2);
      const r = Math.min(4, w / 2);
      s.values.forEach((v, i) => {
        if (v == null) return;
        const y0 = y(Math.max(sc.lo, 0)), y1 = y(v), h = Math.max(1, y0 - y1);
        const est = s.est && s.est[i];
        // estremità arrotondata in alto, piatta sull'asse
        parts.push(`<path d="M${x(i) - w / 2},${y0} v${-(h - r)} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} v${h - r} z" fill="${s.color}"${est ? ` fill-opacity=".3" stroke="${s.color}" stroke-dasharray="3 2"` : ''}/>`);
      });
    } else if (s.type === 'line') {
      // la linea unisce anche i giorni senza dato (es. senza pesata)
      let d = '';
      s.values.forEach((v, i) => { if (v != null) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); });
      parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
    } else {
      s.values.forEach((v, i) => { if (v != null) parts.push(`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" fill-opacity=".45" stroke="var(--card)" stroke-width="2"/>`); });
    }
  });
  parts.push(`<line class="hair" id="hair-${box.dataset.id}" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>`);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(series.map(s => s.name).join(', '))}">${parts.join('')}</svg>`;
  // linea verticale e riquadro con i valori di tutte le serie nel giorno più vicino al dito
  const svg = $('svg', box), hair = $('line.hair', box), tip = $('#tip');
  const show = e => {
    const rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (W / rect.width);
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / bw)));
    if (!series.some(s => s.values[i] != null)) { hide(); return; }
    hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
    tip.innerHTML = '';
    const td = document.createElement('div'); td.className = 'td'; td.textContent = shortDay(dates[i]); tip.appendChild(td);
    series.forEach(s => {
      if (s.values[i] == null) return;
      const r = document.createElement('div'); r.className = 'tr';
      const k = document.createElement('i'); k.style.background = s.color;
      const b = document.createElement('b'); b.textContent = fmt(s.values[i], dec) + ' ' + unit + (s.est && s.est[i] ? ' (stimato)' : '');
      const nm = document.createElement('span'); nm.className = 'muted'; nm.textContent = s.name;
      r.append(k, b, nm); tip.appendChild(r);
    });
    tip.hidden = false;
    const tx = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, e.clientX - tip.offsetWidth / 2));
    tip.style.left = tx + 'px';
    tip.style.top = Math.max(8, rect.top - tip.offsetHeight - 6) + 'px';
  };
  const hide = () => { hair.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('pointercancel', hide);
}

/* ------------------------------------------------------------------ */
/* Vista Impostazioni                                                  */
/* ------------------------------------------------------------------ */

/*
 * Collegamento (URL e token): una volta collegati il riquadro resta nascosto, così non si tocca per errore.
 * Lo apre "Modifica collegamento", in fondo alle Impostazioni; se l'app non è collegata è in cima, già aperto.
 */
let cfgAperto = false;
function drawCfg() {
  const card = $('#cfgCard'), btn = $('#cfgOpen'), ok = configured();
  if (!cfgAperto) {
    if (!ok && card.previousElementSibling) $('#view-settings').prepend(card);
    if (ok && btn.nextElementSibling !== card) btn.after(card);
  }
  card.hidden = ok && !cfgAperto;
  btn.hidden = !ok;
  btn.textContent = cfgAperto ? 'Chiudi senza salvare' : '✎ Modifica collegamento';
}
function toggleCfg() {
  cfgAperto = !cfgAperto;
  $('#cfgUrl').value = state.cfg.url;
  $('#cfgToken').value = state.cfg.token;
  $('#cfgStatus').textContent = '';
  drawCfg();
  if (cfgAperto) $('#cfgCard').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderSettings() {
  drawCfg();
  $('#cfgUrl').value = state.cfg.url;
  $('#cfgToken').value = state.cfg.token;
  const i = imp();
  const li = (k, v) => `<div class="li"><span>${k}</span><b>${v}</b></div>`;
  $('#impList').innerHTML = state.data ? [
    li('Sesso', esc(i.sesso || '–')),
    li('Anno di nascita', i.annoNascita || '–'),
    li('Altezza', i.altezza ? fmt(i.altezza) + ' cm' : '–'),
    li('Finestra di calcolo', fmt(i.finestra) + ' giorni'),
    li('Pesate minime', fmt(i.pesateMin)),
    li('Kcal per kg', fmt(i.kcalKg)),
    li('Fattore base', fmt(i.fattore, 2)),
    li('Kcal per passo e kg', fmt(i.kcalPasso, 4)),
    li('Kcal per serie e kg', fmt(i.kcalSerie ?? 0.1, 2)),
    li('Cambio giorno', 'alle ' + (i.cambioGiorno ?? 5)),
    li('Misure di girovita minime', fmt(i.giroMin ?? 4)),
  ].join('') : '<div class="empty">Collega lo script per leggerli.</div>';
  $('#appVersion').textContent = APP_VERSION;
  updateSyncDot();
}

function switchView(v) {
  state.view = v;
  cfgAperto = false;
  $$('.view').forEach(s => { s.hidden = s.id !== 'view-' + v; });
  $$('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('#tip').hidden = true;
  $('main').scrollTop = 0;
  render();
}

/* ------------------------------------------------------------------ */
/* Avvio                                                               */
/* ------------------------------------------------------------------ */

function bind() {
  $$('.tabbar button').forEach(b => { b.onclick = () => switchView(b.dataset.view); });
  $('#dayPrev').onclick = () => { state.day = addDays(state.day, -1); renderToday(); };
  $('#dayNext').onclick = () => { if (state.day < todayStr()) { state.day = addDays(state.day, 1); renderToday(); } };
  // "Con oggi": statistiche e storico includono subito il giorno in corso, ricopiando ora Nutrition e palestra
  $('main').addEventListener('click', e => {
    const b = e.target.closest('.periodo-seg button');
    if (!b) return;
    const oggi = b.dataset.p === 'oggi';
    if (oggi === conOggi()) return;
    state.conOggi = oggi ? todayStr() : '';
    store.set('conOggi', state.conOggi);
    render();
    if (oggi) {
      // rotella su "Con oggi" finché arrivano i dati (classe sulla radice: i pulsanti si ridisegnano)
      document.documentElement.classList.add('agg-oggi');
      flush();
      Promise.all([attendi().then(() => loadData({ sync: true, showToast: true })), pausa(500)])
        .finally(() => document.documentElement.classList.remove('agg-oggi'));
    }
  });
  $$('#rangeSeg button').forEach(b => { b.onclick = () => { state.range = Number(b.dataset.r); store.set('range', state.range); renderHistory(); }; });
  $('#cfgOpen').onclick = toggleCfg;
  $('#cfgSave').onclick = e => conRotella(e.currentTarget, 'Collego…', async () => {
    cfgAperto = true; // resta in vista finché il collegamento non riesce
    state.cfg = { url: $('#cfgUrl').value.trim(), token: $('#cfgToken').value.trim() };
    store.set('cfg', state.cfg);
    $('#cfgStatus').textContent = 'Provo il collegamento…';
    try {
      const data = await api('ping');
      $('#cfgStatus').textContent = `Collegato a "${data.sheet}".`;
      flush();
      await loadData({ sync: true, showToast: true });
      cfgAperto = false;
      drawCfg();
    } catch (err) {
      $('#cfgStatus').textContent = 'Errore: ' + err.message;
    }
  });
  $('#syncNow').onclick = e => conRotella(e.currentTarget, 'Aggiorno…', async () => {
    if (!configured()) { toast('Prima collega lo script'); return; }
    await flush();
    await attendi();
    await loadData({ sync: true, showToast: true });
  });
  window.addEventListener('online', () => { updateSyncDot(); flush(); });
  window.addEventListener('offline', updateSyncDot);
  window.addEventListener('resize', () => { if (state.view === 'history') renderHistory(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    flush();
    if (!editing()) render();
    refresh();
  });
}

/* Tastiera sovrapposta su Chrome Android (API VirtualKeyboard): niente lampo né salti del layout */
function setupKeyboard() {
  const vk = navigator.virtualKeyboard;
  if (!vk) return;
  try { vk.overlaysContent = true; } catch { return; }
  document.documentElement.classList.add('vk');
  const sync = () => document.documentElement.style.setProperty('--kb', (vk.boundingRect ? vk.boundingRect.height : 0) + 'px');
  vk.addEventListener('geometrychange', sync);
  sync();
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (!el.matches || !el.matches('input')) return;
    setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350);
  });
}

function init() {
  setupKeyboard();
  bind();
  render();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => reg.update()).catch(() => {});
    // versione nuova: ricarico subito, se non stai scrivendo (e solo se c'era già una versione attiva)
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || editing()) return;
      reloaded = true;
      location.reload();
    });
  }
  if (!configured()) { switchView('settings'); return; }
  flush();
  refresh();
}

init();
