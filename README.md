# Turboanalisi

App personale che unisce dieta (Nutrition Panel), palestra (Scheda allenamento), peso, girovita e passi, e stima il dispendio energetico con una previsione del peso.

App: https://dukko90.github.io/health-app/ (PWA, da installare con Chrome su Android).

- `index.html`, `app.js`, `stime.js`, `styles.css`, `sw.js`: l'app, senza build.
- `apps-script/Code.gs`: backend Apps Script legato al foglio "Turboanalisi" (Drive, cartella [2.4] Turboanalisi).

## Test

- `node tests/backend.test.js`: lo script su fogli simulati.
- `node tests/stime.test.mjs`: le stime dell'app danno gli stessi numeri della Dashboard del foglio.
- `node tests/e2e.cjs [cartella-screenshot]`: l'app in Chromium collegata al vero Code.gs su fogli simulati.

Ad ogni rilascio incrementa `APP_VERSION` in `app.js` e `VERSION` in `sw.js`.

## Come si calcola

- **Periodo**: le statistiche e lo storico si fermano a ieri, perché il giorno in corso è incompleto.
- **Dispendio reale**: kcal medie della finestra (28 giorni fino a ieri) meno 7.700 kcal per ogni kg di variazione del peso, presa dalla retta di regressione delle pesate.
- **Dispendio da formula**: metabolismo basale (Mifflin-St Jeor) × fattore base, più passi e allenamento coi pesi (MET).
- **Previsione**: peso di tendenza più la variazione settimanale per il numero di settimane.

Le stesse regole stanno nella Dashboard del foglio e nell'app: se ne cambi una, cambia anche l'altra.

## Installazione dello script

1. Apri il foglio Turboanalisi, Estensioni > Apps Script, incolla `Code.gs`.
2. Esegui `setup()` e copia il token dal registro.
3. Esegui `test()`: alla prima esecuzione concedi l'accesso agli altri fogli.
4. Esegui `installaTrigger()`.
5. Esegui il deployment > Nuovo deployment > Applicazione web (esegui come: me, accesso: chiunque) e copia l'URL.
