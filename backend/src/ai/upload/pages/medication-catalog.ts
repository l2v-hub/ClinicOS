import { parseTherapyLine } from '../../../intake/parse-discharge-therapy.js';
import { normalizza } from '../../../services/farmaci/normalizza.js';
import type { FarmacoTrovato } from '../../../services/farmaci/search-model.js';
import { type Json } from './model.js';

export function writtenDrugName(source: string): string {
  return parseTherapyLine(source).farmacoNome;
}

export function exactProduct(
  source: string,
  candidates: FarmacoTrovato[],
  hasMore: boolean,
  parsedName = writtenDrugName(source),
): FarmacoTrovato | undefined {
  if (hasMore) return;
  const aic = source.match(/\bAIC\s*[:.]?\s*(\d{9})\b/i)?.[1];
  const name = normalizza(parsedName);
  const exact = candidates.filter((drug) =>
    aic ? drug.aic === aic : normalizza(drug.denominazione).split(' ')[0] === name,
  );
  if (exact.length === 1) return exact[0];
  return undefined;
}

export function medicationReviewCandidate(row: Json, message: string, extra: Json = {}): Json {
  return {
    ...row,
    ...extra,
    stato: 'da_verificare',
    aifaWarning: message,
  };
}

export function aifaDocumentReference(link: string | null) {
  if (!link) return;
  try {
    const url = new URL(link);
    const match = url.pathname.match(
      /^\/aifa-bdf-eif-be\/1\.0\.0\/organizzazione\/([1-9]\d{0,8})\/farmaci\/([1-9]\d{0,8})\/stampati$/,
    );
    if (
      url.origin === 'https://api.aifa.gov.it' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.searchParams.size === 1 &&
      url.searchParams.get('ts') === 'RCP' &&
      match
    )
      return { organizzazione: match[1], farmaco: match[2], tipo: 'RCP' as const };
  } catch {
    return;
  }
}

export const medicationGateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'letter', 'rcp', 'reason'],
  properties: {
    verdict: { type: 'string', enum: ['deviation', 'consistent', 'inconclusive'] },
    letter: { type: 'string' },
    rcp: { type: 'string' },
    reason: { type: 'string' },
  },
};

export function attachMedicationGate(row: Json, value: Json, rcpText: string, aic: string): Json {
  const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim() : '');
  const letter = clean(value.letter);
  const rcp = clean(value.rcp);
  const match =
    letter && rcp && clean(row.originalText).includes(letter) && clean(rcpText).includes(rcp);
  if (!match || (value.verdict !== 'consistent' && value.verdict !== 'deviation'))
    return medicationReviewCandidate(row, 'AIFA: confronto della posologia non conclusivo.', {
      aifaReview: { aic, status: 'inconclusive' },
    });
  const aifaReview = { aic, status: value.verdict, letter, rcp };
  if (value.verdict === 'deviation')
    return medicationReviewCandidate(
      row,
      `AIFA: possibile scostamento dal RCP. Lettera: «${letter}». RCP: «${rcp}».`,
      { aifaReview },
    );
  return { ...row, aifaReview };
}

/** Fill only fields supported by an explicit administration phrase in the letter. */
export function modelMedicationRow(row: Json): Json {
  const source = String(row.originalText ?? '');
  const parsed = parseTherapyLine(source);
  const name = parsed.farmacoNome || String(row.farmacoNome ?? '').trim();
  if (!name || (row.doseMode === 'glucose_scale' && !row.farmacoNome)) return row;
  const modeled = { ...row, farmacoNome: name };
  if (row.doseMode === 'glucose_scale') return modeled;
  if (!parsed.quantita) return modeled;
  return {
    ...modeled,
    quantita: parsed.quantita,
    dosaggio: parsed.dosaggio,
    viaSomministrazione: parsed.viaSomministrazione || row.viaSomministrazione,
    orari: parsed.orari,
    ...(parsed.tipo ? { tipo: parsed.tipo } : {}),
    note: parsed.note || row.note,
    stato: 'da_verificare',
  };
}
