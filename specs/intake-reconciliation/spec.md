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

## Riscontro AIFA prima della conferma

Il backend cerca nel catalogo locale il nome commerciale e, se presente nella fonte, l’AIC. Confronta forma, concentrazione e confezione. Conserva separatamente la dose somministrata, la via, la sede, la frequenza e il testo originale. Un risultato ambiguo o assente resta da verificare. Una corrispondenza approssimativa è un suggerimento per l’operatore. Solo un’identità univoca consente di associare il RCP del prodotto.

Il verificatore confronta la somministrazione estratta con la sezione «Posologia e modo di somministrazione» del RCP. Ogni avviso cita la riga della lettera, il passaggio del RCP e il medicinale a cui si riferisce. Distingue tre esiti: incompatibilità o scostamento documentato, riscontro nei limiti del contesto disponibile, confronto non conclusivo. Un RCP mancante, illeggibile o applicabile solo a sottogruppi non identificabili produce un esito non conclusivo. Uno scostamento richiede revisione esplicita e conserva la prescrizione originale. Le terapie al bisogno restano distinte dal calendario programmato.

## Aggiornamento del catalogo

Un processo pianificato una volta per notte controlla entrambe le fonti pubbliche. Usa i validatori HTTP disponibili e, quando necessario, confronta l’impronta del contenuto. Se i file sono invariati, registra il controllo senza riscrivere il database. Se cambiano, valida entrambe le fonti e pubblica la nuova versione in una transazione. Mantiene l’ultima versione valida in caso di errore e impedisce aggiornamenti concorrenti. Il RCP associato a una verifica conserva riferimento e versione o data di acquisizione. Ai servizi AIFA arrivano soltanto identificativi pubblici del medicinale.

### Criteri di accettazione AIFA

1. Un collirio con flacone da 5 mL e indicazione di una goccia conserva i due valori in campi distinti.
2. Una riga di prova con 20 gocce per occhio genera un avviso se il RCP applicabile documenta uno scostamento. L’avviso mostra entrambe le fonti.
3. Un nome OCR ambiguo e un RCP indisponibile producono esiti distinti e verificabili.
4. Fonti invariate, download interrotto e caricamento parziale preservano il catalogo attivo.
