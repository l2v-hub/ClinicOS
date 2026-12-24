import { API_URL } from '../config';
import { getCurrentOperator, getOperatorSessionEpoch, operatorHeaders } from './operatorSession';
import { fetchPatientPage } from './patientPage';
import { fetchParameterReadings } from './patientParameterReadings';

type ToolResult = { content: Array<{ type: 'text'; text: string }> };
interface WebTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: Record<string, unknown>): Promise<ToolResult>;
}
interface ModelContext {
  registerTool(tool: WebTool): void;
}

const encode = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

function patientId(input: Record<string, unknown>): string {
  const value = input.patientId;
  if (typeof value !== 'string' || !value.trim() || value.length > 128)
    throw new Error('Identificativo paziente richiesto.');
  return value.trim();
}

const patientSchema = { type: 'string', minLength: 1, maxLength: 128 };

/** Expose only explicitly selected read/plan operations through the existing authenticated API. */
export function registerClinicalTestTools(context: ModelContext, apiUrl: string) {
  const register = (tool: WebTool) =>
    context.registerTool({
      ...tool,
      async execute(input) {
        if (!getCurrentOperator()) throw new Error('Accedi come operatore.');
        const epoch = getOperatorSessionEpoch();
        const result = await tool.execute(input);
        if (epoch !== getOperatorSessionEpoch())
          throw new Error('La sessione operatore è cambiata.');
        return result;
      },
    });
  register({
    name: 'elenca_pazienti',
    description: 'Elenco paginato dei pazienti visibili all’operatore.',
    inputSchema: {
      type: 'object',
      properties: { cursor: { type: 'string', maxLength: 4096 } },
      additionalProperties: false,
    },
    async execute(input) {
      const cursor = input.cursor;
      if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 4096))
        throw new Error('Cursore non valido.');
      const page = await fetchPatientPage(
        apiUrl,
        { cursor, limit: 25 },
        { headers: operatorHeaders() },
      );
      return encode({
        patients: page.items.map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
      });
    },
  });
  register({
    name: 'leggi_ultima_pressione',
    description:
      'Pressione più recente tra le rilevazioni della pagina richiesta. Se necessario, riprendi dal cursore.',
    inputSchema: {
      type: 'object',
      properties: { patientId: patientSchema, cursor: { type: 'string', maxLength: 4096 } },
      required: ['patientId'],
      additionalProperties: false,
    },
    async execute(input) {
      const cursor = input.cursor;
      if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 4096))
        throw new Error('Cursore non valido.');
      const page = await fetchParameterReadings(
        apiUrl,
        patientId(input),
        { cursor },
        {
          headers: operatorHeaders(),
        },
      );
      const entry = page.readings
        .filter((reading) => reading.values.pa)
        .sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))[0];
      return encode({
        reading: entry ? { pressure: entry.values.pa, measuredAt: entry.measuredAt } : null,
        nextCursor: entry ? null : page.nextCursor,
      });
    },
  });
  register({
    name: 'anteprima_registrazione_pressione',
    description: 'Prepara e valida una registrazione di pressione. Restituisce la sola anteprima.',
    inputSchema: {
      type: 'object',
      properties: {
        patientId: patientSchema,
        systolic: { type: 'integer', minimum: 1, maximum: 350 },
        diastolic: { type: 'integer', minimum: 1, maximum: 350 },
      },
      required: ['patientId', 'systolic', 'diastolic'],
      additionalProperties: false,
    },
    async execute(input) {
      const id = patientId(input);
      const { systolic, diastolic } = input;
      if (
        ![systolic, diastolic].every(
          (v) => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 350,
        )
      )
        throw new Error('Valori di pressione non validi.');
      const response = await fetch(`${apiUrl}/ai/actions/plan`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({
          text: `Registra pressione ${systolic} su ${diastolic}`,
          currentPatientId: id,
          channel: 'testo',
        }),
      });
      if (!response.ok) throw new Error(`Anteprima non disponibile (${response.status}).`);
      const result = (await response.json()) as {
        plan?: { actionType?: string };
        preview?: unknown;
      };
      return encode({ action: result.plan?.actionType, preview: result.preview ?? null });
    },
  });
}

export function enableClinicalWebMcp() {
  const origin = new URL(API_URL, window.location.origin).origin;
  if (
    ![
      'http://localhost:3001',
      'http://127.0.0.1:3001',
      'https://development-backend-development-a4a4.up.railway.app',
    ].includes(origin)
  )
    return;
  const context =
    (document as Document & { modelContext?: ModelContext }).modelContext ??
    (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
  if (typeof context?.registerTool !== 'function') return;
  registerClinicalTestTools(context, API_URL);
}
