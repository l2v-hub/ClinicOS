import { useCan } from '../../lib/capabilities';
import type { PatientIntakeReviewState } from '../../lib/patientIntakeReview';
export type { PatientIntakeReviewState } from '../../lib/patientIntakeReview';
/** Retained OCR rows remain reference material, independent of legacy pain overflow. */
export function PatientIntakeReview({
  state,
  onRetry,
  onAdd,
  onOpenDocuments,
}: {
  state: PatientIntakeReviewState;
  onRetry: () => void;
  onAdd?: () => void;
  onOpenDocuments?: () => void;
}) {
  const canCreate = useCan('therapy.create');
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
  const rows = state.data?.deferredTherapies ?? [];
  if (!rows.length) return null;
  return (
    <details className="clinical-card">
      <summary>Terapie rimaste in bozza · {rows.length}</summary>
      <p>Verifica la lettera e registra le prescrizioni valide nel piano terapeutico.</p>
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
            <p>{row.reason || 'Esclusa dalla conferma; da verificare'}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
