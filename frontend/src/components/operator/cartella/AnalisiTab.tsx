import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../../../config';
import { useCan } from '../../../lib/capabilities';
import { documentAuthHeaders } from '../../../lib/entraAuth';
import { DOCUMENT_ACCEPT, uploadArchiveDocument } from '../../../lib/patientDocumentArchiveIO';
import { ClinicalTableSection, fmtDate } from './shared';

type LabRow = {
  date?: string;
  name: string;
  value: string;
  unit: string;
  reference: string;
  evidence: string;
};
type LabReport = { status: 'draft' | 'confirmed'; date: string; rows: LabRow[] };
type LabDocument = {
  id: string;
  originalName: string;
  createdAt: string;
  documentType: string;
  labReport: LabReport | null;
};
type LabPage = { items: LabDocument[]; nextCursor: string | null };
type Props = {
  patientId: string;
  operatorId?: string;
  operatorRole?: string;
  onOpenDocument: (id: string) => void;
};
const fieldLabels = {
  name: 'Esame',
  value: 'Esito',
  unit: 'Unità',
  reference: 'Riferimento',
} as const;

export function AnalisiTab(props: Props) {
  return (
    <AnalisiWorkspace
      key={`${props.patientId}|${props.operatorId}|${props.operatorRole}`}
      {...props}
    />
  );
}

