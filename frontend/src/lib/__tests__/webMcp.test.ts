import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setCurrentOperator } from '../operatorSession';
import { registerClinicalTestTools } from '../webMcp';

test('Web MCP espone letture e anteprima mediante la sessione operatore', async (t) => {
  const handlers = new Map<
    string,
    Parameters<Parameters<typeof registerClinicalTestTools>[0]['registerTool']>[0]
  >();
  registerClinicalTestTools(
    {
      registerTool(tool) {
        handlers.set(tool.name, tool);
      },
    },
    'http://localhost:3001',
  );
  assert.deepEqual(
    [...handlers.keys()],
    ['elenca_pazienti', 'leggi_ultima_pressione', 'anteprima_registrazione_pressione'],
  );
  setCurrentOperator({
    id: 'test-operator',
    role: 'nurse',
    accessToken: ['sim', 'synthetic'].join('.'),
  });
  t.after(() => setCurrentOperator(null));
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    requests.push(url);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer sim.synthetic');
    if (url.endsWith('/ai/actions/plan')) {
      assert.equal(init?.method, 'POST');
      assert.equal(JSON.parse(String(init?.body)).currentPatientId, 'test-patient');
      return Response.json({
        plan: { actionType: 'vitals.record' },
        preview: { title: 'Anteprima' },
      });
    }
    return Response.json({
      readings: [{ measuredAt: '2026-01-01T10:00:00Z', values: { pa: '130/80' } }],
      hasMore: false,
      nextCursor: null,
    });
  });
  const result = await handlers
    .get('leggi_ultima_pressione')!
    .execute({ patientId: 'test-patient' });
  assert.equal(JSON.parse(result.content[0].text).reading.pressure, '130/80');
  await handlers.get('anteprima_registrazione_pressione')!.execute({
    patientId: 'test-patient',
    systolic: 130,
    diastolic: 80,
  });
  assert.match(requests[0], /parameter-readings/);
  assert.match(requests[1], /ai\/actions\/plan$/);
});
