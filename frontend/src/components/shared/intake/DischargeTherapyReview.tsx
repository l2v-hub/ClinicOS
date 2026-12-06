// #156: "Terapie rilevate dalla lettera di dimissioni" — review of the therapy rows parsed from the
// discharge letter (draft.data.terapiaImport). ONE row per drug; incomplete rows are flagged
// "da verificare" (never dropped). #280: each row is reviewed in the SAME form used for manual
// therapy creation (TherapyFormFields), prefilled via dischargeRowToTherapyForm, with the original
// extracted text alongside for comparison; edits fold back into the raw row so the unchanged
// confirm path (dischargeRowToTherapyInput) reads them.

import {
  INTAKE_PRESCRIBER_SUGGESTIONS,
  buildIntakeTherapyReview,
  therapyInputIssues,
} from './intakeTherapies';
import { Fragment, useContext, useEffect, useId, useState } from 'react';
import type { TherapyCorrectionTarget } from './intakeTherapyNavigation';
import { IntakeAiSourceContext } from './intakeAiOrigin';
import { therapySourceChip } from './intakeDocumentPages';
import { TherapyImportSource } from './TherapyImportSource';
import { therapyFieldFeedback } from '../../operator/cartella/therapyFieldFeedback';
import { GlucoseScaleWarnings } from '../../operator/cartella/GlucoseScaleEditor';
import {
  TherapyFormFields,
  type TherapyFormValue,
} from '../../operator/cartella/TherapyFormFields';
import {
  dischargeRowToTherapyForm,
  therapyFormToDischargeRow,
  type DischargeTherapyRow,
} from './dischargeTherapy';

interface Props {
  rows: DischargeTherapyRow[];
  onChange: (rows: DischargeTherapyRow[]) => void;
  operatoreNome?: string;
  sourceText?: string;
  sourceResultHash?: string;
  compact?: boolean;
  correction?: TherapyCorrectionTarget | null;
  /** Flusso «da documenti»: torna alla revisione, dove si sceglie il valore dei conflitti. */
  onBackToDocuments?: () => void;
}

