import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import app from '../backend/src/app.js';
import { facilityDate } from '../backend/src/lib/facility-time.js';
import { getPatientLabResults } from '../backend/src/ai/gateway/services.js';
import { assistantQuery } from '../backend/src/ai/assistant/service.js';
import { defaultTenant } from '../backend/src/ai/gateway/context.js';
import { prisma } from '../backend/src/lib/prisma.js';
import { createTestOperator } from '../backend/src/test-support/operator-fixture.js';

const db = new URL(process.env.DATABASE_URL);
assert.ok(['127.0.0.1', 'localhost'].includes(db.hostname));
assert.match(db.pathname, /^\/(?:clinicos_test|clinicos_qa_[a-z0-9_]+)$/);

const jobs = new Map();
const runtime = createServer(async (req, res) => {
  const buffers = [];
  for await (const chunk of req) buffers.push(chunk);
  const input = JSON.parse(Buffer.concat(buffers).toString() || '{}');
  const reply = (value) =>
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  if (req.url === '/v1/runtime/capabilities') return reply({ document_job_contract_version: 2 });
  if (req.url === '/v1/document-jobs') {
    const job = {
      job_id: String(jobs.size + 1),
      status: 'created',
      input_hash: input.input_hash,
      source: input.external_job_id,
      attempt: 0,
    };
    jobs.set(job.job_id, job);
    return reply(job);
  }
  const id = req.url.split('/')[3];
  const job = jobs.get(id);
  if (!job) return res.writeHead(404).end();
  if (req.url.endsWith('/run')) {
    job.status = 'review_ready';
    job.attempt = 1;
    job.data =
      input.mode === 'ocr'
        ? job.source?.startsWith('therapy-plan:')
          ? {
              rawText:
                'Piano terapeutico\nALFA CPR 500 MG (OS) 1 Cpr ore 08:00 e 20:00\nBETA 4000 UI (SC) 1 fiala ore 08:00',
            }
          : {
              rawText:
                'Prelievo 07/11/2026\nCreatinina 1,20 mg/dL 0,7–1,3\nPrelievo 08/11/2026\nCreatinina 1,31 mg/dL 0,7–1,3',
            }
        : {
            date: '',
            rows: [
              {
                name: 'Creatinina',
                value: '1,20',
                unit: 'mg/dL',
                reference: '0,7–1,3',
                line: 2,
                date: '2026-11-07',
              },
              {
                name: 'Creatinina',
                value: '1,31',
                unit: 'mg/dL',
                reference: '0,7–1,3',
                line: 4,
                date: '2026-11-08',
              },
            ],
          };
  }
  return reply(job);
}).listen(0, '127.0.0.1');
await once(runtime, 'listening');
process.env.AI_RUNTIME_URL = `http://127.0.0.1:${runtime.address().port}`;
process.env.AI_RUNTIME_SERVICE_TOKEN = 'synthetic-lab-runtime';
const id = 'op-e2e-lab-report';
const cleanup = await createTestOperator(id, 'lab-report-e2e@clinicos.test');
const api = app.listen(0, '127.0.0.1');
await once(api, 'listening');
const root = `http://127.0.0.1:${api.address().port}`;
const patients = [];
const patient = async (lastName) => {
  const result = await prisma.patient.create({
    data: {
      medicalRecordNumber: `QA-LAB-${randomUUID()}`,
      firstName: 'QA',
      lastName,
      dateOfBirth: new Date('1950-01-01'),
      sex: 'M',
      registeredById: id,
    },
  });
  patients.push(result.id);
  return result.id;
};
const close = (server) => new Promise((resolve) => server.close(resolve));

