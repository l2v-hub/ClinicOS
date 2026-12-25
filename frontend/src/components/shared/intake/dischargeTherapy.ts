// Raw OCR fields remain alongside the complete, operator-reviewed form in the draft.
import { emptyTherapyForm, type TherapyFormValue } from '../../operator/cartella/TherapyFormFields';
import { localIsoDate } from '../../../lib/appointmentRange';
import {
  PHARMA_FORMS,
  administrationUnitForForm,
  isInhalerForm,
  formatFraction,
  parseQuantity,
} from '../../operator/cartella/therapyDose';
import { therapyFormToInput } from './therapyFormPayload';
import {
  glucoseScaleFormRows,
  validateGlucoseScaleRows,
  type GlucoseDoseRule,
  type GlucoseScaleDoseUnit,
} from '../../operator/cartella/glucoseScale';

export interface DischargeTherapyRow {
  farmacoNome: string;
  forma: string;
  dosaggio: string;
  viaSomministrazione: string;
  quantita: string;
  orari: string[];
  giorni: string[];
  dataInizio: string;
  classe: string;
  note: string;
  originalText: string;
  stato: 'ok' | 'da_verificare';
  tipo?: 'periodica' | 'una_tantum' | 'al_bisogno';
  /** Trovata nel documento fuori dalla sezione terapia: sempre da verificare. */
  outsideTherapySection?: boolean;
  aifaWarning?: string;
  doseMode?: 'fixed' | 'glucose_scale';
  /** Unit of the scale's primary dose; missing means 'unità'. */
  glucoseDoseUnit?: GlucoseScaleDoseUnit;
  /** Imported exactly as written: rules may overlap and carry extra doses. */
  glucoseScale?: GlucoseDoseRule[];
  /** Parser warnings on the scale as written (overlaps, gaps, suspicious values). */
  glucoseScaleWarnings?: string[];
  excludedFromConfirm?: boolean;
  reviewedTherapy?: TherapyFormValue;
  importSource?: { groupId: string; inputHash: string };
  importSources?: { groupId: string; inputHash: string }[];
  /** Server-owned: the letters disagree on this drug, so the row stays in draft (never prescribed). */
  conflictDeferred?: boolean;
  conflictId?: string;
  sourceOutdated?: boolean;
  sourceReviewHash?: string;
  /** Immutable extraction evidence, distinct from verbatim document text. */
  sourceKind?: 'structured';
  structuredSource?: unknown;
  structuredOccurrenceKey?: string;
  importRowKey?: string;
}

export const CODE_TO_FORM_VIA: Record<string, string> = {
  OS: 'orale',
  IM: 'IM',
  SC: 'SC',
  EV: 'IV',
  IV: 'IV',
  SL: 'sublinguale',
  TOP: 'topico',
  TD: 'transdermica',
  INAL: 'inalatoria',
  RETT: 'rettale',
  OFT: 'oftalmica',
  OTO: 'otologica',
  NAS: 'nasale',
  VAG: 'vaginale',
};
const DAY_ABBR = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
export function dayToIso(d: string): number {
  // Keep an invalid marker instead of turning an unknown restriction into every day.
  return DAY_ABBR.findIndex((x) => x.toLowerCase() === (d || '').trim().toLowerCase()) + 1;
}

export function mapForma(raw: string): string | null {
  const f = (raw || '').trim().toLowerCase();
  if (isInhalerForm(f)) return 'inalatore';
  if (/\b(?:cpr|cp)\b|compress/.test(f)) return 'compressa';
  if (/\bcps\b|capsul/.test(f)) return 'capsula';
  if (/scir|siropp|sciropp/.test(f)) return 'sciroppo';
  if (/fial|\bfl\b/.test(f)) return 'fiala';
  if (/flac/.test(f)) return 'flacone';
  if (/bust/.test(f)) return 'bustina';
  if (/gocc|gtt|\bcoll(?:irio)?\b/.test(f)) return 'gocce';
  if (/cerott/.test(f)) return 'cerotto';
  if (/crema|pomat|gel|unguent/.test(f)) return 'crema';
  return PHARMA_FORMS.includes(f) ? f : null;
}

