import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readClinicalExcerpts,
  reconcileClinicalExcerpts,
  reviewedTherapyRows,
} from '../clinical-review.js';

test('citations must belong to their page and recover the original line breaks', () => {
  const pages = ['Farmaco 10 mg\ncon il pasto', 'Altra pagina'];
  assert.equal(
    readClinicalExcerpts(
      { excerpts: [{ category: 'active', page: 1, startLine: 1, endLine: 2 }] },
      pages,
    )[0].quote,
    pages[0],
  );
  assert.throws(
    () =>
      readClinicalExcerpts(
        { excerpts: [{ category: 'active', page: 2, startLine: 1, endLine: 2 }] },
        pages,
      ),
    /senza riscontro/,
  );
});

test('historic medication stays out of the active proposal and the verifier can recover a scale', () => {
  const home = { category: 'home', page: 1, quote: 'ALFA 5 MG 1 CPR ore 8' } as const;
  const active = { category: 'active', page: 2, quote: 'BETA 25 MG 1 CPR ore 8' } as const;
  const scale = {
    category: 'glucose_scale',
    page: 3,
    quote: '150-200 mg/dL: 2 UI\n201-250 mg/dL: 4 UI',
  } as const;
  const review = reconcileClinicalExcerpts(
    [{ ...home, category: 'active' }, active],
    [home, active, scale],
    'test-verifier',
    true,
  );
  const rows = reviewedTherapyRows(review);
  assert.equal(
    rows.some((row) => row.farmacoNome === 'ALFA'),
    false,
  );
  assert.equal(
    rows.some((row) => row.farmacoNome === 'BETA'),
    true,
  );
  const insulin = rows.find((row) => row.doseMode === 'glucose_scale')!;
  assert.equal(insulin.stato, 'da_verificare');
  assert.equal(insulin.farmacoNome, '');
  assert.equal((insulin.glucoseScale as unknown[]).length, 2);
  assert.deepEqual(insulin.clinicalEvidence, [scale]);
  assert.equal(review.needsReview, true);
});

test('absence of allergies requires an explicit finding and independent agreement', () => {
  const none = { category: 'allergy_absent', page: 1, quote: 'Nessuna allergia nota' } as const;
  assert.equal(reconcileClinicalExcerpts([], [], 'test', true).absenceAgreed, false);
  assert.equal(reconcileClinicalExcerpts([none], [], 'test', true).absenceAgreed, false);
  assert.equal(reconcileClinicalExcerpts([none], [none], 'test', true).absenceAgreed, true);
});
