# Riconciliazione terapeutica all’ingresso

## Obiettivo

Produrre una bozza verificabile con priorità a identità, allergie, terapia da seguire e scale insuliniche. Il documento originale e la trascrizione integrale restano associati alla lettera. La qualità e la completezza precedono la latenza.

## Contratti e responsabilità

- L’OCR restituisce testo per pagina tramite il contratto ClinicOS. Layout e provider possono cambiare indipendentemente.
- L’interprete riceve pagine numerate e restituisce nel contratto v1 blocchi clinici con estratti letterali e pagina. Distingue terapia precedente, attuale, incerta, allergie e scale glicemiche. Usa contesto, ordine, forma e continuità tra pagine.
- Il verificatore riceve la proposta e la lettera, cerca omissioni e restituisce lo stesso contratto corretto. Il backend controlla ogni citazione contro la rispettiva pagina e mantiene evidenza e risultato nella singola lettera.
- L’operatore conserva il controllo della conferma. Nessuna terapia è attivata dal modello. Il parser delle fasce conserva soglie, comparatori e unità con le validazioni già in uso.
- La domiciliare resta nel testo storico. Le scale sono visibili anche in sezioni storiche o senza associazione certa, con revisione esplicita. Le informazioni non documentate sulle allergie restano distinte da un’assenza dichiarata.
- Gli errori di elaborazione sono riavviabili come le altre unità di import. Le bozze preesistenti continuano a usare il loro risultato.

## Accettazione

1. Il PDF campione mantiene i blocchi della terapia domiciliare e in corso in categorie distinte.
2. Una scala sintetica in più pagine resta visibile e collegata alla fonte. Una fascia o un’associazione incompleta richiede revisione.
3. Il testo identificativo ripetuto e il materiale non clinico restano consultabili nell’originale.
4. Citazioni inventate o con pagina errata sono respinte. Il confronto con la fonte lascia visibili le discrepanze.
5. Le prove del backend e del runtime passano e la release è verificabile online. Un PDF reale con scala sarà verificato non appena disponibile.