const UNIT_ALIASES: Record<string, string> = {
  cpr: 'compressa',
  cp: 'compressa',
  misurino: 'misurino',
  misurini: 'misurino',
  busta: 'bustina',
  buste: 'bustina',
  compressa: 'compressa',
  compresse: 'compressa',
  cps: 'capsula',
  capsula: 'capsula',
  capsule: 'capsula',
  cerotto: 'cerotto',
  cerotti: 'cerotto',
  bust: 'bustina',
  bustina: 'bustina',
  bustine: 'bustina',
  f: 'fiala',
  fl: 'fiala',
  fiala: 'fiala',
  fiale: 'fiala',
  gtt: 'gocce',
  goccia: 'gocce',
  gocce: 'gocce',
  ml: 'ml',
  puff: 'puff',
  unità: 'unità',
  unita: 'unità',
  ui: 'unità',
};
// "1.000 MG" o "1.250 MG": punto delle migliaia (1000) o decimale all'inglese (1,25)? Il documento
// non lo dice, e Number("1.000") darebbe 1. Un numero ambiguo non precompila il campo: resta
// vuoto e il valore scritto va nelle note, l'operatore lo inserisce. "0.125" non è ambiguo.
const AMBIGUOUS_THOUSANDS = /(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?![\d.])/;

