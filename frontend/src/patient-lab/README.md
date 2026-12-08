# Prova di usabilità della scheda paziente

Le build con `VITE_PATIENT_UX_LAB=true` aprono sempre il prototipo e accettano il collegamento `/#/new-ui`. Dati, verifica e report sono sintetici e restano nella sessione. Il prototipo non interroga il backend. Il percorso ordinario continua a usare le API di ClinicOS.

ClinicOS accompagna il passaggio dalla lettera di dimissione alla cartella operativa. La prova verifica se l'operatore trova identità, allergie e terapia, completa le verifiche e recupera la fonte senza perdere il punto. Anagrafica, documenti, visite e report condividono la stessa identità visibile e lo stesso indice.

## Riferimenti

- [Medplum](https://github.com/medplum/medplum) e [OpenEMR](https://github.com/openemr/openemr) sono riferimenti pubblici per i flussi di cartella clinica, documentazione e visite.
- [NHS Design System](https://service-manual.nhs.uk/design-system) e [GOV.UK Design System](https://design-system.service.gov.uk/) forniscono riferimenti per la gerarchia di pagina, i riepiloghi e gli avvisi.
- [Web Design Guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) fornisce controlli per semantica, focus, uso da tastiera e adattamento a schermi diversi.

## Confronto con gli operatori

Eseguire lo stesso caso sintetico su desktop e tablet in verticale e in orizzontale. Nella versione attuale misurare anche il flusso reale di importazione. Nel prototipo partire dalla revisione dopo l'import, che è simulato.

1. Ritrovare data di nascita e allergia documentata.
2. Verificare dose e confezione del collirio e controllare la scala insulinica con la fonte.
3. Aprire la cartella, ritrovare la prossima visita e consultare il riepilogo delle verifiche.
4. Annotare tempo, passaggi tra schermate, riaperture della fonte ed errori. Registrare separatamente il tempo di OCR ed elaborazione nella versione attuale, dato che il prototipo non esegue queste fasi.

Dopo il confronto collegare i componenti scelti ai contratti esistenti, riusando i controlli, i permessi e i salvataggi di ClinicOS. Confermare la resa con dati sintetici e il test di importazione end-to-end prima della promozione.
