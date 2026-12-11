# Turboanalisi

App personale che unisce dieta (Nutrition Panel), palestra (Scheda allenamento), peso, girovita e passi, e stima il dispendio energetico con una previsione del peso.

App: https://dukko90.github.io/health-app/ (PWA, da installare con Chrome su Android).

- `index.html`, `app.js`, `stime.js`, `styles.css`, `sw.js`: l'app, senza build.
- `apps-script/Code.gs`: backend Apps Script legato al foglio "Turboanalisi" (Drive, cartella [2.4] Turboanalisi).

## Test

- `node tests/backend.test.js`: lo script su fogli simulati.
- `node tests/stime.test.mjs`: le stime dell'app danno gli stessi numeri della Dashboard del foglio.
- `node tests/e2e.cjs [cartella-screenshot]`: l'app in Chromium collegata al vero Code.gs su fogli simulati.
  Playwright è installato una volta sola in `~/.local/lib/node_modules` (`NODE_PATH` in `~/.bashrc`); il test usa Brave se c'è, oppure il browser in `CHROME`.

Ad ogni rilascio incrementa `APP_VERSION` in `app.js` e `VERSION` in `sw.js`.

## Come si calcola

- **Periodo**: le statistiche e lo storico si fermano a ieri, perché il giorno in corso è incompleto. Il selettore **Con oggi** in cima alle viste Oggi e Storico (la scelta è una sola per entrambe) li fa arrivare subito al giorno in corso (e ricopia Nutrition e palestra); vale fino al cambio giorno, poi torna "Fino a ieri". La Dashboard del foglio resta sempre fino a ieri.
- **Medie del periodo** (Storico): kcal, proteine, carboidrati e grassi sui giorni con il diario compilato (stimati compresi, contati a parte), passi sui giorni in cui sono stati inseriti.
- **Dispendio reale**: kcal medie della finestra (28 giorni fino a ieri) meno 7.700 kcal per ogni kg di variazione del peso, presa dalla retta di regressione delle pesate.
- **Storico, giorno per giorno**: la palestra è contata in serie allenanti (riscaldamento escluso), con sotto i kg sollevati. I kg sono la colonna *Volume* del foglio della palestra: contano il peso corporeo negli esercizi a corpo libero e il doppio con manubri e monolaterali.
- **Dispendio da formula**: metabolismo basale (Mifflin-St Jeor) × fattore base, più passi e allenamento coi pesi. L'allenamento si conta a serie allenanti (riscaldamento escluso): 0,1 kcal per kg di peso per serie, cioè circa 9 kcal a serie a 90 kg, pause comprese. La durata non si usa, perché dipende da quanto sono lunghe le pause.
- **Previsione**: peso di tendenza più la variazione settimanale per il numero di settimane.
- **Composizione corporea**: % di grasso con la Relative Fat Mass (Woolcott e Bergman 2018: 64 per gli uomini, 76 per le donne, meno 20 × altezza / girovita), sul girovita di tendenza. La variazione settimanale di grasso viene da come cambiano insieme peso e girovita; la massa magra è il resto. Sotto 0,1 kg a settimana un valore conta come fermo. Servono almeno 4 misure di girovita su 14 giorni. Il valore assoluto ha un margine di circa 5 punti; la direzione è più affidabile.

Le stesse regole stanno nella Dashboard del foglio e nell'app: se ne cambi una, cambia anche l'altra.

## Installazione dello script

1. Apri il foglio Turboanalisi, Estensioni > Apps Script, incolla `Code.gs`.
2. Esegui `setup()` e copia il token dal registro.
3. Esegui `test()`: alla prima esecuzione concedi l'accesso agli altri fogli.
4. Esegui `installaTrigger()`.
5. Esegui il deployment > Nuovo deployment > Applicazione web (esegui come: me, accesso: chiunque) e copia l'URL.
