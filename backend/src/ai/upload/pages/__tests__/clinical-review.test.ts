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

test('a continuation joins a named scale only when both models find the link', () => {
  const first = {
    category: 'active',
    page: 1,
    quote: 'INSULINA LISPRO SC secondo schema glicemico\n150-200 mg/dL: 2 UI',
  } as const;
  const next = {
    category: 'glucose_scale',
    page: 2,
    continuesFromPage: 1,
    quote: '201-250 mg/dL: 4 UI\n>250 mg/dL: 6 UI',
  } as const;
  const agreed = reviewedTherapyRows(
    reconcileClinicalExcerpts([first, next], [first, next], 'test', true),
  );
  assert.equal(agreed.length, 1);
  assert.equal((agreed[0].glucoseScale as unknown[]).length, 3);
  assert.equal(agreed[0].stato, 'da_verificare');

  const split = reviewedTherapyRows(
    reconcileClinicalExcerpts(
      [first, next],
      [first, { ...next, continuesFromPage: undefined }],
      'test',
      true,
    ),
  );
  assert.equal(split.length, 2);
  assert.equal(split[1].farmacoNome, '');
});

test('a linked but unassigned scale keeps its bands together without assigning a drug', () => {
  const first = { category: 'glucose_scale', page: 1, quote: '150-200 mg/dL: 2 UI' } as const;
  const next = {
    category: 'glucose_scale',
    page: 2,
    continuesFromPage: 1,
    quote: '201-250 mg/dL: 4 UI',
  } as const;
  const rows = reviewedTherapyRows(
    reconcileClinicalExcerpts([first, next], [first, next], 'test', true),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].farmacoNome, '');
  assert.equal((rows[0].glucoseScale as unknown[]).length, 2);
  assert.equal(rows[0].stato, 'da_verificare');
});