function parseAdministration(raw: string, forma: string | null) {
  if (AMBIGUOUS_THOUSANDS.test(raw || '')) return { num: 0, den: 1, unit: '' };
  const match = (raw || '').trim().match(/^(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*([^\d]*)$/u);
  const qty = match ? parseQuantity(match[1].replace(/\s/g, '')) : null;
  const explicitUnit = match?.[2].trim().toLowerCase().replace(/\.$/, '') ?? '';
  // Syrup/bottle/cream is a pharmaceutical form, not an administration quantity.
  const unit = explicitUnit
    ? (UNIT_ALIASES[explicitUnit] ?? '')
    : administrationUnitForForm(forma ?? '');
  return { num: qty?.num ?? 0, den: qty?.den ?? 1, unit };
}

const DOSE_UNIT_MAP: Record<string, string> = {
  MGR: 'mg',
  MG: 'mg',
  MCG: 'mcg',
  GR: 'g',
  G: 'g',
  UI: 'UI',
  ML: 'ml',
};
export function parseDosaggio(raw: string) {
  // Compound strengths must stay raw: "20mg/ml" is not "20mg".
  if (AMBIGUOUS_THOUSANDS.test(raw || '')) return null;
  const m = (raw || '').trim().match(/^(\d+(?:[.,]\d+)?)\s*(MGR|MCG|MG|GR|G|UI|ML)$/i);
  return m ? { value: m[1].replace(',', '.'), unit: DOSE_UNIT_MAP[m[2].toUpperCase()] } : null;
}

/** Legacy imports leave unknown clinical values blank for explicit correction. */
export function dischargeRowToTherapyForm(r: DischargeTherapyRow): TherapyFormValue {
  if (r.reviewedTherapy) return { ...emptyTherapyForm(), ...structuredClone(r.reviewedTherapy) };
  if (r.sourceKind === 'structured')
    return {
      ...emptyTherapyForm(),
      farmacoNome: r.farmacoNome || '',
      // A candidate must be explicitly classified, never defaulted to an active therapy.
      stato: '',
      viaSomministrazione: '',
      dataInizio: '',
      schedules: [],
      pharmaceuticalForm: '',
    };
  const forma = mapForma(r.forma);
  const dose = parseDosaggio(r.dosaggio);
  const qty = parseAdministration(r.quantita, forma);
  const times = Array.isArray(r.orari) && r.orari.length ? r.orari : [''];
  const scale = r.doseMode === 'glucose_scale';
  return {
    ...emptyTherapyForm(),
    ...(r.tipo === 'al_bisogno' ? { tipo: 'al_bisogno' as const } : {}),
    farmacoNome: (r.farmacoNome || '').trim(),
    pharmaceuticalForm: forma ?? '',
    commercialStrengthValue: dose?.value ?? '',
    commercialStrengthUnit: dose?.unit ?? '',
    viaSomministrazione:
      CODE_TO_FORM_VIA[(r.viaSomministrazione || '').toUpperCase()] ?? r.viaSomministrazione ?? '',
    // Senza data nel documento la terapia parte dal giorno in cui la si prende in carico.
    dataInizio: r.dataInizio?.trim() || localIsoDate(),
    dataSomministrazione: '',
    doseMode: scale ? 'glucose_scale' : 'fixed',
    glucoseScale: glucoseScaleFormRows(r.glucoseScale ?? []),
    ...(scale ? { glucoseDoseUnit: r.glucoseDoseUnit ?? 'unità' } : {}),
    schedules:
      r.tipo === 'al_bisogno'
        ? []
        : times.map((time) => ({
            time: /^\d:\d{2}$/.test(time) ? `0${time}` : time,
            // Technical schedule metadata only: a scale's administered dose is resolved from glucose.
            quantityNumerator: scale ? 1 : qty.num,
            quantityDenominator: scale ? 1 : qty.den,
            administrationUnit: scale ? 'unità' : qty.unit,
          })),
    giorniSettimana: Array.isArray(r.giorni) ? r.giorni.map(dayToIso).sort((a, b) => a - b) : [],
    note: [
      r.note?.trim() || '',
      !dose && r.dosaggio ? `Dosaggio: ${r.dosaggio}` : '',
      r.tipo === 'al_bisogno' && r.quantita
        ? `Quantità riportata nel documento: ${r.quantita}`
        : // Una quantità ambigua non precompila il campo: il valore scritto resta qui, visibile.
          !scale && AMBIGUOUS_THOUSANDS.test(r.quantita || '')
          ? `Quantità: ${r.quantita}`
          : '',
    ]
      .filter(Boolean)
      .join(' — '),
  };
}

export function therapyFormToDischargeRow(
  v: TherapyFormValue,
  base: DischargeTherapyRow,
): DischargeTherapyRow {
  const first = v.schedules[0];
  return {
    ...base,
    reviewedTherapy: structuredClone(v),
    farmacoNome: v.farmacoNome.trim(),
    forma: v.pharmaceuticalForm,
    dosaggio: v.commercialStrengthValue.trim()
      ? `${v.commercialStrengthValue} ${v.commercialStrengthUnit}`.trim()
      : '',
    viaSomministrazione: v.viaSomministrazione,
    tipo: v.tipo,
    doseMode: v.doseMode ?? 'fixed',
    glucoseScale:
      v.doseMode === 'glucose_scale'
        ? validateGlucoseScaleRows(v.glucoseScale ?? [], v.glucoseDoseUnit).protocol?.rules
        : undefined,
    glucoseDoseUnit: v.doseMode === 'glucose_scale' ? (v.glucoseDoseUnit ?? 'unità') : undefined,
    quantita:
      v.doseMode === 'glucose_scale'
        ? ''
        : first
          ? `${formatFraction(first.quantityNumerator, first.quantityDenominator)} ${first.administrationUnit}`.trim()
          : '',
    orari: v.schedules.map((s) => s.time),
    giorni: v.giorniSettimana.map((n) => DAY_ABBR[n - 1] ?? ''),
    dataInizio: v.dataInizio,
    note: v.note,
    // Editing one field is not an acknowledgement of ambiguous OCR source text.
    stato: base.stato,
  };
}

export function dischargeRowToTherapyInput(
  r: DischargeTherapyRow,
  operatoreNome?: string,
): Record<string, unknown> {
  const input = therapyFormToInput(dischargeRowToTherapyForm(r), operatoreNome);
  // Provenance stays on the imported row and its source document, separate from clinical notes.
  return {
    ...input,
    ...(!r.reviewedTherapy && r.dosaggio ? { dosaggio: r.dosaggio } : {}),
  };
}
