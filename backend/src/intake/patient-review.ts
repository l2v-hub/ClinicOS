import { Prisma } from '@prisma/client';
import type { Operator } from '../ai/auth.js';
import { assessmentTransaction, lockPatient } from '../assessments/access.js';
import { isConcurrentWriteConflict } from '../therapies/administration-record.js';
import { deferredTherapies } from './therapy-selection.js';
import {
  parseDischargeTherapy,
  parseTherapyLine,
  therapyTextForProposal,
  type ParsedTherapyRow,
} from './parse-discharge-therapy.js';
import {
  legacyTherapyClocks,
  normalizeTherapyClock,
  oneTimeSlot,
} from '../therapies/slot-scheduling.js';

export const LEGACY_PAIN_MAX_DRAFTS = 100;
export const LEGACY_PAIN_MAX_BYTES = 2 * 1024 * 1024;
export const LEGACY_PAIN_TOO_LARGE = 'intake_review_legacy_pain_too_large';
export interface LegacyPainDraft {
  draftId: string;
  confirmedAt: string | null;
  pain: Prisma.JsonValue;
}
export type LegacyPainReview =
  | { legacyPainDrafts: LegacyPainDraft[]; legacyPainError: null }
  | { legacyPainDrafts: null; legacyPainError: typeof LEGACY_PAIN_TOO_LARGE };
interface ReviewDraft {
  id: string;
  data: Record<string, unknown>;
  importJobId: string | null;
}