try {
  const patientId = await patient('Lab Report');
  const other = await patient('Other Lab');
  const headers = (pid) => ({
    'X-Operator-Id': id,
    'X-Operator-Role': 'operatore',
    'X-Demo-Patient-Id': pid,
  });
  const manual = await fetch(`${root}/patients/${patientId}/therapies`, {
    method: 'POST',
    headers: { ...headers(patientId), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      farmacoNome: 'QA Manuale',
      viaSomministrazione: 'orale',
      tipo: 'periodica',
      stato: 'attiva',
      dataInizio: '2026-11-07',
      schedules: [
        {
          time: '21:00',
          quantityNumerator: 1,
          quantityDenominator: 1,
          administrationUnit: 'compressa',
        },
      ],
    }),
  });
  assert.equal(manual.status, 201, await manual.clone().text());
  const prescription = await manual.json();
  assert.equal(prescription.schedules[0].time, '21:00');
  await prisma.patientTherapy.update({
    where: { id: prescription.id },
    data: { fasceSera: false, fasceMattina: true },
  });
  const retainedClock = await prisma.patientTherapy.create({
    data: {
      patientId,
      farmacoNome: 'QA Orario storico',
      dosaggio: '1 goccia',
      dataInizio: '2026-11-07',
      orarioSpecifico: '8:15,21:30',
    },
  });
  const slots = await fetch(`${root}/therapy-slots/page?date=2026-11-07`, {
    headers: headers(patientId),
  });
  assert.equal(slots.status, 200, await slots.clone().text());
  const administrations = (await slots.json()).slots.flatMap((slot) =>
    slot.patients.flatMap((patient) => patient.administrations ?? []),
  );
  for (const [therapyId, times] of [
    [prescription.id, ['21:00']],
    [retainedClock.id, ['08:15', '21:30']],
  ]) {
    assert.deepEqual(
      administrations.filter((row) => row.therapyId === therapyId).map((row) => row.scheduledTime),
      times,
    );
  }
  await prisma.cartella.create({
    data: {
      patientId,
      data: {
        farmaci: [
          { nome: 'QA Solo cartella', stato: 'attivo', dose: '1 goccia', frequenza: '20:00' },
          { nome: 'QA Manuale', stato: 'attivo' },
          { nome: 'QA Sospeso', stato: 'sospeso' },
        ],
      },
    },
  });
  const retainedTherapy = await fetch(`${root}/patients/${patientId}/intake-review`, {
    headers: headers(patientId),
  });
  assert.equal(retainedTherapy.status, 200, await retainedTherapy.clone().text());
  assert.deepEqual(
    (await retainedTherapy.json()).deferredTherapies.map((row) => row.name),
    ['QA Solo cartella'],
  );
  await prisma.patientNarrativeSection.create({
    data: {
      patientId,
      sectionKey: 'THERAPY',
      originalText:
        'Terapia domiciliare\nGAMMA CPR 10 MG (OS) 1 Cpr ore 18:00\nPiano terapeutico\nALFA CPR 500 MG (OS) 1 Cpr ore 08:00 e 20:00\nDELTA CPR 50 MG (OS) 1 Cpr ore 20:00 NON SOMMINISTRARE',
    },
  });
  const planned = await fetch(`${root}/patients/${patientId}/intake-review`, {
    headers: headers(patientId),
  });
  assert.equal(planned.status, 200);
  const reviewRows = (await planned.json()).deferredTherapies;
  assert.ok(!reviewRows.some((row) => row.name === 'GAMMA'));
  assert.ok(!reviewRows.some((row) => row.name === 'DELTA' && row.proposal));
  const alpha = reviewRows.find((row) => row.name === 'ALFA');
  assert.deepEqual(alpha?.proposal.orari, ['08:00', '20:00']);
  assert.equal(alpha.proposal.quantita, '1 Cpr');
  const sourceDoc = await prisma.patientDocument.create({
    data: {
      patientId,
      documentType: 'piano_terapeutico',
      originalName: 'Piano sintetico.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 9,
      sha256: 'qa-plan-only',
      dataBase64: 'JVBERi0xLjQK',
    },
  });
  const planPath = (pid) =>
    `${root}/patients/${pid}/documents/${sourceDoc.id}/therapy-plan/extract`;
  assert.equal(
    (await fetch(planPath(other), { method: 'POST', headers: headers(other) })).status,
    404,
  );
  const docPlan = await fetch(planPath(patientId), { method: 'POST', headers: headers(patientId) });
  assert.equal(docPlan.status, 200, await docPlan.clone().text());
  const beta = (await docPlan.json()).deferredTherapies.find((row) => row.name === 'BETA');
  assert.deepEqual(beta?.proposal.orari, ['08:00']);
  assert.equal(beta.proposal.dosaggio, '4000 UI');
  assert.equal(
    await prisma.patientTherapy.count({
      where: { patientId, farmacoNome: { in: ['ALFA', 'BETA'] } },
    }),
    0,
  );
  const incomplete = await prisma.patientTherapy.create({
    data: {
      patientId,
      farmacoNome: 'QA Orario mancante',
      dosaggio: '1 compressa',
      tipo: 'periodica',
      stato: 'attiva',
      dataInizio: '2026-11-07',
    },
  });
  const review = await fetch(`${root}/therapy-slots/incomplete?date=2026-11-07`, {
    headers: headers(patientId),
  });
  assert.equal(review.status, 200, await review.clone().text());
  assert.deepEqual(
    (await review.json()).items.map((item) => item.id),
    [incomplete.id],
  );
  const original = Buffer.from('%PDF-1.4\n');
  const hash = createHash('sha256').update(original).digest('hex');
  const retained = await prisma.patientIntakeDocument.create({
    data: {
      patientId,
      fileName: 'Dimissione sintetica.pdf',
      fileType: 'application/pdf',
      fileData: original.toString('base64'),
      status: 'applied',
    },
  });
  const migration = await readFile(
    new URL(
      '../prisma/migrations/20261228120000_recover_confirmed_intake_originals/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  try {
    await prisma.$executeRawUnsafe(migration);
    await prisma.$executeRawUnsafe(migration);
    const archive = await fetch(`${root}/patients/${patientId}/documents`, {
      headers: headers(patientId),
    });
    assert.equal(archive.status, 200, await archive.clone().text());
    assert.equal(
      (await archive.json()).documents.filter((document) => document.sha256 === hash).length,
      1,
    );
  } finally {
    await prisma.patientIntakeDocument.delete({ where: { id: retained.id } });
  }
  const doc = { id: `legacy-intake-${retained.id}` };
  const path = (pid, action) => `${root}/patients/${pid}/documents/${doc.id}/lab-report/${action}`;
  const post = (pid, action, body) =>
    fetch(path(pid, action), {
      method: 'POST',
      headers: { ...headers(pid), 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  const ctx = {
    tenantId: defaultTenant(),
    userId: id,
    requestId: 'lab-e2e',
    roles: ['operatore'],
    permittedPatientIds: [patientId],
  };
  assert.equal((await post(other, 'extract')).status, 404);
  const extracted = await post(patientId, 'extract');
  assert.equal(extracted.status, 200, await extracted.clone().text());
  const { report } = await extracted.json();
  assert.equal(report.status, 'draft');
  assert.equal(report.rows[0].evidence, 'Creatinina 1,20 mg/dL 0,7–1,3');
  assert.deepEqual((await getPatientLabResults(patientId, 'creatinina', ctx)).data, []);

  const payload = {
    date: report.date,
    rows: report.rows.map((row) => ({ ...row, include: true })),
  };
  assert.equal((await post(patientId, 'confirm', payload)).status, 422);
  const confirmed = await post(patientId, 'confirm', { ...payload, confirmed: true });
  assert.equal(confirmed.status, 200, await confirmed.clone().text());
  const read = await fetch(`${root}/patients/${patientId}/lab-reports`, {
    headers: headers(patientId),
  });
  assert.equal(read.status, 200);
  assert.equal((await read.json()).items[0].labReport.status, 'confirmed');
  const results = await getPatientLabResults(patientId, 'creatinina', ctx);
  assert.deepEqual(
    results.data.map(({ date, value, unit }) => [date, value, unit]),
    [
      ['2026-11-08', '1,31', 'mg/dL'],
      ['2026-11-07', '1,20', 'mg/dL'],
    ],
  );
  assert.equal(results.sourceRefs[0].documentId, doc.id);
  const answer = await assistantQuery('Mostra andamento creatinina', ctx, {
    currentPatientId: patientId,
  });
  assert.equal(answer.intent, 'lab_results');
  assert.equal(answer.sources[0].documentId, doc.id);
  assert.ok(
    answer.blocks?.some((block) => block.type === 'table' && block.rows[0]?.value === '1,31'),
  );
  await assert.rejects(
    () => getPatientLabResults(other, 'creatinina', ctx),
    /not accessible|scope|ambito|autorizz/i,
  );
  await prisma.patientDocument.create({
    data: {
      patientId,
      originalName: 'Elettroliti sintetici.pdf',
      documentType: 'esame',
      mimeType: 'application/pdf',
      sizeBytes: 9,
      sha256: 'qa-electrolytes',
      dataBase64: 'JVBERi0xLjQK',
      labReport: {
        status: 'confirmed',
        date: '',
        rows: [
          { date: facilityDate(), name: 'Sodio', value: '139', unit: 'mmol/L' },
          { date: facilityDate(), name: 'Potassio', value: '4,0', unit: 'mmol/L' },
          { date: '1999-11-07', name: 'Sodio', value: '141', unit: 'mmol/L' },
          { date: facilityDate(), name: 'Emoglobina', value: '13', unit: 'g/dL' },
        ],
      },
    },
  });
  const trend = await assistantQuery('Fammi vedere gli elettroliti nell’ultimo mese', ctx, {
    currentPatientId: patientId,
  });
  assert.equal(trend.intent, 'lab_results');
  const table = trend.blocks.find((block) => block.type === 'table');
  assert.deepEqual(
    table.rows.map(({ name, value }) => [name, value]),
    [
      ['Sodio', '139'],
      ['Potassio', '4,0'],
    ],
  );
  console.log(
    'lab-report-api: exact slots, recovered original, dated draft and scoped Milo verified',
  );
} finally {
  await close(api);
  await close(runtime);
  await prisma.patient.deleteMany({ where: { id: { in: patients } } });
  await cleanup();
  await prisma.$disconnect();
}
