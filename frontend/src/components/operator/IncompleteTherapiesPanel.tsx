import { useState } from 'react';
import { API_URL } from '../../config';
import { operatorHeaders } from '../../lib/operatorSession';

type Item = { id: string; patientId: string; patientName: string; drugName: string };
type Result = { items: Item[]; total: number; nextCursor: string | null };

export function IncompleteTherapiesPanel({
  date,
  openPatient,
}: {
  date: string;
  openPatient?: (patientId: string, therapyId: string) => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(cursor?: string) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const query = new URLSearchParams({ date, ...(cursor ? { cursor } : {}) });
      const response = await fetch(`${API_URL}/therapy-slots/incomplete?${query}`, {
        headers: operatorHeaders(),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('incomplete_therapies');
      const next = (await response.json()) as Result;
      setResult((old) =>
        old && cursor
          ? {
              ...next,
              total: next.total || old.total,
              items: [...old.items, ...next.items],
            }
          : next,
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="empty-state-card"
      onToggle={(event) => {
        if (event.currentTarget.open && !result && !failed) void load();
      }}
    >
      <summary>Terapie periodiche da programmare{result ? ` · ${result.total}` : ''}</summary>
      <p>
        Prescrizioni del giorno selezionato con orari da completare per i pazienti accessibili al
        tuo profilo.
      </p>
      {busy && <p role="status">Controllo programmazione…</p>}
      {failed && (
        <p role="alert">
          Controllo non disponibile.{' '}
          <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
            Riprova
          </button>
        </p>
      )}
      {result?.total === 0 && <p>Nessuna programmazione incompleta per questo giorno.</p>}
      {result && result.items.length > 0 && (
        <ul>
          {result.items.map((row) => (
            <li key={row.id}>
              <strong>{row.patientName}</strong> · {row.drugName}{' '}
              {openPatient && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => openPatient(row.patientId, row.id)}
                >
                  Apri terapia
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {result?.nextCursor && (
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void load(result.nextCursor!)}
        >
          Altre terapie
        </button>
      )}
    </details>
  );
}
