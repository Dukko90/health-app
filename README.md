# Turboanalisi

App personale che unisce dieta (Nutrition Panel), palestra (Scheda allenamento), peso, girovita e passi, e stima il dispendio energetico con una previsione del peso.

App: https://dukko90.github.io/health-app/ (PWA, da installare con Chrome su Android).

- `index.html`, `app.js`, `stime.js`, `styles.css`, `sw.js`: l'app, senza build.
- `apps-script/Code.gs` e `apps-script/Comune.gs`: backend Apps Script legato al foglio "Turboanalisi" (Drive, cartella [2.4] Turboanalisi). `Comune.gs` e `comune.js` sono comuni alle tre app (vedi sotto).

## Da dove vengono i dati di dieta e palestra

Nutrition Panel e la Scheda allenamento tengono ciascuno una scheda **Giorni**, una riga per giorno, scritta dal proprio script con le proprie regole (giorni stimati, creatina; serie senza riscaldamento, volume, minuti; giorno che cambia alle 5). Turboanalisi legge solo quelle due schede, **cercando le colonne per nome**:

| Foglio | Colonne lette |
|---|---|
| Nutrition Panel 2.0 → Giorni | Data, Kcal, Proteine, Carboidrati, Lipidi, Stimato, Creatina (g) (facoltativa) |
| Scheda allenamento 2.0 → Giorni | Data, Serie, Volume (kg), Minuti |

Se una scheda o una colonna manca, la sincronizzazione si ferma con un errore chiaro e la scheda Giorni di Turboanalisi resta com'era. La palestra, a sua volta, legge il peso da Turboanalisi (scheda Misure, colonne A e B).

## Test

- `node tests/backend.test.js`: lo script su fogli simulati.
- `node tests/stime.test.mjs`: le stime dell'app danno gli stessi numeri della Dashboard del foglio.
- `node tests/e2e.cjs [cartella-screenshot]`: l'app in Chromium collegata al vero Code.gs su fogli simulati.
- `node tests/integrazione.test.js`: le tre app insieme. Gli script veri di Nutrition e della palestra (dai repository accanto, in `~/Projects`) scrivono le loro schede Giorni e lo script di Turboanalisi le legge; la palestra legge il peso da Turboanalisi.
  Playwright è installato una volta sola in `~/.local/lib/node_modules` (`NODE_PATH` in `~/.bashrc`); il test usa Brave se c'è, oppure il browser in `CHROME`.

Ad ogni rilascio incrementa `APP_VERSION` in `app.js` e `VERSION` in `sw.js`.

## Come si calcola

- **Periodo**: le statistiche e lo storico si fermano a ieri, perché il giorno in corso è incompleto. Il selettore **Con oggi** in cima alle viste Oggi e Storico (la scelta è una sola per entrambe) li fa arrivare subito al giorno in corso (e ricopia Nutrition e palestra); vale fino al cambio giorno, poi torna "Fino a ieri". La Dashboard del foglio resta sempre fino a ieri.
- **Medie del periodo** (Storico): kcal, proteine, carboidrati e grassi sui giorni con il diario compilato (stimati compresi, contati a parte), passi sui giorni in cui sono stati inseriti.
- **Dispendio reale**: kcal medie della finestra (28 giorni fino a ieri) meno l'energia guadagnata o persa dal corpo.
  - Con la tendenza del girovita (vedi *Composizione corporea*): 7.700 kcal per kg di grasso e **1.000 kcal per kg di massa magra**, che è soprattutto acqua (muscolo, glicogeno e l'acqua trattenuta dalla creatina). Così chi riprende ad allenarsi o comincia la creatina non vede un dispendio troppo basso perché il peso sale d'acqua.
  - Senza: 7.700 kcal per ogni kg di variazione del peso, presa dalla retta di regressione delle pesate.
- **Stima non ancora affidabile**: l'app lo segnala sopra il dispendio reale (numero in grigio con ≈) quando le pesate della finestra coprono meno di 3 settimane, oppure quando creatina o allenamenti sono iniziati da meno di 4 settimane (dopo almeno 3 settimane di pausa, o dall'inizio dei dati). La creatina arriva dalla colonna *Creatina (g)* della scheda Giorni di Nutrition ed è copiata nella colonna J della scheda Giorni di Turboanalisi. L'avviso c'è solo nell'app.
- **Storico, giorno per giorno**: la palestra è contata in serie allenanti (riscaldamento escluso), con sotto i kg sollevati. I kg vengono dalla scheda Giorni della palestra, calcolati come la colonna *Volume*: contano il peso corporeo negli esercizi a corpo libero e il doppio con manubri e monolaterali.
- **Dispendio da formula**: metabolismo basale (Mifflin-St Jeor) × fattore base, più passi e allenamento coi pesi. L'allenamento si conta a serie allenanti (riscaldamento escluso): 0,1 kcal per kg di peso per serie, cioè circa 9 kcal a serie a 90 kg, pause comprese. La durata non si usa, perché dipende da quanto sono lunghe le pause.
- **Previsione**: peso di tendenza più la variazione settimanale per il numero di settimane.
- **Composizione corporea**: % di grasso con la Relative Fat Mass (Woolcott e Bergman 2018: 64 per gli uomini, 76 per le donne, meno 20 × altezza / girovita), sul girovita di tendenza. La variazione settimanale di grasso viene da come cambiano insieme peso e girovita; la massa magra è il resto. Sotto 0,1 kg a settimana un valore conta come fermo. Servono almeno 4 misure di girovita su 14 giorni. Il valore assoluto ha un margine di circa 5 punti; la direzione è più affidabile.

Le stesse regole stanno nella Dashboard del foglio e nell'app: se ne cambi una, cambia anche l'altra.

## Installazione dello script

1. Apri il foglio Turboanalisi, Estensioni > Apps Script, incolla `Code.gs` e, in un secondo file, `Comune.gs`.
2. Esegui `setup()` e copia il token dal registro.
3. Esegui `test()`: alla prima esecuzione concedi l'accesso agli altri fogli.
4. Esegui `installaTrigger()`.
5. Esegui il deployment > Nuovo deployment > Applicazione web (esegui come: me, accesso: chiunque) e copia l'URL.

## File comuni alle tre app

Nutrition Panel, Gym Tracker e Turboanalisi condividono alcuni file, **identici nei tre repository** (che stanno uno accanto all'altro, in `~/Projects`):

| File | Cosa contiene |
|---|---|
| `comune.js` | Interfaccia: avvisi (toast), rotella dei pulsanti, pannello dal basso trascinabile, tastiera, date, salvataggio locale |
| `apps-script/Comune.gs` | Backend: token, richieste POST, lock, lettura dei valori, backup settimanale, scheda Giorni |
| `tests/fake-sheets.js`, `tests/e2e-base.cjs` | Fogli Google simulati e base delle prove nel browser |
| `strumenti/comune.sh`, `strumenti/togli-funzioni.py` | Controllo delle copie e strumento di pulizia |

Si cambiano in un repository e si ricopiano negli altri con `strumenti/comune.sh copia`; `strumenti/comune.sh` da solo controlla che siano uguali. Le funzioni che dipendono dall'app restano nel suo `app.js` / `Code.gs`.
