import { useState } from 'react';
import { API_URL } from '../../config';
import { documentAuthHeaders } from '../../lib/entraAuth';
import { useCan } from '../../lib/capabilities';
import type { DeferredTherapy, PatientIntakeReviewState } from '../../lib/patientIntakeReview';
export type { PatientIntakeReviewState } from '../../lib/patientIntakeReview';
/** Retained OCR rows remain reference material, independent of legacy pain overflow. */
export function PatientIntakeReview({
  state,
  onRetry,
  onAdd,
  onOpenDocuments,
  onReview,
  patientId,
  operatorId,
  operatorRole,
  onOpenSource,
}: {
  state: PatientIntakeReviewState;
  onRetry: () => void;
  onAdd?: () => void;
  onOpenDocuments?: () => void;
  onReview?: (row: DeferredTherapy) => void;
  patientId?: string;
  operatorId?: string;
  operatorRole?: string;
  onOpenSource?: (id: string) => void;
}) {
  const canCreate = useCan('therapy.create');
  const canEdit = useCan('therapy.update');
  const canExtract = useCan('documents.upload');
  const [reading, setReading] = useState(false);
  const [extracted, setExtracted] = useState<{
    sourceId: string;
    rows: DeferredTherapy[];
    snapshot: PatientIntakeReviewState['data'];
  } | null>(null);
  const [error, setError] = useState('');
  async function readPlan(sourceId: string) {
    if (!patientId || reading) return;
    setError('');
    setReading(true);
    try {
      const response = await fetch(
        `${API_URL}/patients/${encodeURIComponent(patientId)}/documents/${encodeURIComponent(sourceId)}/therapy-plan/extract`,
        { method: 'POST', headers: await documentAuthHeaders(patientId, operatorId, operatorRole) },
      );
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.deferredTherapies))
        throw new Error(data.error ?? 'Piano terapeutico non disponibile.');
      setExtracted({ sourceId, rows: data.deferredTherapies, snapshot: state.data });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Piano terapeutico non disponibile.');
    } finally {
      setReading(false);
    }
  }
  if (state.status === 'loading') return null;
  if (state.status === 'error')
    return (
      <p className="form-hint">
        Impossibile caricare le terapie rimaste in bozza.{' '}
        <button type="button" className="btn-ghost" onClick={onRetry}>
          Riprova
        </button>
      </p>
    );
  const plans = state.data?.therapyPlanDocuments ?? [];
  const currentPlan = extracted?.snapshot === state.data ? extracted : null;
  const rows = currentPlan?.rows ?? state.data?.deferredTherapies ?? [];
  if (!rows.length && !plans.length) return null;
  return (
    <details className="clinical-card" open>
      <summary>
        {rows.length ? `Farmaci da verificare · ${rows.length}` : 'Piani terapeutici in archivio'}
      </summary>
      <p>
        Confronta farmaci, dosi e orari con il piano scritto prima di registrare la prescrizione.
      </p>
      {onOpenDocuments && (
        <button type="button" className="ds-btn ds-btn--secondary" onClick={onOpenDocuments}>
          Apri documenti
        </button>
      )}
      {canCreate && onAdd && (
        <button type="button" className="ds-btn ds-btn--primary" onClick={onAdd}>
          Aggiungi terapia
        </button>
      )}
      {plans.length > 0 && (
        <ul>
          {plans.map(({ id, originalName }) => (
            <li key={id}>
              {onOpenSource ? (
                <button
                  type="button"
                  className="ds-btn ds-btn--secondary"
                  onClick={() => onOpenSource(id)}
                >
                  {originalName}
                </button>
              ) : (
                originalName
              )}
              {canExtract && patientId && (
                <button
                  type="button"
                  className="ds-btn ds-btn--secondary"
                  disabled={reading}
                  onClick={() => void readPlan(id)}
                >
                  {currentPlan?.sourceId === id ? 'Rileggi piano' : 'Prepara le prescrizioni'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {reading && <p role="status">Lettura del piano in corso…</p>}
      {error && <p role="alert">{error}</p>}
      {currentPlan && !rows.length && <p>Tutte le voci rilevate risultano già registrate.</p>}
      <ul>
        {rows.map((row, index) => (
          <li key={index}>
            <strong>{row.name || 'Farmaco da identificare'}</strong>
            <p>
              {[row.dose, row.route, row.frequency, row.times.join(', ')]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {row.notes && <p>{row.notes}</p>}
            {onReview && (row.existingTherapyId ? canEdit : canCreate && row.proposal) && (
              <button
                type="button"
                className="ds-btn ds-btn--primary"
                onClick={() => onReview(row)}
              >
                {row.existingTherapyId
                  ? 'Apri prescrizione da completare'
                  : 'Verifica prescrizione precompilata'}
              </button>
            )}
            <p>{row.reason || 'Esclusa dalla conferma; da verificare'}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
