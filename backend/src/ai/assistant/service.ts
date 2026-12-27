// REQ-040: assistant orchestration. Executes a typed QueryPlan over the REQ-039 Data Gateway and
// assembles a SOURCE_ONLY answer — every value comes from a tool result and carries a source; nothing
// is invented; clinical-advice questions are refused; cross-patient access is role-gated; results are
// capped. No model call here: the plan is deterministic and the executor is the trusted boundary.

import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { getFacilityOccupancy } from '../../rooms/occupancy-service.js';
import * as svc from '../gateway/services.js';
import * as clinical from '../gateway/clinical-reads.js';
import * as care from '../gateway/care-reads.js';
import { facilityToday } from '../../patients/parameter-reading-input.js';
import { canCrossPatientSearch, canFacilityRead } from '../gateway/context.js';
import { GatewayError, type SourceReference, type UserContext } from '../gateway/types.js';
import {
  appointmentSource,
  consegnaSource,
  roomOccupancySource,
  staffSource,
  therapySource,
} from '../gateway/sources.js';
import { findTherapiesDue } from '../../therapies/due-therapy-query.js';
import { facilityClock } from '../../lib/facility-time.js';
import { dayKey, type ConsegnaRow, type TherapyDueItem } from './facility-signals.js';
import { consegnaUrgencyActiveSql } from '../../lib/urgency.js';
import {
  planQuery,
  isLabResultsRequest,
  isPatientDirectoryRequest,
  asksPatientStatus,
  extractPatientName,
  pickResolvedPatient,
  type AssistantIntent,
  type PlanContext,
  type QueryPlan,
} from './plan.js';
import { resolveAgent, type AgentId } from './agents.js';
import { planQueryLLM, injectPatientId } from './llm-planner.js';
import { composeAnswer } from './composer.js';
import { callPlanRuntime, callComposeRuntime, callTeamRuntime } from './runtime-client.js';
import { approvedOverrides } from '../../milo-skills/store.js';
import { teamAnswer } from './team.js';
import { loadAssistantLlmConfig } from './config.js';
import { validateQueryPlan } from '../gateway/query/validate.js';
import { dedupeNav, navFromSource, type NavAction } from './nav.js';
import { blocksFromResults, type MiloBlock } from './blocks.js';
import { localizeInstants, numberSourceIds } from './model-view.js';
import { runQueryPlan } from '../gateway/query/engine.js';
import { boundStaffList, MAX_STAFF_RESULTS } from './staff-window.js';
import { boundTodayAppointments, todayAppointmentLimit } from './appointments-today-window.js';

import { readsAllConsegne } from '../../consegne/visibility.js';
export interface AssistantAnswer {
  intent: AssistantIntent;
  scope: QueryPlan['scope'];
  plan: QueryPlan;
  results: unknown[];
  sources: SourceReference[];
  navigation: NavAction[];
  notFound: boolean;
  refusal?: string;
  truncated: boolean;
  // 016: modalità dell'interprete (F0 = deterministic) e risposta discorsiva opzionale (F2).
  // Milo fase 2: 'team' = risposta del team di agenti, verificata contro le fonti restituite.
  mode?: 'deterministic' | 'llm' | 'team';
  answerText?: string;
  composed?: boolean;
  /** Sub-agent che ha prodotto la risposta: lo decide l'intent, non la scelta dell'utente. */
  agent?: AgentId;
  /** Milo fase 2: specialisti coinvolti e strumenti usati dal team (nessun contenuto). */
  team?: { members: string[]; tools: string[]; skills?: Record<string, string> };
  /** Milo fase 3: blocchi visivi (indicatori, tabelle, andamenti) costruiti dal backend dai dati letti. */
  blocks?: MiloBlock[];
}

function limits(env: NodeJS.ProcessEnv = process.env) {
  const int = (k: string, d: number) => {
    const n = parseInt(env[k] ?? '', 10);
    return Number.isFinite(n) ? n : d;
  };
  return {
    maxResults: int('AI_SEARCH_MAX_RESULTS', 50),
    maxToolCalls: int('AI_MAX_TOOL_CALLS', 12),
    maxPatients: int('AI_QUERY_MAX_PATIENTS', 100),
  };
}

function appointmentsTodayWhere(ctx: UserContext, now: Date): Prisma.AppointmentWhereInput {
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  const to = new Date(now);
  to.setHours(23, 59, 59, 999);
  return {
    scheduledAt: { gte: from, lte: to },
    ...(ctx.permittedPatientIds === null ? {} : { patientId: { in: ctx.permittedPatientIds } }),
  };
}

async function appointmentsToday(
  ctx: UserContext,
  env: NodeJS.ProcessEnv,
  now: Date = new Date(),
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated: boolean }> {
  if (ctx.permittedPatientIds?.length === 0) {
    return { data: [], sourceRefs: [], truncated: false };
  }
  const limit = todayAppointmentLimit(limits(env).maxResults);
  const rows = await prisma.appointment.findMany({
    where: appointmentsTodayWhere(ctx, now),
    select: {
      id: true,
      patientId: true,
      scheduledAt: true,
      durationMinutes: true,
      reason: true,
      status: true,
    },
    orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  });
  const result = boundTodayAppointments(rows, limit);
  return {
    data: result.data,
    sourceRefs: result.data.map((a) =>
      appointmentSource(a.patientId, a.id, a.reason ?? 'appuntamento', a.scheduledAt.toISOString()),
    ),
    truncated: result.truncated,
  };
}

