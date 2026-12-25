// REQ-093 (BUG-055): exact-fraction dosing helpers (frontend mirror of backend lib/therapy-dose).
// Fractions are kept EXACT; mg equivalents are derived for display only.

export interface ScheduleRow {
  time: string; // "HH:MM"
  quantityNumerator: number;
  quantityDenominator: number;
  administrationUnit: string;
}

// Quick fraction presets the operator can offer (value = num/den, label for the chip).
export const FRACTION_PRESETS: { key: string; label: string; num: number; den: number }[] = [
  { key: '1', label: '1', num: 1, den: 1 },
  { key: '3/4', label: '¾', num: 3, den: 4 },
  { key: '1/2', label: '½', num: 1, den: 2 },
  { key: '1/3', label: '⅓', num: 1, den: 3 },
  { key: '1/4', label: '¼', num: 1, den: 4 },
];

// Administration units. Solid divisible forms support fractions; liquids/counts are whole amounts.
export const ADMIN_UNITS = [
  'compressa',
  'capsula',
  'cerotto',
  'ml',
  'gocce',
  'unità',
  'bustina',
  'fiala',
  'puff',
  'misurino',
];
export const DIVISIBLE_UNITS = new Set(['compressa']); // tablet is the only inherently splittable form

export function isPatchUnit(unit: string): boolean {
  return /^cerott[oi]$/i.test(unit.trim());
}

export function hasDividedPatch(schedules: ScheduleRow[]): boolean {
  return schedules.some(
    (s) => isPatchUnit(s.administrationUnit) && s.quantityNumerator % s.quantityDenominator !== 0,
  );
}

/** Only counted forms have an unambiguous administration unit. */
export function administrationUnitForForm(form: string): string {
  if (form === 'inalatore') return 'puff';
  return ADMIN_UNITS.includes(form) ? form : '';
}

/** Recognize inhaler formulations without treating every inhaled liquid as a puff. */
export function isInhalerForm(raw: string): boolean {
  const form = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  // These forms keep their own explicit administration unit (ml, fiala, capsula, ...).
  if (/nebul|nasal|oromucos|cutane|capsul|fial/.test(form)) return false;
  if (/\binalator[ei]\b/.test(form)) return true;
  const inhaled = /\b(?:inalazion[ei]|inalatori[aoe])\b/.test(form);
  return inhaled && /\b(?:polver[ei]|pressurizzat[aeio]|spray)\b/.test(form);
}

export const PHARMA_FORMS = [
  'compressa',
  'capsula',
  'sciroppo',
  'fiala',
  'flacone',
  'bustina',
  'gocce',
  'inalatore',
  'cerotto',
  'crema',
];
export const STRENGTH_UNITS = ['mg', 'g', 'mcg', 'ml', 'UI', '%'];

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a || 1;
}

export function normalizeFraction(num: number, den: number): { num: number; den: number } {
  let n = Math.round(num);
  let d = Math.round(den) || 1;
  if (d < 0) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { num: n / g, den: d / g };
}

/** "1", "3/4", "1/2", "5" (for 5/1). */
export function formatFraction(num: number, den: number): string {
  const { num: n, den: d } = normalizeFraction(num, den);
  if (d === 1) return String(n);
  return `${n}/${d}`;
}

/** Parse free text like "1/3", "0.5", "2" into an exact fraction (no decimal storage). */
export function parseQuantity(text: string): { num: number; den: number } | null {
  const t = (text || '').trim().replace(',', '.');
  if (!t) return null;
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) {
    const n = parseInt(frac[1], 10);
    const d = parseInt(frac[2], 10);
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || n <= 0 || d <= 0) return null;
    return normalizeFraction(n, d);
  }
  // Solo interi/decimali espliciti: esponenti e prefissi numerici non sono dosi supportate.
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(t)) return null;
  const num = Number(t);
  if (!Number.isFinite(num) || num <= 0) return null;
  // Convert a decimal to an exact fraction over a power of ten, then reduce.
  if (Number.isInteger(num)) return Number.isSafeInteger(num) ? { num, den: 1 } : null;
  const decimals = (t.split('.')[1] || '').length;
  const den = Math.pow(10, decimals);
  const numerator = Math.round(num * den);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(den) || numerator <= 0) return null;
  return normalizeFraction(numerator, den);
}

/** mg (or strength-unit) equivalent for a fraction of the commercial strength. */
export function computeEquivalent(
  num: number,
  den: number,
  strengthValue?: number | null,
  strengthUnit?: string | null,
): string | null {
  if (strengthValue == null || !(strengthValue > 0) || !strengthUnit) return null;
  const mg = (num / (den || 1)) * strengthValue;
  const rounded = Math.round(mg * 100) / 100;
  return `${Number.isInteger(mg) ? '' : '≈ '}${rounded} ${strengthUnit}`;
}

/** "08:00 — 1/2 compressa — equivalente a 50 mg" */
export function scheduleLabel(
  s: ScheduleRow,
  strengthValue?: number | null,
  strengthUnit?: string | null,
): string {
  const frac = formatFraction(s.quantityNumerator, s.quantityDenominator);
  let label = `${s.time} — ${frac} ${s.administrationUnit}`;
  const eq = computeEquivalent(
    s.quantityNumerator,
    s.quantityDenominator,
    strengthValue,
    strengthUnit,
  );
  if (eq) label += ` — equivalente a ${eq}`;
  return label;
}

/** Parse the configurable allowedFractions string ("1,1/2,1/4") into preset keys. Default: whole only. */
export function parseAllowedFractions(raw?: string | null): Set<string> {
  if (!raw || !raw.trim()) return new Set(['1']);
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}