export function DischargeTherapyReview({
  rows,
  onChange,
  operatoreNome,
  sourceText,
  sourceResultHash,
  compact = false,
  correction,
  onBackToDocuments,
}: Props) {
  const id = useId();
  const source = useContext(IntakeAiSourceContext);
  const [openRow, setOpenRow] = useState<number | null>(null);
  const correctionIndex = correction?.type === 'import' ? correction.index : undefined;
  useEffect(() => {
    // Keep a row open after IntakeWorkspace consumes the one-shot correction target.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (compact && correctionIndex !== undefined) setOpenRow(correctionIndex);
  }, [compact, correctionIndex]);
  // reviewedTherapy holds the full form; the parent draft remains the only source of truth.
  const forms = rows.map(dischargeRowToTherapyForm);

  function updateForm(i: number, next: TherapyFormValue) {
    onChange(rows.map((r, idx) => (idx === i ? therapyFormToDischargeRow(next, r) : r)));
  }

  // Keep the complete source row in the draft when it is excluded from this confirmation.
  // A row deferred by the server for a document conflict cannot be re-included here: the
  // backend rejects it (conflict_deferred) and every later autosave of the draft would fail.
  function toggleDeferred(i: number) {
    if (rows[i]?.conflictDeferred) return;
    onChange(
      rows.map((row, index) =>
        index === i ? { ...row, excludedFromConfirm: !row.excludedFromConfirm } : row,
      ),
    );
  }

  if (!Array.isArray(rows) || (rows.length === 0 && !sourceText?.trim())) return null;
  const review = buildIntakeTherapyReview({ terapiaImport: rows });
  const chips = rows.map((r) => therapySourceChip(source.job, r));
  const daVerificare = review.filter((r) => !r.excluded && r.issues.length > 0).length;

  const indices = rows.map((_, index) => index);
  if (compact) {
    const pending = (i: number) =>
      Number(!review[i].excluded && (review[i].issues.length > 0 || rows[i].sourceOutdated));
    indices.sort(
      (a, b) =>
        Number(forms[a].tipo === 'al_bisogno') - Number(forms[b].tipo === 'al_bisogno') ||
        pending(b) - pending(a),
    );
  }

  return (
    <section
      className="discharge-therapy-review"
      data-testid="discharge-therapy-review"
      aria-label="Terapie rilevate dalla lettera di dimissioni"
    >
      <div className="discharge-therapy-review__title">
        Terapie rilevate dalla lettera di dimissioni
      </div>
      {daVerificare > 0 && (
        <p
          className="discharge-therapy-review__alert"
          role="alert"
          data-testid="discharge-therapy-alert"
        >
          {daVerificare} {daVerificare > 1 ? 'righe' : 'riga'} da verificare: dati incompleti,
          controlla prima di salvare.
        </p>
      )}
      {rows.length === 0 && sourceText?.trim() && (
        <p className="discharge-therapy-review__alert" role="alert">
          Nessuna terapia riconosciuta automaticamente: confronta il documento e aggiungi con
          «Aggiungi farmaco» le prescrizioni mancanti prima di confermare.
        </p>
      )}
      <div className={sourceText?.trim() ? 'discharge-therapy-review__workspace' : undefined}>
        {sourceText?.trim() &&
          (compact ? (
            <details className="intake-compact__source" data-testid="therapy-source-comparison">
              <summary>Testo completo della terapia</summary>
              <pre>{sourceText}</pre>
            </details>
          ) : (
            <aside
              className="discharge-therapy-review__source"
              aria-label="Testo terapia dalla lettera di dimissione"
              data-testid="therapy-source-comparison"
            >
              <strong>Confronta con il testo completo della terapia</strong>
              <p>
                Verifica anche i farmaci non riconosciuti. Usa il collegamento alla fonte per aprire
                le pagine originali della dimissione.
              </p>
              <pre>{sourceText}</pre>
            </aside>
          ))}
        <div className="discharge-therapy-review__forms">
          {indices.map((i, position) => {
            const r = rows[i];
            const form = forms[i];
            const name = form.farmacoNome || r.farmacoNome || 'Farmaco da indicare';
            const panelId = `${id}-therapy-${i}`;
            const expanded = !compact || (correctionIndex ?? openRow) === i;
            const pending = !!(review[i].issues.length || r.aifaWarning || r.sourceOutdated);
            const schedule = form.schedules
              .flatMap(({ time, quantityNumerator, quantityDenominator, administrationUnit }) => {
                const amount =
                  quantityNumerator > 0 && quantityDenominator > 0 && administrationUnit
                    ? `${quantityNumerator}${quantityDenominator > 1 ? `/${quantityDenominator}` : ''} ${administrationUnit}`
                    : '';
                return [amount, time].filter(Boolean).join(' ') || [];
              })
              .join(' · ');
            const summary = [
              form.commercialStrengthValue &&
                `${form.commercialStrengthValue} ${form.commercialStrengthUnit}`.trim(),
              form.viaSomministrazione,
              form.doseMode === 'glucose_scale'
                ? 'Scala glicemica'
                : form.tipo === 'al_bisogno'
                  ? 'Al bisogno'
                  : schedule || r.quantita,
            ]
              .filter(Boolean)
              .join(' · ');
            const firstAsNeeded =
              compact &&
              form.tipo === 'al_bisogno' &&
              (position === 0 || forms[indices[position - 1]].tipo !== 'al_bisogno');
            return (
              <Fragment key={r.importRowKey ?? i}>
                {firstAsNeeded && <h4 className="intake-compact__prn">Al bisogno</h4>}
                <article
                  className="discharge-therapy-review__item"
                  data-testid="discharge-therapy-row"
                  data-stato={r.stato}
                  data-farmaco={r.farmacoNome}
                  data-therapy-source="import"
                  data-therapy-index={i}
                >
                  {compact && (
                    <button
                      type="button"
                      className="intake-compact__therapy-row"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => setOpenRow(expanded ? null : i)}
                    >
                      <span className="intake-compact__therapy-label">
                        <strong>
                          {i + 1}. {name}
                        </strong>
                        {summary && <span>{summary}</span>}
                        {form.tipo === 'al_bisogno' && form.note.trim() && (
                          <span className="intake-compact__prn-note">{form.note}</span>
                        )}
                      </span>
                      <span
                        className={`discharge-therapy-review__badge ${pending || r.excludedFromConfirm ? 'is-verify' : 'is-ok'}`}
                      >
                        {r.excludedFromConfirm || r.conflictDeferred
                          ? 'In bozza'
                          : pending
                            ? 'Da verificare'
                            : 'Completa'}
                      </span>
                      <span aria-hidden="true">{expanded ? '−' : '+'}</span>
                    </button>
                  )}
                  <div id={panelId} hidden={!expanded}>
                    <div className="discharge-therapy-review__item-head">
                      <strong>
                        {i + 1}. {forms[i]?.farmacoNome || r.farmacoNome || 'Farmaco da indicare'}
                      </strong>
                      {r.conflictDeferred ? (
                        <span className="discharge-therapy-review__badge is-verify">
                          Dati diversi tra le lettere · resta in bozza
                        </span>
                      ) : r.excludedFromConfirm ? (
                        <span className="discharge-therapy-review__badge is-verify">
                          Resta in bozza · da verificare
                        </span>
                      ) : review[i].issues.length > 0 ? (
                        <span className="discharge-therapy-review__badge is-verify">
                          da verificare
                        </span>
                      ) : (
                        <span className="discharge-therapy-review__badge is-ok">ok</span>
                      )}
                      {chips[i] && source.open && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          data-testid="discharge-therapy-source"
                          aria-label={chips[i]!.ariaLabel}
                          onClick={(e) => source.open?.(chips[i]!.target, e.currentTarget)}
                        >
                          {chips[i]!.label}
                        </button>
                      )}
                      {!r.conflictDeferred && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          data-testid="discharge-therapy-remove"
                          onClick={() => toggleDeferred(i)}
                          title="Non riportare questo farmaco nella terapia"
                          aria-label={`${r.excludedFromConfirm ? 'Reincludi' : 'Lascia in bozza'} ${forms[i]?.farmacoNome || r.farmacoNome || 'farmaco'}`}
                        >
                          {r.excludedFromConfirm ? 'Reincludi' : 'Lascia in bozza'}
                        </button>
                      )}
                    </div>
                    {r.conflictDeferred && (
                      <div
                        className="discharge-therapy-review__alert"
                        role="note"
                        data-testid="discharge-therapy-conflict"
                      >
                        <p>
                          Le lettere riportano dati diversi per questo farmaco: non può essere
                          prescritto finché non scegli il valore corretto. La riga resta in bozza e
                          non blocca la creazione del paziente.
                        </p>
                        <p>
                          {onBackToDocuments
                            ? 'Scegli il valore nella revisione dei documenti, poi includi la terapia.'
                            : 'Confronta il documento e, se serve, inserisci la terapia come nuova voce.'}
                        </p>
                        {onBackToDocuments && (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            data-testid="discharge-therapy-resolve"
                            onClick={onBackToDocuments}
                          >
                            Torna alla revisione dei documenti
                          </button>
                        )}
                      </div>
                    )}
                    {review[i].issues.length > 0 && (
                      <p className="discharge-therapy-review__alert">
                        {review[i].issues.join('; ')}.
                      </p>
                    )}
                    {r.doseMode === 'glucose_scale' &&
                      (r.glucoseScaleWarnings?.length ?? 0) > 0 && (
                        <div
                          className="discharge-therapy-review__glucose-warnings"
                          data-testid="discharge-glucose-warnings"
                        >
                          <strong>
                            Schema glicemico nel documento: controlla prima di confermare
                          </strong>
                          <GlucoseScaleWarnings warnings={r.glucoseScaleWarnings ?? []} />
                        </div>
                      )}
                    {r.sourceOutdated && (
                      <p className="discharge-therapy-review__alert" role="alert">
                        La fonte è cambiata. I valori che hai corretto sono conservati: confronta le
                        nuove pagine e mantieni, correggi o lascia in bozza questa terapia.
                      </p>
                    )}
                    {r.outsideTherapySection && (
                      <p
                        className="discharge-therapy-review__alert"
                        data-testid="discharge-outside-section"
                      >
                        Trovata fuori dalla sezione terapia: verifica nel documento che sia una
                        terapia in corso prima di confermarla.
                      </p>
                    )}
                    {r.aifaWarning && (
                      <p className="discharge-therapy-review__alert" role="note">
                        {r.aifaWarning}
                      </p>
                    )}
                    <TherapyImportSource row={r} />
                    {forms[i] && !r.excludedFromConfirm && (
                      <div className="ec-modal-add-form">
                        <TherapyFormFields
                          value={forms[i]}
                          onChange={(v) => updateForm(i, v)}
                          operatoreNome={operatoreNome}
                          issues={review[i].diagnostics}
                          prescriberSuggestions={INTAKE_PRESCRIBER_SUGGESTIONS}
                        />
                        {review[i].requiresSourceReview && (
                          <div
                            tabIndex={-1}
                            role="group"
                            aria-label="Verifica della terapia estratta dal documento"
                            {...therapyFieldFeedback(
                              `${id}-${i}`,
                              review[i].diagnostics,
                            ).attributes('sourceReview')}
                          >
                            {therapyFieldFeedback(`${id}-${i}`, review[i].diagnostics).error(
                              'sourceReview',
                            )}
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={
                                therapyInputIssues(review[i].input).length > 0 ||
                                (r.sourceOutdated === true && !sourceResultHash)
                              }
                              onClick={() =>
                                onChange(
                                  rows.map((row, idx) =>
                                    idx === i
                                      ? therapyFormToDischargeRow(forms[i], {
                                          ...row,
                                          stato: 'ok',
                                          ...(row.sourceOutdated
                                            ? {
                                                sourceOutdated: false,
                                                sourceReviewHash: sourceResultHash,
                                              }
                                            : {}),
                                        })
                                      : row,
                                  ),
                                )
                              }
                            >
                              Ho verificato questa terapia
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              </Fragment>
            );
          })}
        </div>
      </div>
      <p className="discharge-therapy-review__hint">
        Verranno create solo le terapie incluse e verificate. «Lascia in bozza» conserva la riga
        originale senza creare una prescrizione somministrabile.
      </p>
    </section>
  );
}
