import { reviewedTherapyRows } from './clinical-review.js';
import type { DischargeNarrativeDraft } from '../../sections/narrative.js';
import {
  exactStructuredVariant,
  representsStructuredItem,
  sameTherapySource,
  therapySourceInventory,
} from '../../../intake/therapy-source-inventory.js';
import { hash, object, type Json } from './model.js';
import { importSource } from './review.js';
import type { Conflict, Decision, GroupResult } from './results.js';

const normalized = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
const values = (v: unknown): Json[] => (Array.isArray(v) ? v.map(object) : []);
const nameOf = (value: unknown) => normalized(value);

function selection(result: Json, conflict: Conflict) {
  const decisions = object(result._review).decisions as Decision[];
  const decision = decisions?.find((d) => d.conflictId === conflict.id);
  return decision?.action === 'select'
    ? conflict.candidates.find((c) => c.id === decision.candidateId)
    : undefined;
}

/** Resolve only explicit merge decisions; the immutable narrative still contains every source. */
function selectedValue(result: Json, field: string, item?: Json): unknown {
  const [section, key] = field.split('.');
  const value = item ?? object(object(result[section])[key]);
  if (value.status !== 'conflict') return value.value;
  const conflict = (result._conflicts as Conflict[]).find(
    (c) => c.field === field && c.itemKey === value.key,
  );
  return conflict ? selection(result, conflict)?.value : undefined;
}

export function pageDraftNarrative(result: Json): DischargeNarrativeDraft {
  const narrative = structuredClone(result._narrative) as DischargeNarrativeDraft;
  const fields = {
    firstName: 'nome',
    lastName: 'cognome',
    dateOfBirth: 'dataNascita',
    sex: 'sesso',
    phone: 'telefono',
    email: 'email',
    address: 'indirizzo',
  };
  for (const [to, from] of Object.entries(fields))
    (narrative as unknown as Json)[to] = String(selectedValue(result, `anagrafica.${from}`) ?? '');
  narrative.fiscalCode = String(selectedValue(result, 'cartella.codiceFiscale') ?? '');
  for (const [key, textField, valueKey] of [
    ['diagnosi', 'diagnosisText', 'descrizione'],
    ['allergie', 'allergiesText', 'allergene'],
  ] as const) {
    const list = object(object(result.cartella)[key]);
    if (values(list.items).length) {
      narrative[textField] = values(list.items)
        .map((item) => object(selectedValue(result, `cartella.${key}`, item))[valueKey])
        .filter(Boolean)
        .join('\n');
      if (key === 'allergie' && !['conflicting', 'unclear'].includes(narrative.allergyStatus))
        narrative.allergyStatus = narrative.allergiesText ? 'present' : 'not_documented';
    }
  }
  return narrative;
}

const REFERENT_RELATIONS = [
  'coniuge',
  'figlio',
  'genitore',
  'fratello_sorella',
  'nipote',
  'amico_caregiver',
  'tutore',
  'altro',
];
// A structure whose own name says it is a hospital; anything else is left to the operator.
const HOSPITAL_NAME =
  /\b(?:ospedal\w*|policlinic\w*|nosocomi\w*|irccs|ausl|aulss|asst|azienda\s+(?:ospedalier\w*|sanitaria)|presidio\s+ospedalier\w*)\b/i;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const province = (v: unknown) => (/^[a-z]{2}$/i.test(text(v)) ? text(v).toUpperCase() : '');
const filledOnly = (o: Record<string, string>): Json =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v));

/**
 * Intake fields the letter fills beyond the narrative: birthplace, residence, the person to
 * contact and where the patient comes from. Same rule as every other field: only values the
 * extraction returned (and, across letters, the candidate the operator selected); a value that
 * does not have the form the intake expects (province, CAP, relation) is left out, not adapted.
 */
export function pageDraftExtras(result: Json): { anagrafica: Json; ingresso: Json } {
  const ana = (key: string) => text(selectedValue(result, `anagrafica.${key}`));
  const cart = (key: string) => text(selectedValue(result, `cartella.${key}`));
  const relation = ana('contattoEmergenzaRelazione');
  const structure = cart('strutturaDimettente');
  const ward = cart('repartoDimettente');
  return {
    anagrafica: filledOnly({
      comuneNascita: ana('comuneNascita'),
      provinciaNascita: province(ana('provinciaNascita')),
      comune: ana('comune'),
      provincia: province(ana('provincia')),
      cap: /^\d{5}$/.test(ana('cap')) ? ana('cap') : '',
      // "Bianchi Marta (figlia)": the relation has its own field.
      referenteNome: ana('contattoEmergenzaNome')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim(),
      referenteRelazione: REFERENT_RELATIONS.includes(relation) ? relation : '',
      referenteTelefono: ana('contattoEmergenzaTel'),
    }),
    ingresso: filledOnly({
      provenienza: HOSPITAL_NAME.test(structure) ? 'ospedale' : '',
      centroInviante: [structure, ward].filter(Boolean).join(' — '),
      motivoIngresso: cart('motivoRicovero'),
    }),
  };
}