function AnalisiWorkspace({ patientId, operatorId, operatorRole, onOpenDocument }: Props) {
  const canExtract = useCan('documents.upload');
  const canConfirm = useCan('clinical_record.save');
  const [page, setPage] = useState<LabPage | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const path = `${API_URL}/patients/${encodeURIComponent(patientId)}`;
  const headers = () => documentAuthHeaders(patientId, operatorId, operatorRole);
  const fileInput = useRef<HTMLInputElement>(null);

  async function request<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      headers: { ...(await headers()), ...init?.headers },
      signal,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data)
      throw new Error(data?.error ?? 'Operazione sul referto non riuscita.');
    return data as T;
  }

  async function perform(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setBusy(true);
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(error instanceof Error ? error.message : 'Impossibile elaborare il referto.');
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function load(signal: AbortSignal, cursor?: string) {
    const next = await request<LabPage>(
      `${path}/lab-reports${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      signal,
    );
    signal.throwIfAborted();
    setPage((previous) => ({
      ...next,
      items: cursor ? [...(previous?.items ?? []), ...next.items] : next.items,
    }));
  }

  useEffect(() => {
    void perform((signal) => load(signal));
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
    // Patient and operator changes remount this workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applyReport(id: string, report: LabReport) {
    setPage((previous) =>
      previous
        ? {
            ...previous,
            items: previous.items.map((item) =>
              item.id === id ? { ...item, labReport: report } : item,
            ),
          }
        : previous,
    );
  }

  async function extract(id: string, signal: AbortSignal) {
    const { report } = await request<{ report: LabReport }>(
      `${path}/documents/${encodeURIComponent(id)}/lab-report/extract`,
      signal,
      { method: 'POST' },
    );
    signal.throwIfAborted();
    applyReport(id, report);
    setActive(id);
  }

  const byDate = new Map<string, Array<{ row: LabRow; document: LabDocument }>>();
  for (const document of page?.items ?? []) {
    const report = document.labReport;
    if (report?.status !== 'confirmed') continue;
    for (const row of report.rows) {
      const date = row.date || report.date;
      if (!date) continue;
      const entries = byDate.get(date) ?? [];
      entries.push({ row, document });
      byDate.set(date, entries);
    }
  }

  return (
    <div className="cr-tab-content">
      <ClinicalTableSection
        title="Analisi di laboratorio"
        actions={
          canExtract && (
            <>
              <button
                type="button"
                className="ds-btn ds-btn--primary"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                Importa referto
              </button>
              <input
                ref={fileInput}
                hidden
                type="file"
                accept={DOCUMENT_ACCEPT}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  void perform(async (signal) => {
                    const document = await uploadArchiveDocument(
                      { patientId, signal, getHeaders: headers },
                      file,
                      'esame',
                    );
                    await load(signal);
                    await extract(document.id, signal);
                  });
                }}
              />
            </>
          )
        }
      >
        <div className="cts__body--padded">
          {busy && <p role="status">Operazione sul referto in corso…</p>}
          {error && <p role="alert">{error}</p>}
          {!page && error && (
            <button
              type="button"
              className="ds-btn ds-btn--secondary"
              onClick={() => void perform((signal) => load(signal))}
            >
              Riprova
            </button>
          )}
          {page?.items.length === 0 && (
            <p className="cr-empty">Nessun referto di laboratorio in archivio.</p>
          )}
          {[...byDate]
            .sort(([a], [b]) => b.localeCompare(a))
            .map(([date, entries]) => (
              <details key={date} className="cr-card">
                <summary>
                  {fmtDate(date)} · {entries.length} {entries.length === 1 ? 'esito' : 'esiti'}
                </summary>
                <div className="cts__table-scroll">
                  <table className="cts__table">
                    <thead>
                      <tr>
                        {Object.values(fieldLabels).map((field) => (
                          <th key={field} scope="col">
                            {field}
                          </th>
                        ))}
                        <th scope="col">Documento</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map(({ row, document }, index) => (
                        <tr key={`${document.id}|${index}`}>
                          {Object.keys(fieldLabels).map((field) => (
                            <td key={field}>{row[field as keyof typeof fieldLabels] || '—'}</td>
                          ))}
                          <td>
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() => onOpenDocument(document.id)}
                            >
                              {document.originalName}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          {page?.items
            .filter((item) => item.labReport?.status !== 'confirmed')
            .map((item) => (
              <article key={item.id} className="cr-card">
                <h3>{item.originalName}</h3>
                <p>
                  {item.labReport?.date
                    ? fmtDate(item.labReport.date)
                    : `Archiviato il ${fmtDate(item.createdAt)}`}{' '}
                  ·{' '}
                  {item.labReport?.status === 'confirmed'
                    ? 'Risultati confermati'
                    : item.labReport
                      ? 'Da verificare'
                      : 'Da estrarre'}
                </p>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onOpenDocument(item.id)}
                >
                  Apri referto originale
                </button>{' '}
                {!item.labReport && canExtract && (
                  <button
                    type="button"
                    className="ds-btn ds-btn--secondary"
                    disabled={busy}
                    onClick={() => void perform((signal) => extract(item.id, signal))}
                  >
                    {item.documentType === 'esame'
                      ? 'Estrai risultati'
                      : 'Estrai analisi dalla lettera'}
                  </button>
                )}
                {item.labReport && active !== item.id && (
                  <button
                    type="button"
                    className="ds-btn ds-btn--secondary"
                    onClick={() => setActive(item.id)}
                  >
                    Verifica risultati
                  </button>
                )}
                {item.labReport && active === item.id && (
                  <ReportEditor
                    key={`${item.id}|${item.labReport.status}`}
                    report={item.labReport}
                    editable={canConfirm && item.labReport.status === 'draft'}
                    busy={busy}
                    onConfirm={(date, rows) =>
                      void perform(async (signal) => {
                        const { report } = await request<{ report: LabReport }>(
                          `${path}/documents/${encodeURIComponent(item.id)}/lab-report/confirm`,
                          signal,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ date, rows, confirmed: true }),
                          },
                        );
                        signal.throwIfAborted();
                        applyReport(item.id, report);
                        setActive(null);
                      })
                    }
                  />
                )}
              </article>
            ))}
          {page?.nextCursor && (
            <button
              type="button"
              className="ds-btn ds-btn--secondary"
              disabled={busy}
              onClick={() => void perform((signal) => load(signal, page.nextCursor!))}
            >
              Altri referti
            </button>
          )}
        </div>
      </ClinicalTableSection>
    </div>
  );
}

function ReportEditor({
  report,
  editable,
  busy,
  onConfirm,
}: {
  report: LabReport;
  editable: boolean;
  busy: boolean;
  onConfirm: (date: string, rows: Array<LabRow & { include: boolean }>) => void;
}) {
  const [rows, setRows] = useState(() => report.rows.map((row) => ({ ...row, include: true })));
  const [date, setDate] = useState(report.date);
  const update = (index: number, patch: Partial<LabRow & { include: boolean }>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (editable && !busy) onConfirm(date, rows);
      }}
    >
      {editable && (
        <label>
          Data comune per gli esiti senza data{' '}
          <input
            className="form-input"
            type="date"
            disabled={busy}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      )}
      <div className="cts__table-scroll" style={{ overflowX: 'auto' }}>
        <table className="cts__table">
          <thead>
            <tr>
              {editable && <th scope="col">Includi</th>}
              {editable && <th scope="col">Data esito</th>}
              {Object.values(fieldLabels).map((field) => (
                <th key={field} scope="col">
                  {field}
                </th>
              ))}
              {editable && <th scope="col">Testo OCR</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {editable && (
                  <td>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={row.include}
                      aria-label={`Includi esito ${index + 1}`}
                      onChange={(event) => update(index, { include: event.target.checked })}
                    />
                  </td>
                )}
                {editable && (
                  <td>
                    <input
                      type="date"
                      className="form-input"
                      aria-label={`Data esito ${index + 1}`}
                      disabled={busy}
                      required={row.include && !date}
                      value={row.date ?? ''}
                      onChange={(event) => update(index, { date: event.target.value })}
                    />
                  </td>
                )}
                {Object.entries(fieldLabels).map(([field, label]) => {
                  const key = field as keyof typeof fieldLabels;
                  return (
                    <td key={field}>
                      {editable ? (
                        <input
                          className="form-input"
                          aria-label={`${label} ${index + 1}`}
                          maxLength={240}
                          disabled={busy}
                          value={row[key]}
                          required={row.include && (key === 'name' || key === 'value')}
                          onChange={(event) => update(index, { [key]: event.target.value })}
                        />
                      ) : (
                        row[key] || '—'
                      )}
                    </td>
                  );
                })}
                {editable && <td>{row.evidence || 'Controlla il referto originale'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <button
          type="submit"
          className="ds-btn ds-btn--primary"
          disabled={busy || !rows.some((row) => row.include)}
        >
          Conferma esiti verificati
        </button>
      )}
    </form>
  );
}
