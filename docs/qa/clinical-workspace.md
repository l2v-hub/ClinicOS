# Collaudo della nuova interfaccia ClinicOS

`npm run quality-gate:clinical-workspace` verifica la compilazione TypeScript e Vite con il backend isolato. I controlli di configurazione impediscono il targeting della produzione in Vercel. Il [censimento API](../../scripts/api-inventory.mjs) è uno script di lettura e si esegue a parte.

## Unica fase end-to-end

Sul ramo della nuova interfaccia, il job GitHub `browser-e2e` riusa il percorso di ingresso già presente. Avvia la vera applicazione, il backend e PostgreSQL con dati sintetici e usa un provider OCR simulato. Su desktop e tablet il percorso verifica caricamento, ripresa dell’import, revisione, conferma, salvataggio e rilettura della cartella. Gli altri rami continuano a usare lo stesso test con la variante ordinaria.

Prima di condividere la preview protetta, ripetere una prova completa in una singola sessione di collaudo con il backend development. Usare la lettera sintetica di Alma Collaudo. Dall’ingresso arrivare alla cartella, verificare terapia, scala insulinica, allergie e documento, quindi rientrare nella cartella per controllare i dati salvati. Verificare che un profilo privo di permesso non possa eseguire un’operazione riservata. Annotare nello stesso resoconto la revisione, l’URL, i passaggi e le conferme rispetto alla versione attuale.