async function appointmentsTodayCount(ctx: UserContext, now: Date): Promise<number> {
  if (ctx.permittedPatientIds?.length === 0) return 0;
  return prisma.appointment.count({ where: appointmentsTodayWhere(ctx, now) });
}

/** issue #239: aggregate rooms/beds occupancy — counts only, NEVER patient names/identifiers.
 *  Facility-level read (canFacilityRead), same "active assignment" convention already used by
 *  the /admin/rooms/occupancy route (backend/src/routes/admin-rooms.ts): an assignment is active
 *  when endDate is null OR still in the future (>= today) — a bed with a scheduled-but-not-yet-
 *  ended stay must count as occupied here too, or the assistant's numbers would disagree with the
 *  admin panel's. Maintenance beds are counted separately (never as free). */
async function roomsOccupancy(
  ctx: UserContext,
  env: NodeJS.ProcessEnv,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[] }> {
  if (!canFacilityRead(env))
    throw new GatewayError('forbidden', 'Funzioni di struttura non abilitate');
  const occupancy = await getFacilityOccupancy();
  // Milo, caso d'uso «quando si libera una singola e una doppia»: per tipo di camera e con le
  // dimissioni previste (solo conteggi, numeri di camera e date; nessun paziente).
  const availability = await care.getRoomAvailability(ctx, env);
  const data = [
    { ...occupancy, perTipo: availability.perTipo, liberazioniPreviste: availability.liberazioni },
  ];
  return {
    data,
    sourceRefs: [
      roomOccupancySource(
        `${occupancy.occupiedBeds}/${occupancy.totalBeds} letti occupati; ${occupancy.totalRooms} camere censite`,
        new Date().toISOString(),
      ),
    ],
  };
}

/** Fase 1b: staff roster (User+Operator) — organisational data only (fullName/ruolo/qualifica/
 *  reparto/stato), NEVER patient data. Facility-level read behind the same canFacilityRead gate
 *  as rooms_occupancy; email/phone are deliberately not exposed to the assistant. */