export async function patientIntakeReview(
  patientId: string,
  actor: Operator,
  planRows: ParsedTherapyRow[] = [],
) {
  // A concurrent PS row-version write may invalidate this snapshot's scoped SHARE lock.
  // Retry only declared conflicts, with a fresh, complete read-only snapshot (at most three).
  for (let attempt = 1; ; attempt++) {
    try {
      return await assessmentTransaction(
        async (tx) => {
          // Scope is locked; RepeatableRead also covers historical reconciliation without a parent write lock.
          await lockPatient(tx, patientId, actor);
          const drafts = await tx.$queryRaw<ReviewDraft[]>`
      SELECT id, "importJobId",
        CASE WHEN jsonb_typeof(data) = 'object' THEN data - 'dolore' ELSE '{}'::jsonb END AS data
      FROM "PatientIntakeDraft"
      WHERE "confirmedPatientId" = ${patientId} AND status = 'confirmed'
      ORDER BY "confirmedAt" DESC NULLS LAST, id DESC`;
          const [budget] = await tx.$queryRaw<
            Array<{ count: bigint; bytes: bigint; medications: unknown }>
          >`
      SELECT COUNT(*)::bigint AS count,
        COALESCE(SUM(octet_length((data->'dolore')::text)), 0)::bigint AS bytes,
        (SELECT data->'farmaci' FROM "Cartella" WHERE "patientId" = ${patientId}) AS medications
      FROM "PatientIntakeDraft"
      WHERE "confirmedPatientId" = ${patientId} AND status = 'confirmed'
        AND jsonb_typeof(data) = 'object' AND data ? 'dolore'`;
          let legacy: LegacyPainReview;
          if (
            budget.count > BigInt(LEGACY_PAIN_MAX_DRAFTS) ||
            budget.bytes > BigInt(LEGACY_PAIN_MAX_BYTES)
          ) {
            legacy = { legacyPainDrafts: null, legacyPainError: LEGACY_PAIN_TOO_LARGE };
          } else {
            const rows = await tx.$queryRaw<
              Array<{ draftId: string; confirmedAt: Date | null; pain: Prisma.JsonValue }>
            >`
        SELECT id AS "draftId", "confirmedAt", data->'dolore' AS pain
        FROM "PatientIntakeDraft"
        WHERE "confirmedPatientId" = ${patientId} AND status = 'confirmed'
          AND jsonb_typeof(data) = 'object' AND data ? 'dolore'
        ORDER BY "confirmedAt" DESC NULLS LAST, id DESC`;
            legacy = {
              legacyPainDrafts: rows.map((row) => ({
                ...row,
                confirmedAt: row.confirmedAt?.toISOString() ?? null,
              })),
              legacyPainError: null,
            };
          }
          const documents = await tx.patientDocument.findMany({
            where: {
              patientId,
              importJobId: {
                in: drafts.flatMap((draft) => (draft.importJobId ? [draft.importJobId] : [])),
              },
            },
            select: { id: true },
          });
          const pendingTherapies: Array<
            ReturnType<typeof deferredTherapies>[number] & {
              proposal?: ParsedTherapyRow;
              existingTherapyId?: string;
            }
          > = drafts.flatMap((draft) => deferredTherapies(draft.data));
          const nameKey = (name: string) =>
            name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');
          const prescriptions = await tx.patientTherapy.findMany({
            where: { patientId, stato: 'attiva' },
            select: {
              id: true,
              farmacoNome: true,
              tipo: true,
              orarioSpecifico: true,
              orarioSomministrazione: true,
              schedules: { select: { time: true, fascia: true } },
            },
          });
          const recorded = new Map<string, Set<string>>();
          for (const prescription of prescriptions) {
            const key = nameKey(prescription.farmacoNome);
            const clocks = recorded.get(key) ?? new Set<string>();
            const scheduled =
              prescription.tipo === 'una_tantum'
                ? [oneTimeSlot(prescription)?.time]
                : prescription.schedules.length
                  ? prescription.schedules.map(({ time }) => normalizeTherapyClock(time))
                  : (legacyTherapyClocks(prescription) ?? []);
            for (const clock of scheduled) if (clock) clocks.add(clock);
            recorded.set(key, clocks);
          }
          const needsReview = (name: string, times: string[]) => {
            const clocks = recorded.get(nameKey(name));
            return !clocks || times.some((clock) => !clocks.has(clock));
          };
          for (const row of pendingTherapies) {
            if (row.proposal) {
              const matches = prescriptions.filter(
                (item) => nameKey(item.farmacoNome) === nameKey(row.name),
              );
              if (matches.length === 1) row.existingTherapyId = matches[0].id;
              if (matches.length > 1) delete row.proposal;
            }
          }
          const seen = new Set(
            pendingTherapies.map(({ name, times }) =>
              JSON.stringify([nameKey(name), [...times].sort()]),
            ),
          );
          const add = (row: (typeof pendingTherapies)[number]) => {
            const key = JSON.stringify([nameKey(row.name), [...row.times].sort()]);
            if (seen.has(key) || !needsReview(row.name, row.times)) return;
            const matches = prescriptions.filter(
              (item) => nameKey(item.farmacoNome) === nameKey(row.name),
            );
            if (matches.length === 1) row.existingTherapyId = matches[0].id;
            if (matches.length > 1) delete row.proposal;
            pendingTherapies.push(row);
            seen.add(key);
          };
          const source = await tx.patientNarrativeSection.findUnique({
            where: { patientId_sectionKey: { patientId, sectionKey: 'THERAPY' } },
            select: { originalText: true, reviewedText: true },
          });
          const retainedText = source?.reviewedText ?? source?.originalText;
          for (const row of [
            ...(retainedText
              ? parseDischargeTherapy(therapyTextForProposal(`Piano terapeutico\n${retainedText}`))
              : []),
            ...planRows,
          ]) {
            if (
              !row.farmacoNome ||
              (!row.orari.length && !row.quantita && !row.tipo && !row.glucoseScale?.length)
            )
              continue;
            add({
              name: row.farmacoNome,
              dose: [row.quantita, row.dosaggio].filter(Boolean).join(' · '),
              route: row.viaSomministrazione,
              frequency: row.giorni.join(', '),
              times: row.orari,
              notes: row.originalText,
              proposal: row,
              reason:
                'Nel piano terapeutico scritto. Confronta la prescrizione registrata prima di confermare.',
            });
          }
          if (Array.isArray(budget.medications)) {
            for (const candidate of budget.medications) {
              if (!candidate || typeof candidate !== 'object' || candidate.stato !== 'attivo')
                continue;
              const legacy = candidate as Record<string, unknown>;
              const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
              const name = text(legacy.nome);
              if (!name) continue;
              const frequency = text(legacy.frequenza);
              const times = [
                ...['08', '12', '16', '18', '20'].flatMap((hour) =>
                  /^(?:[x✓]|[1-9]\d*(?:[.,/]\d+)?(?:\s.*)?|0[.,][1-9]\d*)$/i.test(
                    text(legacy[`h${hour}`]),
                  )
                    ? [`${hour}:00`]
                    : [],
                ),
                ...Array.from(frequency.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g), ([clock]) =>
                  normalizeTherapyClock(clock)!,
                ),
              ];
              add({
                name,
                dose: text(legacy.dose),
                route: text(legacy.via),
                frequency,
                times: [...new Set(times)].sort(),
                proposal: {
                  ...parseTherapyLine(
                    [name, text(legacy.dose), text(legacy.via)].filter(Boolean).join(' '),
                  ),
                  farmacoNome: name,
                  orari: [...new Set(times)].sort(),
                  viaSomministrazione: text(legacy.via),
                  note: text(legacy.note),
                },
                notes: text(legacy.note),
                reason:
                  'Farmaco conservato nella cartella precedente. Verifica e registra la prescrizione.',
              });
            }
          }
          const therapyPlanDocuments = await tx.patientDocument.findMany({
            where: { patientId, assessmentId: null, documentType: 'piano_terapeutico' },
            select: { id: true, originalName: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 25,
          });
          return {
            draftId: drafts[0]?.id ?? null,
            deferredTherapies: pendingTherapies,
            therapyPlanDocuments,
            sourceDocumentIds: documents.map((document) => document.id),
            ...legacy,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    } catch (error) {
      if (attempt >= 3 || !isConcurrentWriteConflict(error)) throw error;
    }
  }
}
