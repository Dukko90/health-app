// Prova end-to-end: l'app vera in Chromium, collegata al vero Code.gs che gira su fogli simulati.
// node tests/e2e.cjs [cartella-screenshot]
const path = require('path');
const assert = require('assert');
const { Sheet, SS, contesto, d } = require('./fake-sheets');
const { avvia, contatore, SCRIPT_URL } = require('./e2e-base.cjs');

const ROOT = path.join(__dirname, '..');
const SHOTS = process.argv[2] || '';

/* ---------- dati simulati: 6 settimane fino a ieri ---------- */
function iso(dt) { return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`; }
const oggi = new Date(); if (oggi.getHours() < 5) oggi.setDate(oggi.getDate() - 1);
const giorno = k => { const x = new Date(oggi); x.setDate(x.getDate() - k); return x; };
const misure = [['Data', 'Peso (kg)', 'Girovita (cm)', 'Passi', 'Note']];
// le schede Giorni di Nutrition e della palestra, come le scrivono i loro script
const dieta = [['Data', 'Kcal', 'Proteine', 'Carboidrati', 'Lipidi', 'Stimato', 'Creatina (g)', 'Voci']];
const palestra = [['Data', 'Allenamenti', 'Serie', 'Volume (kg)', 'Minuti']];
for (let k = 42; k >= 1; k--) {
  const dt = giorno(k);
  const peso = 82 - (42 - k) * 0.045 + Math.sin(k * 1.7) * 0.35; // cala circa 0,3 kg a settimana con oscillazioni
  if (k % 7 !== 3) misure.push([d(iso(dt)), Math.round(peso * 10) / 10, k % 7 === 0 ? 92 - (42 - k) * 0.05 : '', 7000 + (k * 997) % 5000, '']);
  dieta.push([d(iso(dt)), 1500 + (k * 37) % 400 + 700, 110, 230, 65, k % 9 === 0 ? 'sì' : '', 0, 2]);
  if (k % 2 === 0) palestra.push([d(iso(dt)), 1, 11, 11 * 60 * 8, 75]); // 12 serie, una di riscaldamento
}
const imp = [];
for (let i = 0; i < 20; i++) imp[i] = [];
Object.assign(imp, { 3: ['Sesso', 'M'], 4: ['Anno', 1998], 5: ['Altezza', 178], 8: ['F', 28], 9: ['P', 7], 10: ['K', 7700], 11: ['F', 1.15], 12: ['P', 0.0005], 13: ['M', 5], 14: ['C', 5], 15: ['G', 4], 17: ['N', 'NUT'], 18: ['G', 'GYM'], 19: ['S', ''] });
const fogli = {
  turbo: new SS('Turboanalisi', { Misure: new Sheet('Misure', misure, 400), Giorni: new Sheet('Giorni', [['Data']], 400), Impostazioni: new Sheet('Impostazioni', imp, 20) }),
  NUT: new SS('Nutrition', { Giorni: new Sheet('Giorni', dieta) }),
  GYM: new SS('Gym', { Giorni: new Sheet('Giorni', palestra) }),
};
const gs = contesto(fogli);
const misureFoglio = () => fogli.turbo.sheets.Misure.data.slice(1).filter(r => r.some(v => v !== '' && v !== undefined));
const iso0 = iso(oggi);

(async () => {
  const app = await avvia(ROOT, gs);
  const ok = contatore();
  const chiamate = app.chiamate;
  for (const scheme of ['light', 'dark']) {
    const page = await app.pagina(scheme, { shots: Boolean(SHOTS) });
    const errori = page.errori;
    await page.goto(app.base);
    if (scheme === 'light') {
      // primo avvio: si apre Impostazioni
      assert.ok(await page.isVisible('#view-settings'));
      await page.fill('#cfgUrl', SCRIPT_URL);
      await page.fill('#cfgToken', 'segreto');
      await page.click('#cfgSave');
      await page.waitForFunction(() => document.querySelector('#cfgStatus').textContent.includes('Collegato'));
      await page.waitForFunction(() => document.querySelectorAll('#impList .li').length === 11);
      assert.ok(chiamate.includes('sync'));
      ok('collegamento allo script e prima sincronizzazione da Nutrition e palestra');
      assert.ok(fogli.turbo.sheets.Giorni.getLastRow() > 40);
      ok('scheda Giorni riempita dallo script (' + (fogli.turbo.sheets.Giorni.getLastRow() - 1) + ' giorni)');
    } else {
      await page.evaluate(([u]) => localStorage.setItem('ta:cfg', JSON.stringify({ url: u, token: 'segreto' })), [SCRIPT_URL]);
      await page.reload();
    }
    await page.click('.tabbar button[data-view="today"]');
    await page.waitForSelector('.hero b');
    const hero = await page.textContent('.hero b');
    assert.ok(/^\d,\d{3}$/.test(hero.trim()), 'dispendio reale: ' + hero);
    if (scheme === 'light') ok('riepilogo con dispendio reale ' + hero.trim() + ' kcal');
    assert.ok((await page.textContent('#summary .hero-sub')).includes('grasso e massa magra'));
    assert.ok(!(await page.isVisible('#summary .avviso')));
    if (scheme === 'light') ok('dispendio da grasso e massa magra (4 misure di girovita), nessun avviso con dati sufficienti');
    const comp = (await page.textContent('.hero-txt')).trim();
    const grasso = await page.evaluate(() => [...document.querySelectorAll('.stat')].find(x => x.textContent.includes('Massa grassa stimata')).querySelector('b').textContent);
    assert.ok(comp.length > 3 && /^\d+%$/.test(grasso.trim()), comp + ' ' + grasso);
    if (SHOTS) await page.locator('#summary').screenshot({ path: path.join(SHOTS, `riepilogo-${scheme}.png`) });
    if (SHOTS) await page.locator('#composizione').screenshot({ path: path.join(SHOTS, `composizione-${scheme}.png`) });
    if (scheme === 'light') ok(`composizione dal girovita: ${comp}, massa grassa ${grasso.trim()}`);

    if (scheme === 'light') {
      // la tastiera non si apre da sola
      assert.notStrictEqual(await page.evaluate(() => document.activeElement.tagName), 'INPUT');
      ok('nessun campo prende il fuoco da solo');
      const heroPrima = await page.textContent('.hero b');
      // oggi non c'è peso: il primo + propone l'ultima pesata, il secondo aggiunge 0,1
      const ultimo = misureFoglio().filter(r => r[1] !== '').pop()[1];
      await page.click('.entry-row[data-k="peso"] button[data-d="1"]');
      await page.click('.entry-row[data-k="peso"] button[data-d="1"]');
      await page.waitForFunction(() => !document.querySelector('#syncDot').classList.contains('pending'));
      const riga = misureFoglio().find(r => gs.cellDate_(r[0]) === iso0);
      assert.ok(riga, 'riga di oggi nel foglio');
      assert.strictEqual(riga[1], Math.round((ultimo + 0.1) * 100) / 100);
      ok(`+ due volte: peso ${riga[1]} salvato nel foglio (ultimo era ${ultimo})`);
      // pesata con due decimali: né arrotondata nel foglio né nell'app
      await page.fill('.entry-row[data-k="peso"] input', '81.37');
      await page.press('.entry-row[data-k="peso"] input', 'Enter');
      await page.waitForFunction(() => !document.querySelector('#syncDot').classList.contains('pending'));
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[1], 81.37);
      assert.strictEqual(await page.inputValue('.entry-row[data-k="peso"] input'), '81.37');
      ok('pesata 81.37 salvata e mostrata con due decimali');
      // scrittura a mano con la virgola
      await page.click('.entry-row[data-k="girovita"] input');
      assert.strictEqual(await page.evaluate(() => document.activeElement.selectionEnd - document.activeElement.selectionStart), 0);
      await page.keyboard.type('90,5');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('#syncDot').classList.contains('pending'));
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[2], 90.5);
      ok('girovita scritto a mano con la virgola: 90,5 nel foglio');
      // valore assurdo rifiutato
      await page.fill('.entry-row[data-k="passi"] input', '999999');
      await page.press('.entry-row[data-k="passi"] input', 'Enter');
      assert.strictEqual(await page.inputValue('.entry-row[data-k="passi"] input'), '');
      ok('passi fuori intervallo rifiutati');
      // senza rete: la modifica resta in coda e parte al ritorno
      app.rete(false);
      await page.fill('.entry-row[data-k="passi"] input', '8500');
      await page.press('.entry-row[data-k="passi"] input', 'Enter');
      await page.waitForTimeout(300); // il primo invio fallisce (niente rete) prima della seconda modifica, che così si fonde
      await page.fill('.entry-row[data-k="passi"] input', '9000');
      await page.press('.entry-row[data-k="passi"] input', 'Enter');
      await page.waitForTimeout(300);
      assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ta:outbox')).length), 1, 'modifiche fuse in una');
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[3], '');
      app.rete(true);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('ta:outbox')).length === 0);
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[3], 9000);
      assert.strictEqual(await page.textContent('.hero b'), heroPrima);
      ok('le misure di oggi non cambiano le statistiche, che si fermano a ieri');
      ok('offline: due modifiche fuse in coda, inviate al ritorno della rete (9.000 passi)');
      // "Con oggi": le statistiche includono subito il giorno in corso e ricopiano Nutrition e palestra
      chiamate.length = 0;
      await page.click('#summary .periodo-seg button[data-p="oggi"]');
      await page.waitForSelector('#toast:not([hidden])');
      assert.ok(chiamate.includes('sync'), 'sincronizzazione chiesta');
      assert.ok((await page.textContent('.hero-sub')).includes('fino a oggi'));
      assert.notStrictEqual(await page.textContent('.hero b'), heroPrima, 'la pesata di oggi entra nella stima');
      assert.strictEqual(await page.evaluate(() => localStorage.getItem('ta:conOggi')), JSON.stringify(iso0));
      if (SHOTS) await page.locator('#summary').screenshot({ path: path.join(SHOTS, 'riepilogo-con-oggi-light.png') });
      ok('Con oggi: stima ricalcolata col giorno in corso (' + (await page.textContent('.hero b')).trim() + ' kcal) e dati ricopiati');
      await page.click('#summary .periodo-seg button[data-p="ieri"]');
      assert.strictEqual(await page.textContent('.hero b'), heroPrima);
      ok('Fino a ieri: si torna alla stima di prima');
      // giorno precedente: misura dimenticata in mezzo, in ordine
      await page.click('#dayPrev');
      await page.click('#dayPrev');
      await page.click('#dayPrev');
      assert.ok((await page.textContent('#dayLabel')).length > 4);
      // svuotare un campo: toast con Annulla
      await page.click('#dayNext'); await page.click('#dayNext'); await page.click('#dayNext');
      await page.fill('.entry-row[data-k="girovita"] input', '');
      await page.press('.entry-row[data-k="girovita"] input', 'Enter');
      await page.waitForSelector('#toast:not([hidden]) button');
      await page.waitForFunction(() => !document.querySelector('#syncDot').classList.contains('pending'));
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[2], '');
      await page.click('#toast button');
      await page.waitForFunction(() => !document.querySelector('#syncDot').classList.contains('pending'));
      await page.waitForTimeout(200);
      assert.strictEqual(misureFoglio().find(r => gs.cellDate_(r[0]) === iso0)[2], 90.5);
      ok('girovita tolto e rimesso con Annulla');
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `oggi-${scheme}.png`), fullPage: false });

    await page.click('.tabbar button[data-view="history"]');
    await page.waitForSelector('.chart svg');
    const grafici = await page.$$eval('.chart svg', s => s.length);
    assert.ok(grafici >= 3);
    // medie del periodo: kcal e proteine sui giorni con il diario, passi sui giorni con i passi
    const medie = await page.$$eval('#charts .medie .stat b', b => b.map(x => x.textContent.trim()));
    {
      const fine = new Date(oggi); fine.setDate(fine.getDate() - 1);
      const inizio = new Date(fine); inizio.setDate(inizio.getDate() - 27);
      const dentro = dt => dt >= iso(inizio) && dt <= iso(fine);
      const G = gs.handle_({ action: 'bootstrap', token: 'segreto' }).giorni.filter(g => dentro(g.data) && g.kcal > 0);
      const P = misureFoglio().map(r => [gs.cellDate_(r[0]), r[3]]).filter(([dt, v]) => dentro(dt) && v !== '');
      const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      const f = n => Math.round(n).toLocaleString('en-US', { useGrouping: 'always' });
      assert.deepStrictEqual(medie, [f(avg(G.map(g => g.kcal))), f(avg(P.map(([, v]) => v))), ...['p', 'c', 'l'].map(k => f(avg(G.map(g => g[k]))) + ' g')]);
    }
    if (scheme === 'light') {
      ok(grafici + ' grafici disegnati');
      ok(`medie del periodo: ${medie.join(' · ')} (kcal, passi, proteine, carboidrati, grassi)`);
      const box = await page.locator('.chart').first().boundingBox();
      await page.mouse.move(box.x + box.width - 20, box.y + 60);
      assert.ok(await page.isVisible('#tip'));
      ok('tocco sul grafico: riquadro con i valori del giorno');
      await page.click('#rangeSeg button[data-r="91"]');
      await page.waitForSelector('.chart svg');
      ok('cambio periodo a 3 mesi');
      const palestra = await page.$$eval('.days .dr:not(.head) span:last-child', x => x.map(e => e.textContent));
      assert.ok(palestra.includes('115,280 kg'), palestra.join(' '));
      assert.ok(palestra.every(x => !x.includes("'")));
      if (SHOTS) await page.locator('.days').screenshot({ path: path.join(SHOTS, 'giorni-light.png') });
      ok('giorno per giorno: palestra in serie e kg, non in minuti');
      const pesi = await page.$$eval('.days .dr:not(.head) span:nth-child(2)', x => x.map(e => e.textContent));
      assert.ok(pesi.filter(p => p !== '–').every(p => /^\d+\.\d\d$/.test(p)), pesi.join(' '));
      ok('pesate nella tabella con due decimali');
      // selettore anche nello storico: "Con oggi" aggiunge il giorno in corso alla tabella
      const righe = () => page.$$eval('.days .dr:not(.head)', r => r.length);
      const primaR = await righe();
      await page.click('#charts .periodo-seg button[data-p="oggi"]');
      await page.waitForSelector('#charts .periodo-seg button[data-p="oggi"].on');
      assert.strictEqual(await righe(), primaR + 1);
      assert.ok((await page.textContent('#charts')).includes('oggi è incluso'));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'storico-con-oggi-light.png') });
      await page.click('#charts .periodo-seg button[data-p="ieri"]');
      assert.strictEqual(await righe(), primaR);
      await page.click('.tabbar button[data-view="today"]');
      assert.ok(await page.isVisible('#summary .periodo-seg button[data-p="ieri"].on'));
      await page.click('.tabbar button[data-view="history"]');
      ok('selettore nello storico: oggi aggiunto e tolto, stessa scelta della vista Oggi');
      await page.click('#rangeSeg button[data-r="28"]');
    }
    if (SHOTS) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: path.join(SHOTS, `storico-${scheme}.png`), fullPage: true });
    }
    await page.click('.tabbar button[data-view="settings"]');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `impostazioni-${scheme}.png`) });
    // nessuna scrittura verso le fonti, nessun errore in pagina
    assert.deepStrictEqual(errori, []);
    if (scheme === 'light') ok('nessun errore JavaScript');
    await page.context().close();
  }
  // creatina iniziata 10 giorni fa: il dispendio reale è segnato come non ancora affidabile
  fogli.NUT.sheets.Giorni.data.forEach((r, i) => { if (i && r[0] >= d(iso(giorno(10)))) r[6] = 5; });
  assert.ok(gs.handle_({ action: 'sync', token: 'segreto' }).ok);
  for (const scheme of ['light', 'dark']) {
    const page = await app.pagina(scheme, { shots: Boolean(SHOTS) });
    await page.goto(app.base);
    await page.evaluate(([u]) => localStorage.setItem('ta:cfg', JSON.stringify({ url: u, token: 'segreto' })), [SCRIPT_URL]);
    await page.reload();
    await page.waitForSelector('#summary .avviso');
    const testo = await page.textContent('#summary .avviso');
    assert.ok(/non ancora affidabile/.test(testo) && /Creatina dal \d+ \w{3}/.test(testo), testo);
    assert.ok((await page.textContent('.hero b')).startsWith('≈'));
    if (SHOTS) await page.locator('#summary').screenshot({ path: path.join(SHOTS, `riepilogo-avviso-${scheme}.png`) });
    if (scheme === 'light') ok('creatina iniziata da 10 giorni: avviso "stima non ancora affidabile"');
    assert.deepStrictEqual(page.errori, []);
    await page.context().close();
  }
  await app.chiudi();
  console.log(`\n${ok.totale()} controlli end-to-end superati`);
})().catch(e => { console.error(e); process.exit(1); });
