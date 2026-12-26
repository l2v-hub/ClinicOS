# Anteprima della nuova interfaccia ClinicOS

Il percorso di collaudo usa la variante completa dell’applicazione di ClinicOS. La variante con il PDF sintetico rimane disponibile per dimostrare la revisione dopo l’import. La variante completa usa le stesse schermate, chiamate API e regole dei ruoli dell’applicazione.

## Versione attuale e ripristino

La nuova interfaccia è la build ordinaria di [ClinicOS](https://clinicos-eosin.vercel.app/). Il link `/NewUI` rimanda alla pagina iniziale. La build usa il backend e i profili correnti. Per un ripristino, verificare la compatibilità con il backend in esercizio e selezionare il deployment precedente nel progetto Vercel. Il riferimento storico della versione prima della nuova interfaccia è il tag `archive/clinicos-current-600e39d`.

## Distribuzione protetta

Eseguire il gate locale, poi pubblicare una build del solo frontend sul progetto isolato, con il commit esatto:

```sh
npm run quality-gate:clinical-workspace
bash scripts/quality-gate/deploy-clinical-workspace-preview.sh --deploy "$(git rev-parse HEAD)"
```

Lo script richiede Vercel CLI e `VERCEL_TOKEN` configurato nell’ambiente. Verifica progetto, protezione SSO, revisione e destinazione. Il frontend può usare soltanto il backend development dedicato. Dopo il deploy, verificare che la sua origine HTTPS esatta sia autorizzata nel backend development e che l’accesso Vercel sia riservato ai collaudatori. Il [collaudo end-to-end](../qa/clinical-workspace.md) va completato prima della condivisione agli operatori.

Per il censimento API, produrre il report con `node scripts/api-inventory.mjs`. Le dichiarazioni statiche collegano metodi e percorsi ai file sorgente. I percorsi irrisolti e le indicazioni sui permessi richiedono riscontro nei test con ruoli e API reali. Nella verifica d’uso partire da reperibilità di allergie, terapia e parametri, quindi misurare passaggi, correzioni e tempo per completare ingresso, visite e documentazione su desktop e tablet.