/** Parse per letter, avoiding synthetic group headings and retaining exact original row text. */
export function pageTherapyRows(result: Json): Json[] {
  const groups = result._groups as GroupResult[];
  const conflicts = (result._conflicts as Conflict[]).filter((c) =>
    ['cartella.farmaci', 'cartella.terapie'].includes(c.field),
  );
  const seen = new Map<string, Json>();
  for (const group of groups) {
    const groupConflicts = conflicts.filter((c) =>
      c.candidates.some((candidate) => candidate.sources.some((s) => s.groupId === group.groupId)),
    );
    const reviewed = group.clinicalReview
      ? reviewedTherapyRows(group.clinicalReview, group._narrative.therapyText)
      : null;
    const inventory = group.medicationRows
      ? [
          ...group.medicationRows,
          ...(reviewed ?? []).filter(
            (row) => !group.medicationRows!.some((stored) => sameTherapySource(stored, row)),
          ),
        ]
      : (reviewed ??
        therapySourceInventory(
          group._narrative as unknown as Record<string, unknown>,
          object(object(group._full).cartella).farmaci,
        ));
    for (const row of inventory) {
      const matches = groupConflicts.filter(
        (c) =>
          c.field === 'cartella.terapie' ||
          c.candidates.some(
            (candidate) => nameOf(object(candidate.value).nome) === normalized(row.farmacoNome),
          ),
      );
      // A structured conflict that cannot be tied to a parsed name cannot authorize a prescription.
      const relevant = matches.length ? matches : groupConflicts;
      const blocked = relevant.find((c) => {
        const selected = selection(result, c);
        return (
          !selected?.sources.some((s) => s.groupId === group.groupId) ||
          (c.field === 'cartella.farmaci' &&
            !(row.structuredSource !== undefined
              ? exactStructuredVariant(row, selected.value)
              : representsStructuredItem(row, object(selected.value))))
        );
      });
      const source = { groupId: group.groupId, inputHash: group.inputHash };
      const candidate: Json = {
        ...row,
        importSource: source,
        importSources: [source],
        sourceOutdated: false,
        ...(blocked
          ? {
              conflictDeferred: true,
              conflictId: blocked.id,
              excludedFromConfirm: true,
              stato: 'da_verificare',
            }
          : {}),
      };
      const signature = hash(row);
      const duplicate = seen.get(signature);
      if (duplicate && duplicate.conflictDeferred && !blocked)
        seen.set(signature, {
          ...candidate,
          importSources: [...(duplicate.importSources as unknown[]), source],
        });
      else if (duplicate) (duplicate.importSources as unknown[]).push(source);
      else seen.set(signature, candidate);
    }
  }
  return [...seen.values()];
}

export function attachPageDraftSource(seeded: Json, result: Json): Json {
  return {
    ...seeded,
    terapiaImport: pageTherapyRows(result),
    _narrative: result._narrative,
    _terapiaText: object(result._narrative).therapyText ?? '',
    _importSource: importSource(result),
    _importReview: result._review,
    _importProposals: [],
  };
}

export function refreshedPageData(existing: Json, result: Json): Json {
  const current = importSource(result);
  const previous = object(existing._importSource);
  const oldHashes = object(previous.groupHashes);
  const newHashes = current.groupHashes;
  const incoming = pageTherapyRows(result);
  const rows = values(existing.terapiaImport).map((row) => {
    const source = object(row.importSource);
    if (!source.groupId) return row;
    const sources = values(row.importSources).length ? values(row.importSources) : [source];
    const now = incoming.find((candidate) => sameTherapySource(candidate, row));
    const changed =
      sources.some((s) => oldHashes[String(s.groupId)] !== newHashes[String(s.groupId)]) ||
      !now ||
      Boolean(row.conflictDeferred) !== Boolean(now.conflictDeferred);
    if (!changed) return row;
    return {
      ...row,
      sourceOutdated: true,
      stato: 'da_verificare',
      ...(now?.conflictDeferred
        ? { conflictDeferred: true, conflictId: now.conflictId, excludedFromConfirm: true }
        : { conflictDeferred: false }),
    };
  });
  const proposals: Json[] = [];
  for (const row of incoming) {
    const source = object(row.importSource);
    // The raw line is parsed deterministically. Group order must never manufacture
    // a second prescription merely because the primary provenance changed.
    if (rows.some((old) => sameTherapySource(old, row))) continue;
    const id = hash([row.importRowKey ?? row.originalText, row.conflictId ?? null]);
    const prior = values(existing._importProposals).find((p) => p.id === id);
    proposals.push(
      prior
        ? { ...prior, ...source, row }
        : {
            id,
            ...source,
            row,
            kind: oldHashes[String(source.groupId)] ? 'changed' : 'new',
            status: 'pending',
          },
    );
  }
  // Clinical/manual fields and reviewedTherapy remain exactly as saved by the operator.
  return {
    ...existing,
    terapiaImport: rows,
    _importSource: current,
    _importReview: result._review,
    _importProposals: proposals,
    _narrative: result._narrative,
    _sections: result._sections,
    _terapiaText: object(result._narrative).therapyText ?? '',
  };
}
