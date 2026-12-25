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

test('the discharge proposal retains all eight active pharmacy lines when verification omits some', () => {
  const active = [
    '- ELIQUIS*CPR RIV 2,5 MG 1 Cpr ore 08:00 e alle 21:00',
    '* COSOPT*COLL 2%+0,5% 1FL 5ML OC 1 goccia ore 21:00 (entrambi gli occhi)',
    '- XALACOM*GTT OFT 1FL 2,5ML 1 goccia ore 08:00 (entrambi gli occhi)',
    '* BUSETTE CEROTTO TRANSDERMICO 5 MCG/ORA 1 cerotto trandermico da cambiare ogni 7 giorni (ultimo cambio 19/11 ore 08:00)',
    '- LAEVOLAC EPS*SCIR. 180 ML 2 misurini ore 14:00',
    '* ANTRA 20 CPR 20 MGR 1 Cps ore 08:00 a digiuno',
    '- TACHIPIRINA OROSOL*10BS 1000 MG: 1 busta al bisogno se dolore (max 3/die)',
    '* PLASIL CPR 10 MGR: 1 Cp al bisogno se nausea (max 3/die)',
  ];
  const checked = [{ category: 'active' as const, page: 1, quote: active[0] }];
  const review = reconcileClinicalExcerpts(checked, checked, 'verifier', true);
  const rows = reviewedTherapyRows(
    review,
    [
      '#### Terapia domiciliare',
      'STORICO 10 MG 1 CPR ore 13:00',
      '#### Terapia in corso',
      ...active,
    ].join('\n'),
  );
  assert.deepEqual(
    rows.map(({ farmacoNome, quantita, orari }) => [farmacoNome, quantita, orari]),
    [
      ['ELIQUIS', '1 Cpr', ['08:00', '21:00']],
      ['COSOPT', '1 goccia', ['21:00']],
      ['XALACOM', '1 goccia', ['08:00']],
      ['BUSETTE', '1 cerotto', []],
      ['LAEVOLAC', '2 misurini', ['14:00']],
      ['ANTRA', '1 Cps', ['08:00']],
      ['TACHIPIRINA', '1 busta', []],
      ['PLASIL', '1 Cp', []],
    ],
  );
  assert.equal(rows[1].dosaggio, '2%+0,5%');
  assert.match(String(rows[1].note), /Confezione: 1FL 5ML/);
  assert.match(String(rows[3].note), /ogni 7 giorni.*ultimo cambio/);
  assert.equal(rows[4].dosaggio, '');
  assert.deepEqual(
    rows.slice(-2).map((row) => row.tipo),
    ['al_bisogno', 'al_bisogno'],
  );
  assert.ok(rows.slice(1).every((row) => row.stato === 'da_verificare'));
});

test('recovery handles different section styles, tables and inline instructions without including history', () => {
  const review = reconcileClinicalExcerpts([], [], 'verifier-test', true);
  const text = [
    '**Farmaci assunti prima del ricovero:**',
    '- PRECEDENTE 10 MG 1 CPR ore 13:00',
    '### Farmaci da assumere a domicilio',
    '| Farmaco | Dosaggio | Quantità | Orari | Via |',
    '|---|---|---|---|---|',
    '| ALFA | 10 mg | 1 cpr | 08:00 | OS |',
    'Terapia alla dimissione: —BETA 20 MG 1 CPS ore 21:00',
    'Farmaci sospesi alla dimissione:',
    'DELTA 5 MG 1 CPR ore 09:00',
    'ALLERGIE:',
    'GAMMA 40 MG 1 CPR al bisogno',
  ].join('\n');
  const recovered = reviewedTherapyRows(review, text);
  assert.deepEqual(
    recovered.map(({ farmacoNome, orari }) => [farmacoNome, orari]),
    [
      ['ALFA', ['08:00']],
      ['BETA', ['21:00']],
    ],
  );
  assert.ok(recovered.every((row) => row.stato === 'da_verificare'));
});

test('one detected dose does not stand in for another dose with the same prefix', () => {
  const known = { category: 'active' as const, page: 1, quote: 'ALFA 100 MG 1 CPR ore 08:00' };
  const reviewed = reconcileClinicalExcerpts([known], [known], 'verifier-test', true);
  const rows = reviewedTherapyRows(reviewed, 'Terapia attuale:\nALFA 10 MG 1 CPR ore 08:00');
  assert.deepEqual(
    rows.map((r) => r.dosaggio),
    ['100 MG', '10 MG'],
  );
  assert.equal(rows[1].stato, 'da_verificare');
});
