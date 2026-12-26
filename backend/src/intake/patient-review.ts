import { Prisma } from '@prisma/client';
import type { Operator } from '../ai/auth.js';
import { assessmentTransaction, lockPatient } from '../assessments/access.js';
import { isConcurrentWriteConflict } from '../therapies/administration-record.js';
import { deferredTherapies } from './therapy-selection.js';
import { parseDischargeTherapy } from './parse-discharge-therapy.js';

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

export async function patientIntakeReview(patientId: string, actor: Operator) {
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
          const [budget] = await tx.$queryRaw<Array<{ count: bigint; bytes: bigint }>>`
      SELECT COUNT(*)::bigint AS count,
        COALESCE(SUM(octet_length((data->'dolore')::text)), 0)::bigint AS bytes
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
          const pendingTherapies = drafts.flatMap((draft) => deferredTherapies(draft.data));
          const [chart] = await tx.$queryRaw<Array<{ medications: unknown }>>`
            SELECT data->'farmaci' AS medications FROM "Cartella" WHERE "patientId" = ${patientId}`;
          const nameKey = (name: string) =>
            name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');
          const prescriptions = await tx.patientTherapy.findMany({
            where: { patientId },
            select: { farmacoNome: true },
            distinct: ['farmacoNome'],
          });
          const registered = new Set(prescriptions.map(({ farmacoNome }) => nameKey(farmacoNome)));
          const pending = new Set(pendingTherapies.map(({ name }) => nameKey(name)));
          if (Array.isArray(chart?.medications)) {
            for (const candidate of chart.medications) {
              if (!candidate || typeof candidate !== 'object' || candidate.stato !== 'attivo')
                continue;
              const legacy = candidate as Record<string, unknown>;
              const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
              const name = text(legacy.nome);
              if (!name || registered.has(nameKey(name)) || pending.has(nameKey(name))) continue;
              pendingTherapies.push({
                name,
                dose: text(legacy.dose),
                route: text(legacy.via),
                frequency: text(legacy.frequenza),
                times: [],
                notes: text(legacy.note),
                reason:
                  'Farmaco conservato nella cartella precedente. Verifica e registra la prescrizione.',
              });
              pending.add(nameKey(name));
            }
          }
          if (!pendingTherapies.length && !prescriptions.length) {
            const source = await tx.patientNarrativeSection.findUnique({
              where: { patientId_sectionKey: { patientId, sectionKey: 'THERAPY' } },
              select: { originalText: true, reviewedText: true },
            });
            const retainedText = source?.reviewedText ?? source?.originalText;
            if (retainedText) {
              pendingTherapies.push(
                ...parseDischargeTherapy(retainedText).map((row) => ({
                  name: row.farmacoNome || 'Farmaco da verificare',
                  dose: [row.quantita, row.dosaggio].filter(Boolean).join(' · '),
                  route: row.viaSomministrazione,
                  frequency: row.giorni.join(', '),
                  times: row.orari,
                  notes: row.originalText,
                  reason:
                    'Riportata nella lettera. Verifica e registra la prescrizione nella cartella.',
                })),
              );
            }
          }
          return {
            draftId: drafts[0]?.id ?? null,
            deferredTherapies: pendingTherapies,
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
