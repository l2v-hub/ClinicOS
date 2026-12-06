import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aifaDocumentReference,
  attachMedicationGate,
  exactProduct,
  writtenDrugName,
} from '../medication-catalog.js';
import type { FarmacoTrovato } from '../../../../services/farmaci/search-model.js';

test('a bullet is not part of the name and fuzzy matches are not authoritative', () => {
  const found = { aic: '000000001', denominazione: 'COSOPT' } as FarmacoTrovato;
  assert.equal(writtenDrugName('-COSOPT*COLL'), 'COSOPT');
  assert.equal(exactProduct('-COSOPP*COLL', [found], false), undefined);
  assert.equal(exactProduct('-COSOPT*COLL', [found], true), undefined);
  assert.equal(exactProduct('COSOPT', [found], false), found);
});

test('the RCP gate cites both exact sources and never changes the prescription', () => {
  const row = { originalText: 'Farmaco: 20 gocce per occhio', quantita: '20 gocce', stato: 'ok' };
  const draft = attachMedicationGate(
    row,
    {
      verdict: 'deviation',
      letter: '20 gocce',
      rcp: 'Una goccia',
      reason: 'Esempio sintetico',
    },
    'Posologia: Una goccia',
    '000000001',
  );
  assert.equal(draft.stato, 'da_verificare');
  assert.equal(draft.quantita, '20 gocce');
  assert.match(String(draft.aifaWarning), /RCP: «Una goccia»/);
  const invented = attachMedicationGate(
    row,
    {
      verdict: 'consistent',
      letter: '20 gocce',
      rcp: 'venti gocce',
    },
    'Posologia: Una goccia',
    '000000001',
  );
  assert.deepEqual(invented.aifaReview, { aic: '000000001', status: 'inconclusive' });
});

test('RCP identifiers can only be obtained from an official AIFA address', () => {
  const path = '/aifa-bdf-eif-be/1.0.0/organizzazione/1/farmaci/2/stampati?ts=RCP';
  assert.equal(aifaDocumentReference('https://example.com' + path), undefined);
  assert.deepEqual(aifaDocumentReference('https://api.aifa.gov.it' + path), {
    organizzazione: '1',
    farmaco: '2',
    tipo: 'RCP',
  });
});

test('modeling distinguishes package size from the administration explicitly written', async () => {
  const { modelMedicationRow } = await import('../medication-catalog.js');
  const eye = modelMedicationRow({
    originalText: '-COSOPT*COLL 2%+0,5% 1FL 5ML OC 1 goccia ore 21:00 (entrambi gli occhi)',
    dosaggio: '5ML',
    quantita: '1 goccia',
  });
  assert.equal(eye.farmacoNome, 'COSOPT');
  assert.equal(eye.dosaggio, '2%+0,5%');
  assert.equal(eye.viaSomministrazione, 'OFT');
  assert.deepEqual(eye.orari, ['21:00']);
  const syrup = modelMedicationRow({
    originalText: '-LAEVOLAC EPS*SCIR. 180 ML 2 misurini ore 14:00',
    dosaggio: '180 ML',
    quantita: '180 ML',
  });
  assert.equal(syrup.quantita, '2 misurini');
  assert.equal(syrup.dosaggio, '');
  assert.deepEqual(syrup.orari, ['14:00']);
});