async function staffList(
  env: NodeJS.ProcessEnv,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated: boolean }> {
  if (!canFacilityRead(env))
    throw new GatewayError('forbidden', 'Funzioni di struttura non abilitate');
  const operators = await prisma.operator.findMany({
    select: {
      ruolo: true,
      qualifica: true,
      department: true,
      user: { select: { fullName: true, isActive: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MAX_STAFF_RESULTS + 1,
  });
  const result = boundStaffList(operators);
  const sourceText = result.truncated
    ? `${result.data.length} operatori mostrati; elenco parziale`
    : `${result.data.length} operatori censiti`;
  return {
    data: result.data,
    sourceRefs: [staffSource(sourceText, new Date().toISOString())],
    truncated: result.truncated,
  };
}

/** Quante eccezioni vengono elencate per esteso accanto al conteggio: abbastanza da nominare i casi
 *  concreti ("2 consegne scadute: …"), non tante da trasformare l'istantanea in un elenco. */
const SAMPLE_SIZE = 5;
/** Finestra della coda operatore: le dosi oltre questo orizzonte non sono "adesso". */
const QUEUE_WINDOW_MINUTES = 120;

// Il perimetro paziente usa la funzione canonica del gateway, non una copia locale: una riga senza
// paziente collegato (`Consegna.pazienteId` è `String @default("")`) porta comunque nome paziente e
// note in chiaro, quindi con una allow-list esplicita deve restare fuori.
function privilegedContext(ctx: UserContext): boolean {
  return ctx.roles.some((role) => role === 'admin' || role === 'manager');
}

function consegnaPatientSql(ctx: UserContext): Prisma.Sql {
  if (ctx.permittedPatientIds === null) return Prisma.sql`TRUE`;
  if (ctx.permittedPatientIds.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`c."pazienteId" IN (${Prisma.join(ctx.permittedPatientIds)})`;
}

function consegnaActorSql(ctx: UserContext): Prisma.Sql {
  // Shared handovers (urgency model): facility-reach identities read them all, like the diary.
  return privilegedContext(ctx) || ctx.roles.some((role) => readsAllConsegne({ role }))
    ? Prisma.sql`TRUE`
    : Prisma.sql`(c."creatoDaId" = ${ctx.userId} OR c."operatoreAssegnatoId" = ${ctx.userId})`;
}

const AI_CONSEGNA_COLUMNS = Prisma.raw(`
  c."id", c."pazienteId", c."pazienteNome", c."priorita", c."stato", c."tipo",
  c."note", c."scadenza", c."oraScadenza", c."operatoreAssegnato",
  c."operatoreAssegnatoId", c."creatoDaId"`);

async function overdueConsegne(ctx: UserContext, now: Date) {
  const { date: today, minutes } = facilityClock(now);
  const currentTime = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  // UX2 W8: a handover is a note; only an ACTIVE urgency (no «Ho capito» by a non-author yet)
  // is something left to do. Legacy aperta / in corso / completata never reach the assistant.
  const where = Prisma.sql`
    ${consegnaUrgencyActiveSql}
    AND ${consegnaActorSql(ctx)}
    AND ${consegnaPatientSql(ctx)}
    AND (
      c."scadenza" < ${today}
      OR (
        c."scadenza" = ${today}
        AND c."oraScadenza" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
        AND c."oraScadenza" < ${currentTime}
      )
    )`;
  const [countRows, items] = await Promise.all([
    prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "count" FROM "Consegna" c WHERE ${where}
    `),
    prisma.$queryRaw<ConsegnaRow[]>(Prisma.sql`
      SELECT ${AI_CONSEGNA_COLUMNS} FROM "Consegna" c WHERE ${where}
      ORDER BY
        CASE c."priorita" WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END,
        c."scadenza" ASC, c."oraScadenza" ASC NULLS LAST, c."id" ASC
      LIMIT ${SAMPLE_SIZE}
    `),
  ]);
  return { count: countRows[0]?.count ?? 0, items };
}

async function openConsegnaQueue(ctx: UserContext) {
  const base = Prisma.sql`
    ${consegnaUrgencyActiveSql}
    AND ${consegnaActorSql(ctx)}
    AND ${consegnaPatientSql(ctx)}`;
  const mine = Prisma.sql`${base} AND c."operatoreAssegnatoId" = ${ctx.userId}`;
  const others = Prisma.sql`${base} AND (c."operatoreAssegnatoId" IS NULL OR c."operatoreAssegnatoId" <> ${ctx.userId})`;
  const order = Prisma.sql`
    ORDER BY CASE c."priorita" WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END,
      c."scadenza" ASC, c."oraScadenza" ASC NULLS LAST, c."id" ASC`;
  const [mineCount, otherCount, mineItems, otherItems] = await Promise.all([
    prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "count" FROM "Consegna" c WHERE ${mine}`),
    prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "count" FROM "Consegna" c WHERE ${others}`),
    prisma.$queryRaw<ConsegnaRow[]>(Prisma.sql`
      SELECT ${AI_CONSEGNA_COLUMNS} FROM "Consegna" c WHERE ${mine} ${order} LIMIT ${SAMPLE_SIZE}`),
    prisma.$queryRaw<ConsegnaRow[]>(Prisma.sql`
      SELECT ${AI_CONSEGNA_COLUMNS} FROM "Consegna" c WHERE ${others} ${order} LIMIT ${SAMPLE_SIZE}`),
  ]);
  return {
    mineCount: mineCount[0]?.count ?? 0,
    otherCount: otherCount[0]?.count ?? 0,
    mineItems,
    otherItems,
  };
}

async function therapiesDue(ctx: UserContext, now: Date, windowMinutes: number) {
  return findTherapiesDue(
    dayKey(now),
    { patientIds: ctx.permittedPatientIds },
    now,
    windowMinutes,
    SAMPLE_SIZE,
  );
}

const therapyItemSource = (t: TherapyDueItem) =>
  therapySource(
    t.patientId,
    t.therapyId,
    `${t.drugName} ${t.scheduledTime}`,
    `${t.drugName} delle ${t.scheduledTime} non ancora somministrata (${t.patientName})`,
    undefined,
  );

const consegnaItemSource = (c: ConsegnaRow) =>
  consegnaSource(
    c.pazienteId,
    c.id,
    `Consegna ${c.tipo}`,
    `${c.pazienteNome}: ${c.note}`.slice(0, 300),
    c.oraScadenza ? `${c.scadenza}T${c.oraScadenza}` : c.scadenza,
  );

/** Istantanea della struttura: occupazione + terapie in ritardo + consegne scadute + appuntamenti
 *  di oggi, in una sola lettura. Facility-level (canFacilityRead, role-independent) come
 *  rooms_occupancy: aggrega ciò che l'operatore vede già nelle schermate di reparto, non apre
 *  alcuna ricerca clinica cross-paziente. Conteggi e campioni rispettano comunque l'eventuale
 *  allow-list di pazienti del chiamante. */
async function facilitySnapshot(
  ctx: UserContext,
  env: NodeJS.ProcessEnv,
  now: Date = new Date(),
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated: boolean }> {
  if (!canFacilityRead(env))
    throw new GatewayError('forbidden', 'Funzioni di struttura non abilitate');

  const occ = await roomsOccupancy(ctx, env);
  const therapies = await therapiesDue(ctx, now, 0);
  const consegneOverdue = await overdueConsegne(ctx, now);
  const appointmentsTodayTotal = await appointmentsTodayCount(ctx, now);
  const generatedAt = now.toISOString();

  const therapiesOverdue = therapies.overdue;
  const consegneSample = consegneOverdue.items;

  const data = [
    {
      generatedAt,
      occupancy: occ.data[0] ?? null,
      therapiesToVerifyCount: therapies.toVerifyCount,
      therapiesToVerifySampleCount: therapies.toVerify.length,
      therapiesToVerify: therapies.toVerify,
      therapiesOverdueCount: therapies.overdueCount,
      therapiesOverdueSampleCount: therapiesOverdue.length,
      therapiesOverdue,
      consegneOverdueCount: consegneOverdue.count,
      consegneOverdueSampleCount: consegneSample.length,
      consegneOverdue: consegneSample.map((c) => ({
        id: c.id,
        pazienteId: c.pazienteId,
        pazienteNome: c.pazienteNome,
        tipo: c.tipo,
        priorita: c.priorita,
        urgenza: 'da prendere in carico',
        note: c.note,
        scadenza: c.scadenza,
        oraScadenza: c.oraScadenza,
        operatoreAssegnato: c.operatoreAssegnato,
      })),
      appointmentsTodayCount: appointmentsTodayTotal,
    },
  ];

  const sourceRefs: SourceReference[] = [...occ.sourceRefs];
  sourceRefs.push(
    therapySource(
      '',
      'therapies-overdue',
      'Somministrazioni in ritardo',
      `${therapies.overdueCount} somministrazioni ancora da erogare oltre l'orario previsto`,
      generatedAt,
    ),
  );
  sourceRefs.push(
    ...therapies.toVerify.map((t) =>
      therapySource(
        t.patientId,
        t.therapyId,
        `${t.drugName}: da verificare`,
        `Programmazione da verificare (${t.patientName}); nessuna somministrazione disponibile.`,
        undefined,
      ),
    ),
  );
  sourceRefs.push(...therapiesOverdue.map(therapyItemSource));
  sourceRefs.push(
    consegnaSource(
      '',
      'consegne-overdue',
      'Urgenze scadute da prendere in carico',
      `${consegneOverdue.count} consegne urgenti oltre il termine non ancora prese in carico`,
      generatedAt,
    ),
  );
  sourceRefs.push(...consegneSample.map(consegnaItemSource));
  sourceRefs.push(
    appointmentSource(
      '',
      'agenda-today',
      'Agenda di oggi',
      `${appointmentsTodayTotal} appuntamenti programmati oggi`,
    ),
  );
  return {
    data,
    sourceRefs,
    truncated: therapies.truncated || consegneOverdue.count > consegneOverdue.items.length,
  };
}

/** Coda di lavoro «cosa devo fare adesso»: dosi dovute più consegne create/assegnate all'attore.
 *  L'identità usa solo gli ID verificati; allow-list paziente, ACL, conteggi e sample vengono
 *  applicati in SQL prima dei LIMIT. I vecchi nomi restano solo campi di presentazione. */
async function operatorQueue(
  ctx: UserContext,
  env: NodeJS.ProcessEnv,
  operatorName?: string,
  now: Date = new Date(),
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated: boolean }> {
  if (!canFacilityRead(env))
    throw new GatewayError('forbidden', 'Funzioni di struttura non abilitate');

  const therapies = await therapiesDue(ctx, now, QUEUE_WINDOW_MINUTES);
  const queue = await openConsegnaQueue(ctx);
  const generatedAt = now.toISOString();

  const therapiesOverdue = therapies.overdue;
  const therapiesDueSoon = therapies.dueSoon;
  // Never the legacy stored stato (aperta / in corso / completata): not a concept of the UX.
  const asUrgency = ({ stato: _stato, ...c }: ConsegnaRow) => ({
    ...c,
    urgenza: 'da prendere in carico',
  });
  const myLikelyConsegne = queue.mineItems.map(asUrgency);
  const otherOpenConsegne = queue.otherItems.map(asUrgency);

  const data = [
    {
      generatedAt,
      windowMinutes: QUEUE_WINDOW_MINUTES,
      operatorName: operatorName ?? null,
      scope: privilegedContext(ctx) ? 'reparto' : 'operatore',
      therapiesToVerifyCount: therapies.toVerifyCount,
      therapiesToVerifySampleCount: therapies.toVerify.length,
      therapiesToVerify: therapies.toVerify,
      therapiesOverdueCount: therapies.overdueCount,
      therapiesOverdueSampleCount: therapiesOverdue.length,
      therapiesOverdue,
      therapiesDueSoonCount: therapies.dueSoonCount,
      therapiesDueSoonSampleCount: therapiesDueSoon.length,
      therapiesDueSoon,
      myLikelyConsegneCount: queue.mineCount,
      myLikelyConsegneSampleCount: myLikelyConsegne.length,
      myLikelyConsegne,
      otherOpenConsegneCount: queue.otherCount,
      otherOpenConsegneSampleCount: otherOpenConsegne.length,
      otherOpenConsegne,
    },
  ];

  const sourceRefs: SourceReference[] = [
    therapySource(
      '',
      'therapies-queue',
      'Somministrazioni da erogare',
      `${therapies.overdueCount} in ritardo, ${therapies.dueSoonCount} entro ${QUEUE_WINDOW_MINUTES} minuti, ${therapies.toVerifyCount} da verificare`,
      generatedAt,
    ),
    ...therapies.toVerify.map((t) =>
      therapySource(
        t.patientId,
        t.therapyId,
        `${t.drugName}: da verificare`,
        `Programmazione da verificare (${t.patientName}); nessuna somministrazione disponibile.`,
        undefined,
      ),
    ),
    ...therapiesOverdue.map(therapyItemSource),
    ...therapiesDueSoon.map(therapyItemSource),
    consegnaSource(
      '',
      'consegne-open',
      'Urgenze da prendere in carico',
      `${queue.mineCount + queue.otherCount} consegne urgenti da prendere in carico`,
      generatedAt,
    ),
    ...queue.mineItems.map(consegnaItemSource),
    ...queue.otherItems.map(consegnaItemSource),
  ];
  return {
    data,
    sourceRefs,
    truncated:
      therapies.truncated ||
      queue.mineCount > queue.mineItems.length ||
      queue.otherCount > queue.otherItems.length,
  };
}

/** Run the assistant for a question. Pure orchestration over the gateway; SOURCE_ONLY. */
/** Nome del paziente aperto, solo se nel perimetro: contesto per il team (mai fuori perimetro). */
async function patientLabel(patientId: string, ctx: UserContext): Promise<string | undefined> {
  if (ctx.permittedPatientIds && !ctx.permittedPatientIds.includes(patientId)) return undefined;
  const p = await prisma.patient.findUnique({
    where: { id: patientId },
    select: { firstName: true, lastName: true },
  });
  return p ? `${p.lastName} ${p.firstName}`.trim() : undefined;
}

export async function assistantQuery(
  question: string,
  ctx: UserContext,
  planCtx: PlanContext = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<AssistantAnswer> {
  const lim = limits(env);

  // 016 F0: se nessun paziente è aperto ma la domanda ne nomina uno, risolverlo per nome
  // riusando il tool gateway `search_patients` (authz applicata). Univoco ⇒ scope su quel paziente;
  // ambiguo/assente ⇒ nessuna invenzione (si continua e l'intent cadrà su unknown/not-found).
  // Giorno di struttura per «oggi/domani/lunedì» (turni, agenda): il pianificatore resta puro.
  let effectiveCtx: PlanContext = { ...planCtx, today: planCtx.today ?? facilityToday() };
  const directory = isPatientDirectoryRequest(question);
  if (!directory && !planCtx.currentPatientId) {
    const name = extractPatientName(question);
    if (name) {
      const matches = await svc.searchPatients({ query: name } as never, ctx);
      const resolved = pickResolvedPatient(matches.map((m) => ({ patientId: m.patientId })));
      if (resolved !== 'none' && resolved !== 'ambiguous') {
        effectiveCtx = { ...effectiveCtx, currentPatientId: resolved.patientId };
      }
    }
  }

  const cfg = loadAssistantLlmConfig(env);
  // Milo fase 2: il team di agenti risponde per primo quando è attivo. Le richieste di giudizio
  // clinico restano rifiutate PRIMA di qualunque lettura (stesso controllo del pianificatore). Se il
  // team non risponde, risponde male o cita fonti non sue, si prosegue con il percorso classico.
  const guard = planQuery(question, effectiveCtx);
  const labRead = isLabResultsRequest(question);
  if (
    !directory &&
    !labRead &&
    cfg.teamEnabled &&
    cfg.runtimeUrl &&
    guard.intent !== 'refuse_clinical'
  ) {
    const label = effectiveCtx.currentPatientId
      ? await patientLabel(effectiveCtx.currentPatientId, ctx)
      : undefined;
    const team = await teamAnswer(
      question,
      ctx,
      {
        today: effectiveCtx.today ?? facilityToday(),
        currentPatientId: effectiveCtx.currentPatientId,
        currentPatientLabel: label ?? effectiveCtx.currentPatientLabel,
        operatorName: effectiveCtx.operatorName,
        history: effectiveCtx.history,
        cfg,
      },
      {
        callTeamRuntime: (req) => callTeamRuntime(req, cfg),
        loadSkillOverrides: approvedOverrides,
      },
    );
    if (team) {
      const navigationTeam = dedupeNav(team.citedSources.map(navFromSource));
      return {
        intent: guard.intent,
        scope: guard.scope,
        plan: guard,
        results: team.results.slice(0, lim.maxResults),
        sources: team.citedSources,
        navigation: navigationTeam,
        notFound: false,
        truncated: team.results.length > lim.maxResults,
        mode: 'team',
        answerText: team.answerText,
        composed: true,
        team: { members: team.members, tools: team.tools, skills: team.skillVersions },
        blocks: blocksFromResults(team.reads, { attention: asksPatientStatus(question) }),
      };
    }
  }

  // 016 F1: se il planner LLM è attivo e il runtime è configurato, l'LLM propone il piano
  // (validato + fallback deterministico garantito); altrimenti percorso deterministico (default).
  let plan: QueryPlan;
  let mode: 'deterministic' | 'llm';
  if (!directory && !labRead && cfg.planEnabled && cfg.runtimeUrl) {
    const r = await planQueryLLM(question, effectiveCtx, {
      callPlanRuntime: (req) => callPlanRuntime(req, cfg),
      roles: ctx.roles,
    });
    plan = r.plan;
    mode = r.mode;
  } else {
    plan = planQuery(question, effectiveCtx);
    mode = 'deterministic';
  }
  // Paziente autoritativo lato server: inietta il currentPatientId (risolto da F0) nei tool
  // patient-scoped del piano — l'LLM propone i tool ma non sceglie il paziente.
  plan = injectPatientId(plan, effectiveCtx.currentPatientId);
  // Sub-agent scoping: l'intent decide l'agente. Se la domanda appartiene all'altro dominio la
  // richiesta viene instradata al suo proprietario ed eseguita — chi chiede (es. l'operatore che
  // chiede allergie con l'agente struttura attivo) ha già diritto al dato per ruolo. La selezione
  // dell'agente non è un controllo di accesso: role clamp, tenant isolation, cross-patient gate e
  // refuse_clinical restano invariati e sono gli unici a poter negare una risposta.
  const answeringAgent = planCtx.agent ? resolveAgent(planCtx.agent, plan.intent) : undefined;
  const empty = (extra: Partial<AssistantAnswer> = {}): AssistantAnswer => ({
    intent: plan.intent,
    scope: plan.scope,
    plan,
    results: [],
    sources: [],
    navigation: [],
    notFound: true,
    truncated: false,
    mode,
    composed: false,
    agent: answeringAgent,
    ...extra,
  });

  if (plan.intent === 'refuse_clinical') {
    return empty({
      notFound: false,
      refusal:
        'L’assistente non fornisce diagnosi, terapie o valutazioni cliniche. Posso solo cercare e mostrare dati esistenti con la loro fonte.',
    });
  }
  if (plan.intent === 'unknown' || plan.tools.length === 0) {
    return empty({ refusal: undefined });
  }
  // cross-patient access is role + env gated; a denied request is reported, not executed
  // An explicit directory request follows the existing patient search capability and scope.
  // Other multi-patient queries still require the cross-patient clinical feature.
  const allowedDirectory = directory && ctx.readToolAllowed?.('search_patients') === true;
  if (plan.requiresCrossPatientAccess && !allowedDirectory && !canCrossPatientSearch(ctx, env)) {
    return empty({
      notFound: false,
      refusal: 'Ricerca tra più pazienti non autorizzata per il tuo ruolo.',
    });
  }

  const results: unknown[] = [];
  const reads: Array<{ tool: string; data: unknown[] }> = [];
  const sources: SourceReference[] = [];
  let sourceTruncated = false;
  let calls = 0;
  for (const call of plan.tools) {
    if (calls >= lim.maxToolCalls || results.length >= lim.maxResults) {
      sourceTruncated = true;
      break;
    }
    calls++;
    // Phase 2: each read tool is governed by its functional capability for the caller's role.
    if (ctx.readToolAllowed && !ctx.readToolAllowed(call.tool)) {
      return empty({ notFound: false, refusal: 'Dato non consentito al tuo ruolo.' });
    }
    try {
      const r = directory
        ? await svc.listPatientDirectory(ctx, lim.maxResults)
        : await dispatch(
            call.tool,
            call.args,
            ctx,
            env,
            effectiveCtx.operatorName,
            effectiveCtx.currentPatientId,
          );
      sourceTruncated ||= r.truncated === true;
      const remaining = Math.max(0, lim.maxResults - results.length);
      if (r.data.length > remaining) sourceTruncated = true;
      for (const item of r.data.slice(0, remaining)) {
        results.push(item);
      }
      reads.push({ tool: call.tool, data: r.data.slice(0, remaining) });
      sources.push(...r.sourceRefs);
    } catch (e) {
      if (
        e instanceof GatewayError &&
        (e.kind === 'forbidden' ||
          e.kind === 'tenant_isolation' ||
          e.kind === 'cross_patient_disabled')
      ) {
        return empty({ notFound: false, refusal: 'Accesso non autorizzato per questa richiesta.' });
      }
      // Una lettura con parametri non validi (es. una data proposta dal modello e non
      // interpretabile) non è un errore del servizio: la risposta è «non trovato», mai un 500.
      if (e instanceof GatewayError && e.kind === 'bad_request') return empty();
      throw e;
    }
  }
  const navigation = dedupeNav(sources.slice(0, lim.maxResults).map(navFromSource));
  const cappedSources = sources.slice(0, lim.maxResults);

  // 016 F2: risposta discorsiva — solo se il composer è attivo e con dati recuperati; il post-check
  // anti-invenzione scarta prosa non fondata (→ risposta strutturata). Dati clinici → modello EU.
  let answerText: string | undefined;
  let composed = false;
  if (directory) {
    const names = results.map((item) => (item as { displayName: string }).displayName);
    answerText = names.length
      ? [
          sourceTruncated
            ? 'Prime voci dell’elenco pazienti. Apri Pazienti per l’elenco completo.'
            : 'Pazienti visibili per il tuo ruolo:',
          ...names.map((name) => `- ${name}`),
        ].join('\n')
      : 'Nessun paziente visibile per il tuo ruolo.';
  } else if (plan.intent === 'lab_results') {
    const latest = results.slice(0, 5) as Array<{
      date: string;
      name: string;
      value: string;
      unit: string;
      documentId: string;
    }>;
    answerText = latest.length
      ? [
          'Esiti confermati in cartella, dal più recente:',
          ...latest.map((row) => {
            const source = cappedSources.findIndex((ref) => ref.documentId === row.documentId);
            const date = row.date.split('-').reverse().join('/');
            return `- ${date} · ${row.name} ${row.value}${row.unit ? ` ${row.unit}` : ''}${source >= 0 ? ` [${source + 1}]` : ''}`;
          }),
          ...(results.length > latest.length ? ['Altri esiti nella tabella.'] : []),
        ].join('\n')
      : 'Nessun esito di laboratorio confermato per questa richiesta.';
  } else if (cfg.composeEnabled && cfg.runtimeUrl && results.length > 0) {
    const c = await composeAnswer(question, localizeInstants(results), cappedSources, {
      callComposeRuntime: (req) => callComposeRuntime(req, cfg),
    });
    if (c.composed) {
      answerText = c.answerText ? numberSourceIds(c.answerText, cappedSources) : c.answerText;
      composed = true;
    }
  }

  return {
    intent: plan.intent,
    scope: plan.scope,
    plan,
    results,
    sources: cappedSources,
    navigation,
    notFound: results.length === 0,
    truncated: sourceTruncated,
    mode,
    answerText,
    composed,
    agent: answeringAgent,
    blocks: blocksFromResults(reads, { attention: asksPatientStatus(question) }),
  };
}

async function dispatch(
  tool: string,
  args: Record<string, unknown>,
  ctx: UserContext,
  env: NodeJS.ProcessEnv = process.env,
  operatorName?: string,
  currentPatientId?: string,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated?: boolean }> {
  const pid = String(args.patientId ?? '');
  switch (tool) {
    case 'get_patient_allergies': {
      const r = await svc.getPatientAllergies(pid, ctx);
      return r;
    }
    case 'get_patient_therapies': {
      const r = await svc.getPatientTherapies(pid, ctx);
      return r;
    }
    case 'get_patient_vital_signs': {
      // Milo fase 1: JSON storico della cartella + tabella della pagina Parametri, dal più recente.
      const [legacy, table] = await Promise.all([
        svc.getPatientVitalSigns(args as never, ctx),
        clinical.getTableVitalItems(args as never, ctx),
      ]);
      const data = [...(table.data as Array<Record<string, unknown>>), ...(legacy.data as never[])]
        .map((item, index) => ({ item, ref: [...table.sourceRefs, ...legacy.sourceRefs][index] }))
        .sort((a, b) => String(b.item.rilevato ?? '').localeCompare(String(a.item.rilevato ?? '')));
      return {
        data: data.map((d) => d.item),
        sourceRefs: data.map((d) => d.ref).filter(Boolean),
        truncated: legacy.truncated || table.truncated,
      };
    }
    case 'get_patient_parameters':
      return await clinical.getPatientParameters({ ...args, patientId: pid }, ctx);
    case 'get_patient_news2':
      return await clinical.getPatientNews2({ ...args, patientId: pid }, ctx);
    case 'get_patient_diary':
      return await clinical.getPatientDiaryEntries({ ...args, patientId: pid }, ctx);
    case 'get_patient_assessments':
      return await clinical.getPatientAssessments({ ...args, patientId: pid }, ctx);
    case 'get_patient_administrations':
      return await clinical.getPatientAdministrations({ ...args, patientId: pid }, ctx);
    case 'get_patient_care_contacts':
      return await care.getPatientCareContacts({ patientId: pid }, ctx, env);
    case 'query_staff_shifts':
      return await clinical.queryStaffShifts(args, ctx, env);
    case 'query_agenda':
      return await clinical.queryAgenda(args, ctx, env);
    case 'get_patient_timeline': {
      const r = await svc.getPatientTimeline(pid, ctx);
      return r;
    }
    case 'get_patient_appointments': {
      const r = await svc.getPatientAppointments(pid, ctx);
      return r;
    }
    case 'search_clinical_sections': {
      const data = await svc.searchClinicalSections(args as never, ctx);
      return {
        data,
        sourceRefs: data.flatMap((m) => m.sourceRefs),
        truncated: data.some((match) => match.contentTruncated === true),
      };
    }
    case 'get_patient_lab_results':
      return await svc.getPatientLabResults(pid, args.analyte, ctx, args.days);
    case 'search_documents': {
      const r = await svc.searchDocuments(args as never, ctx);
      return r;
    }
    case 'search_patients': {
      const data = await svc.searchPatients(args as never, ctx);
      return { data, sourceRefs: data.flatMap((m) => m.sourceRefs) };
    }
    case 'search_across_patients': {
      // systolic-based broad query → correlate via cross-patient vitals; text → across search
      if (typeof args.systolicMin === 'number')
        return await crossVitals(Number(args.systolicMin), ctx, env);
      const data = await svc.searchAcrossPatients(args as never, ctx);
      return {
        data,
        sourceRefs: data.flatMap((m) => m.sourceRefs),
        truncated: data.some((match) => match.contentTruncated === true),
      };
    }
    case 'correlate_structured_data': {
      const r = await svc.correlate(args as never, ctx);
      return r;
    }
    case 'query_appointments_today':
      return await appointmentsToday(ctx, env);
    case 'query_rooms_occupancy':
      return await roomsOccupancy(ctx, env);
    case 'query_staff_list':
      return await staffList(env);
    case 'get_facility_snapshot':
      return await facilitySnapshot(ctx, env);
    // L'identità dell'operatore arriva dal contesto server, mai da `args`: il modello può chiedere
    // la coda, non può chiederla "per conto di" qualcun altro.
    case 'get_operator_queue':
      return await operatorQueue(ctx, env, operatorName);
    case 'query_data':
      // Il paziente «current» del linguaggio di query è quello aperto o risolto dal nome.
      return await dispatchQueryData((args as { plan?: unknown }).plan, ctx, env, currentPatientId);
    default:
      return { data: [], sourceRefs: [] };
  }
}

/** 016 F3: run a composable query plan (query_data tool). Validates the LLM-emitted plan against the
 *  whitelist and executes it via the trusted engine. Invalid plan → empty (composer degrades). A
 *  bad_request (patient not resolved) → empty; forbidden/tenant errors propagate so assistantQuery
 *  reports a clean refusal. */
// Milo fase 2: strumenti di lettura che comportano un accesso a più pazienti (stessa regola del
// pianificatore LLM): ammessi solo con la ricerca fra pazienti abilitata per il ruolo verificato.
const CROSS_PATIENT_TOOLS = new Set([
  'search_across_patients',
  'correlate_structured_data',
  'query_appointments_today',
]);
// Strumenti legati a un paziente: senza patientId si usa il paziente aperto o risolto dal nome.
const PATIENT_TOOLS = new Set([
  'get_patient_allergies',
  'get_patient_therapies',
  'get_patient_vital_signs',
  'get_patient_timeline',
  'get_patient_appointments',
  'search_clinical_sections',
  'get_patient_lab_results',
  'get_patient_parameters',
  'get_patient_news2',
  'get_patient_diary',
  'get_patient_assessments',
  'get_patient_administrations',
  'get_patient_care_contacts',
]);

export class ReadToolRefused extends Error {
  constructor(
    public readonly code:
      'unknown_tool' | 'not_allowed' | 'cross_patient' | 'budget' | 'bad_request',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Esegue UNO strumento di lettura per conto del team di agenti, con gli stessi controlli della
 * pipeline di Milo: allowlist di sola lettura, permesso del ruolo per lo strumento, gate fra più
 * pazienti, perimetro del paziente (dentro ogni lettura del gateway), limite di chiamate.
 * Il paziente di default è quello della delega; un patientId esplicito resta soggetto al perimetro.
 */
export async function executeReadTool(
  tool: string,
  rawArgs: unknown,
  grant: import('./agent-grants.js').AgentGrant,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated: boolean }> {
  const { isReadTool } = await import('./read-tools.js');
  if (!isReadTool(tool)) throw new ReadToolRefused('unknown_tool', 'Strumento non disponibile');
  if (grant.calls >= grant.maxCalls)
    throw new ReadToolRefused('budget', 'Limite di letture per questa domanda raggiunto');
  const ctx = grant.ctx;
  if (ctx.readToolAllowed && !ctx.readToolAllowed(tool))
    throw new ReadToolRefused('not_allowed', 'Dato non consentito al ruolo');
  if (CROSS_PATIENT_TOOLS.has(tool) && !canCrossPatientSearch(ctx, env))
    throw new ReadToolRefused('cross_patient', 'Ricerca tra più pazienti non autorizzata');
  if (
    rawArgs !== undefined &&
    (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))
  )
    throw new ReadToolRefused('bad_request', 'Argomenti non validi');
  const args = { ...((rawArgs as Record<string, unknown>) ?? {}) };
  if (PATIENT_TOOLS.has(tool) && !args.patientId && grant.currentPatientId)
    args.patientId = grant.currentPatientId;
  grant.calls++;
  const r = await dispatch(tool, args, ctx, env, grant.operatorName, grant.currentPatientId);
  const limit = limits(env).maxResults;
  const data = r.data.slice(0, limit);
  grant.results.push({ tool, data });
  grant.sources.push(...r.sourceRefs);
  return {
    data,
    sourceRefs: r.sourceRefs,
    truncated: r.truncated === true || r.data.length > limit,
  };
}

export async function dispatchQueryData(
  rawPlan: unknown,
  ctx: UserContext,
  env: NodeJS.ProcessEnv = process.env,
  currentPatientId?: string,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated?: boolean }> {
  const validated = validateQueryPlan(rawPlan);
  if (!validated) return { data: [], sourceRefs: [] };
  try {
    const out = await runQueryPlan(validated, ctx, env, currentPatientId);
    return { data: out.rows, sourceRefs: out.sources, truncated: out.truncated };
  } catch (e) {
    if (e instanceof GatewayError && e.kind === 'bad_request') return { data: [], sourceRefs: [] };
    throw e;
  }
}

/** Cross-patient "systolic > N" — gated already by the planner's requiresCrossPatientAccess. */
async function crossVitals(
  systolicMin: number,
  ctx: UserContext,
  env: NodeJS.ProcessEnv,
): Promise<{ data: unknown[]; sourceRefs: SourceReference[]; truncated?: boolean }> {
  const lim = limits(env);
  return svc.getCrossPatientVitalSigns(
    {
      label: 'PA',
      systolicMin,
      patientLimit: lim.maxPatients,
      resultLimit: lim.maxResults,
      vitalLimitPerPatient: lim.maxResults,
    },
    ctx,
    env,
  );
}
