import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  abandonDraft,
  listIntakeWork,
  type DraftResponse,
  type PendingImport,
} from '../shared/intake/intakeDraftApi';
import { operatorImportApi } from '../shared/import/operatorImportApi';
import {
  draftPatientName,
  draftResumePath,
  draftUpdatedLabel,
  groupDrafts,
} from '../shared/intake/draftList';
import { forgetManualDraft } from '../shared/intake/intakeDraftSession';
import { API_URL } from '../../config';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { useAnomalieReparto } from './cartella/useAnomalieReparto';
import type { Paziente } from '../../types';
import { IcoSearch, IcoX, IcoPlus, IcoUser, IcoTrash } from '../../icons';
import { usePatientListPage } from './usePatientListPage';
import { PageHeader } from '../shared/PageHeader';
import { AIImportStatus } from '../shared/AIImportStatus';
import { NewPatientFlow } from './NewPatientFlow';
import { NewPatientStart } from './NewPatientStart';
import type { NewPatientPath } from './NewPatientChooser';
import {
  LIST_SIGNAL_LABEL,
  LIST_VIEW_LABEL,
  countListViews,
  matchesListSignal,
  matchesListView,
  type ListView,
  type PatientListEntry,
  type PatientListSignal,
} from '../../lib/patientListView';
import type { PatientLanding } from '../../lib/patientTargetResolver';
import { cachedGetJson } from '../../lib/cachedFetch';
import { operatorHeaders } from '../../lib/operatorSession';
import { useCan } from '../../lib/capabilities';
import { PatientRoster } from './PatientRoster';
import { PatientRegimeControls } from './PatientRegimeControls';
import { matchesPatientRegime, type PatientRegimeFilter } from '../../lib/patientRegime';
import { RosterOrderControl } from '../shared/RosterOrderControl';
import { useRosterOrderContext } from '../shared/RosterOrderContext';
import { sortPatientRoster, type PatientRosterSort } from '../../lib/patientRosterSort';
import { filterIncompletePatients } from '../../lib/patientIncompleteSummary';
import './PatientList.css';

interface PatientListProps {
  totalPatients: number;
  /** Sollevati in App.tsx: PatientList si smonta ad ogni apertura cartella (renderizzato solo
   * mentre navKey === 'pazienti'), quindi lo stato locale andrebbe perso ad ogni riapertura se
   * non vivesse nel parent, sempre montato. */
  ricerca: string;
  onRicercaChange: (v: string) => void;
  filtroSesso: 'tutti' | 'M' | 'F';
  onFiltroSessoChange: (v: 'tutti' | 'M' | 'F') => void;
  onSelect: (p: Paziente, landing?: PatientLanding) => void;
  /** Richiesta anticipata della cartella al passaggio del mouse/focus su una riga. */
  onPrefetch?: (p: Paziente) => void;
  /** REQ-018: refresh the list after an imported patient is created.
   * #243: also carries the id of the just-created patient and (optionally) the "Moduli" tab
   * the operator selected in the intake wizard, so the caller can navigate straight there. */
  onImported?: (patientId?: string, moduleTabId?: string) => void;
  onDeleted?: (patientId: string) => void;
  /** REQ-019: operator identity for import authorization. */
  operatorId?: string;
  operatorRole?: string;
  /** Pagina "Nuovo ingresso" (voce di navigazione #/nuovo-ingresso) al posto dell'elenco. */
  newIntake?: boolean;
  onOpenNewIntake?: () => void;
  onCloseNewIntake?: () => void;
  /** One-shot focus request owned by App across the keyed route remount. */
  intakeReturnFocus?: { current: boolean };
  /** Direct access: aperta da una tessera/segnalazione, la lista parte già sulla vista e sul
   *  filtro di ciò che quella tessera conta (es. «Dimessi in archivio» → vista Dimessi). */
  entry?: PatientListEntry & { key: number };
}

export function PatientList({
  totalPatients,
  ricerca,
  onRicercaChange: setRicerca,
  filtroSesso,
  onFiltroSessoChange: setFiltroSesso,
  onSelect,
  onPrefetch,
  onImported,
  onDeleted,
  operatorId,
  operatorRole,
  newIntake = false,
  onOpenNewIntake,
  onCloseNewIntake,
  intakeReturnFocus,
  entry,
}: PatientListProps) {
  const {
    patients: pazienti,
    summary: clinicalSummary,
    loading,
    loadingMore,
    hasMore,
    nextCursor,
    pageError,
    summaryLoading,
    summaryError,
    loadPage,
    retrySummary,
  } = usePatientListPage(ricerca, filtroSesso);
  const rosterOrder = useRosterOrderContext();
  const [localSort, setLocalSort] = useState<PatientRosterSort | null>(null);
  const sort: PatientRosterSort = localSort ?? {
    field: 'patient',
    direction: rosterOrder.order.direction,
  };
  function setSort(next: PatientRosterSort) {
    if (next.field === 'patient') {
      setLocalSort(null);
      void rosterOrder.choose({ criterion: 'name', direction: next.direction });
    } else setLocalSort(next);
  }

  const summaryMap = useMemo(
    () => new Map(clinicalSummary.map((c) => [c.patientId, c])),
    [clinicalSummary],
  );
  // AC6/AC11: anomalie di tutto il reparto da UNA richiesta, non una per paziente.
  const anomalie = useAnomalieReparto();
  // Prompt 10 AT-13: l'ingresso si offre solo a chi può aprirne la bozza (es. non OSS, non admin).
  const canIntake = useCan('intake.create_draft');
  // Nuovo ingresso: pagina di scelta (HMI 1), poi il flusso scelto nella sua finestra di sempre.
  // Tornando all'elenco il fuoco torna su "Nuovo ingresso" (la card che lo aveva non c'è più).
  const [newPatientPath, setNewPatientPath] = useState<NewPatientPath | null>(null);
  const [resumeDraftId, setResumeDraftId] = useState<string | undefined>();
  const [resumeImportId, setResumeImportId] = useState<string>();
  const [pendingImports, setPendingImports] = useState<PendingImport[]>([]);
  const [drafts, setDrafts] = useState<DraftResponse[]>([]);
  const [draftError, setDraftError] = useState(false);
  const [draftRefresh, setDraftRefresh] = useState(0);
  useEffect(() => {
    if (!canIntake || newPatientPath) return;
    let active = true;
    const operator = { operatorId, operatorRole };
    void listIntakeWork(operator)
      .then(({ drafts, pending }) => {
        if (active) {
          setDrafts(drafts);
          setPendingImports(pending);
          setDraftError(false);
        }
      })
      .catch(() => {
        if (active) setDraftError(true);
      });
    return () => {
      active = false;
    };
  }, [canIntake, operatorId, operatorRole, newPatientPath, draftRefresh]);
  // Una voce per paziente: la bozza più recente, con le precedenti dello stesso paziente sotto.
  const draftGroups = useMemo(() => groupDrafts(drafts), [drafts]);
  const [draftToDelete, setDraftToDelete] = useState<DraftResponse | null>(null);
  const [importToDelete, setImportToDelete] = useState<PendingImport | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [draftDeleteError, setDraftDeleteError] = useState('');
  function resumeDraft(draft: DraftResponse) {
    setResumeDraftId(draft.id);
    setNewPatientPath(draftResumePath(draft));
  }
  async function confirmDeleteDraft() {
    if ((!draftToDelete && !importToDelete) || deletingDraft) return;
    setDeletingDraft(true);
    setDraftDeleteError('');
    try {
      if (importToDelete) {
        if (!operatorId || !operatorRole) throw new Error('Operatore richiesto.');
        await operatorImportApi({ operatorId, operatorRole }).discard(importToDelete.id, true);
        setPendingImports((current) => current.filter((entry) => entry.id !== importToDelete.id));
        setImportToDelete(null);
      } else if (draftToDelete) {
        await abandonDraft(draftToDelete.id, { operatorId, operatorRole });
        // La scheda non deve riaprire la bozza appena eliminata al prossimo «Nuovo ingresso a mano».
        forgetManualDraft({ operatorId, operatorRole }, draftToDelete.id);
        setDrafts((current) => current.filter((draft) => draft.id !== draftToDelete.id));
        setDraftToDelete(null);
      }
      setDraftRefresh((value) => value + 1);
      // Il pulsante che ha aperto la conferma non esiste più: il fuoco va a un punto stabile.
      window.requestAnimationFrame(() => newIntakeButtonRef.current?.focus());
    } catch (error) {
      setDraftDeleteError(
        error instanceof Error ? error.message : 'Impossibile eliminare la bozza. Riprova.',
      );
    } finally {
      setDeletingDraft(false);
    }
  }
  const newIntakeButtonRef = useRef<HTMLButtonElement>(null);
  const focusNewIntakeRef = useRef(false);
  useEffect(() => {
    if (!newIntake && intakeReturnFocus?.current) {
      focusNewIntakeRef.current = true;
      intakeReturnFocus.current = false;
    }
    // Qualunque uscita dalla pagina (link, freccia, sidebar, flusso chiuso) torna qui.
    if (newIntake) focusNewIntakeRef.current = true;
    if (!focusNewIntakeRef.current || newIntake || newPatientPath) return;
    focusNewIntakeRef.current = false;
    newIntakeButtonRef.current?.focus();
  });
  // Non dimessi includes every record without an explicit discharge, not just admissions.
  const [vista, setVista] = useState<ListView>(entry?.view ?? 'in_carico');
  const [regime, setRegime] = useState<PatientRegimeFilter>('tutti');
  const [segnale, setSegnale] = useState<PatientListSignal | null>(entry?.signal ?? null);
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const appliedEntryRef = useRef(entry?.key);
  useEffect(() => {
    if (!entry || appliedEntryRef.current === entry.key) return;
    appliedEntryRef.current = entry.key;
    setVista(entry.view ?? 'in_carico');
    setSegnale(entry.signal ?? null);
    setRegime('tutti');
    setIncompleteOnly(false);
  }, [entry]);
  const [showFilters, setShowFilters] = useState(false);
  // Vista scelta prima di iniziare una ricerca: cancellata la ricerca, si torna lì.
  const [vistaPrimaDellaRicerca, setVistaPrimaDellaRicerca] = useState<ListView | null>(null);
  // TEST-ONLY: patient deletion. Backend gates it via ALLOW_PATIENT_DELETE; we hide the
  // button when disabled so production simply never shows it.
  const [deleteEnabled, setDeleteEnabled] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState('');

  useEffect(() => {
    cachedGetJson<{ deleteEnabled?: boolean } | null>(`${API_URL}/patients/settings`)
      .then((s) => {
        if (s) setDeleteEnabled(!!s.deleteEnabled);
      })
      .catch(() => {
        setSettingsError(
          'Impossibile verificare le impostazioni della lista pazienti: alcune funzioni potrebbero non essere disponibili.',
        );
      });
  }, []);

  const [pendingDelete, setPendingDelete] = useState<Paziente | null>(null);

  const handleDelete = useCallback(
    (p: Paziente, e: React.MouseEvent) => {
      e.stopPropagation();
      if (deletingId) return;
      setPendingDelete(p);
    },
    [deletingId],
  );

  const confirmDelete = useCallback(async () => {
    const p = pendingDelete;
    if (!p) return;
    setDeletingId(p.id);
    try {
      const res = await fetch(`${API_URL}/patients/${p.id}`, {
        method: 'DELETE',
        headers: operatorHeaders(),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error || 'Eliminazione non riuscita');
        return;
      }
      setPendingDelete(null);
      await loadPage(undefined, false);
      onDeleted?.(p.id);
    } catch {
      alert('Errore di rete durante l’eliminazione');
    } finally {
      setDeletingId(null);
    }
  }, [pendingDelete, onDeleted, loadPage]);

  const consegneAperteMap = useMemo(() => {
    const map = new Map(
      clinicalSummary
        .filter((entry) => entry.consegneAperte > 0)
        .map((entry) => [entry.patientId, entry.consegneAperte]),
    );
    return map;
  }, [clinicalSummary]);

  // Same local regime/signal intersection for view counts and rendered patients.
  const filtratiBase = useMemo(
    () =>
      pazienti.filter(
        (p) =>
          matchesPatientRegime(summaryMap.get(p.id)?.statoRicovero, regime) &&
          matchesListSignal(summaryMap.get(p.id), anomalie.perPaziente.has(p.id), segnale),
      ),
    [pazienti, summaryMap, regime, segnale, anomalie.perPaziente],
  );

  // Conteggi sulle pagine già caricate: il backend non espone ancora un aggregato per stato.
  const contiVista = useMemo(
    () =>
      countListViews(
        filtratiBase.map((p) => p.id),
        (id) => summaryMap.get(id)?.statoRicovero,
      ),
    [filtratiBase, summaryMap],
  );
  const filtrati = useMemo(
    () => filtratiBase.filter((p) => matchesListView(summaryMap.get(p.id)?.statoRicovero, vista)),
    [filtratiBase, vista, summaryMap, segnale, anomalie.perPaziente],
  );
  const incompletePatients = useMemo(() => filterIncompletePatients(filtrati), [filtrati]);
  const incompletePatientIds = useMemo(
    () => new Set(incompletePatients.map((patient) => patient.id)),
    [incompletePatients],
  );
  const ordinati = useMemo(
    () =>
      localSort
        ? sortPatientRoster(filtrati, localSort, {
            summaryMap,
            consegneAperteMap,
            anomalies: anomalie.perPaziente,
          })
        : filtrati,
    [filtrati, localSort, summaryMap, consegneAperteMap, anomalie.perPaziente],
  );
  const rosterPatients = useMemo(
    () =>
      incompleteOnly && incompletePatients.length > 0
        ? ordinati.filter((patient) => incompletePatientIds.has(patient.id))
        : ordinati,
    [ordinati, incompleteOnly, incompletePatientIds, incompletePatients.length],
  );

  // Fine import dal pulsante "Importa dimissione": ricarica la lista e apre
  // il paziente creato o aggiornato, sul modulo scelto.
  const handleImported = (patientId?: string, moduleTabId?: string) => {
    void loadPage(undefined, false);
    onImported?.(patientId, moduleTabId);
  };

  // Keep the chosen flow on the method route. Navigating here would remount the
  // keyed App page and discard this local selection before its dialog appears.
  const newPatientFlow = canIntake && newPatientPath && (
    <NewPatientFlow
      initialPath={newPatientPath}
      resumeDraftId={resumeDraftId}
      resumeImportId={resumeImportId}
      onClose={() => {
        focusNewIntakeRef.current = true;
        setNewPatientPath(null);
        setResumeDraftId(undefined);
        setResumeImportId(undefined);
        setDraftRefresh((value) => value + 1);
      }}
      onDone={(patientId, moduleTabId, path) => {
        setNewPatientPath(null);
        setResumeDraftId(undefined);
        setResumeImportId(undefined);
        setDraftRefresh((value) => value + 1);
        if (path === 'documenti' || !patientId) void loadPage(undefined, false);
        onImported?.(patientId, moduleTabId);
      }}
      operatorId={operatorId}
      operatorRole={operatorRole}
    />
  );

  if (newIntake && canIntake)
    return (
      <>
        <NewPatientStart
          onBack={() => onCloseNewIntake?.()}
          onChoose={setNewPatientPath}
          path={newPatientPath}
        />
        {newPatientFlow}
      </>
    );

  return (
    <div className="patient-list-view">
      <PageHeader
        title="Pazienti"
        subtitle={
          ricerca || filtroSesso !== 'tutti'
            ? `${pazienti.length} risultati caricati`
            : `${pazienti.length} caricati su ${Math.max(totalPatients, pazienti.length)}`
        }
      />

      {/* HMI 1: card "Nuovo ingresso", come il prototipo */}
      {canIntake && (
        <section className="plist-card plist-new" aria-labelledby="plist-new-title">
          <span className="plist-new__ico" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M19 8v6M16 11h6" />
            </svg>
          </span>
          <div className="plist-new__text">
            <h2 id="plist-new-title">Nuovo ingresso</h2>
            <p>Da lettera di dimissione, foto o a mano: l’AI compila i dati, tu li verifichi.</p>
          </div>
          <div className="plist-new__actions">
            <AIImportStatus
              onImported={handleImported}
              onClosed={() => setDraftRefresh((value) => value + 1)}
              operatorId={operatorId}
              operatorRole={operatorRole}
            />
            <button
              ref={newIntakeButtonRef}
              data-intake-trigger
              type="button"
              className="ds-btn ds-btn--primary"
              onClick={onOpenNewIntake}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M19 8v6M16 11h6" />
              </svg>
              Nuovo ingresso
            </button>
          </div>
        </section>
      )}

      {/* Errore verifica impostazioni (niente fallimenti silenziosi — FR-018) */}
      {(settingsError || pageError) && (
        <div
          role="alert"
          style={{
            padding: '8px 12px',
            borderRadius: 6,
            background: 'var(--red-bg)',
            color: 'var(--red)',
            fontSize: '0.85rem',
            marginBottom: 12,
          }}
        >
          {settingsError || pageError}
          {pageError && (
            <button
              type="button"
              className="link-btn"
              style={{ marginLeft: 12 }}
              onClick={() => void loadPage(undefined, false)}
            >
              Riprova
            </button>
          )}
        </div>
      )}

      {summaryError && (
        <div className="patient-roster-status patient-roster-status--warning" role="status">
          {summaryError}{' '}
          <button type="button" className="link-btn" onClick={retrySummary}>
            Riprova segnalazioni
          </button>
        </div>
      )}
      {summaryLoading && pazienti.length > 0 && (
        <p className="patient-roster-status" role="status">
          Aggiornamento regimi e segnalazioni…
        </p>
      )}

      {canIntake && (drafts.length > 0 || pendingImports.length > 0 || draftError) && (
        <section className="plist-card plist-drafts" aria-label="Ingressi in bozza">
          <h2>Ingressi in sospeso ({drafts.length + pendingImports.length})</h2>
          {draftError ? (
            <p role="alert">
              Bozze non disponibili.{' '}
              <button type="button" onClick={() => setDraftRefresh((value) => value + 1)}>
                Riprova
              </button>
            </p>
          ) : null}
          <ul className="plist-drafts__list">
            {pendingImports.map((entry) => (
              <li key={entry.id} className="plist-draft">
                <div className="plist-draft__row">
                  <button
                    type="button"
                    className="ds-btn ds-btn--secondary ds-btn--wrap plist-draft__resume"
                    onClick={() => {
                      setResumeImportId(entry.id);
                      setNewPatientPath('documenti');
                    }}
                  >
                    Riprendi importazione · {entry.filename ?? 'Lettera di dimissione'}
                  </button>
                  <span className="plist-draft__meta">
                    {entry.status === 'review_ready'
                      ? 'Da rivedere'
                      : ['queued_pages', 'processing_pages'].includes(entry.status)
                        ? 'In elaborazione'
                        : ['failed', 'retryable_error'].includes(entry.status)
                          ? 'Errore di elaborazione'
                          : 'Documenti'}
                    {' · aggiornata '}
                    {new Date(entry.updatedAt).toLocaleString('it-IT')}
                  </span>
                  <button
                    type="button"
                    className="ds-icon-btn plist-draft__delete"
                    aria-label={`Elimina la bozza di ${entry.filename ?? 'questa importazione'}`}
                    title="Elimina bozza"
                    onClick={() => {
                      setDraftDeleteError('');
                      setImportToDelete(entry);
                    }}
                  >
                    <IcoTrash />
                  </button>
                </div>
              </li>
            ))}
            {draftGroups.map(({ primary, older }) => {
              const name = draftPatientName(primary);
              const row = (draft: DraftResponse, previous: boolean) => (
                <div className="plist-draft__row">
                  <button
                    type="button"
                    className="ds-btn ds-btn--secondary ds-btn--wrap plist-draft__resume"
                    onClick={() => resumeDraft(draft)}
                  >
                    {previous ? 'Riprendi bozza precedente' : `Riprendi bozza · ${name}`}
                  </button>
                  <span className="plist-draft__meta">
                    {draftResumePath(draft) === 'documenti' ? 'Da documenti' : 'A mano'}
                    {draftUpdatedLabel(draft) && ` · aggiornata ${draftUpdatedLabel(draft)}`}
                  </span>
                  <button
                    type="button"
                    className="ds-icon-btn plist-draft__delete"
                    aria-label={`Elimina la bozza${previous ? ' precedente' : ''} di ${name}`}
                    title="Elimina bozza"
                    onClick={() => {
                      setDraftDeleteError('');
                      setDraftToDelete(draft);
                    }}
                  >
                    <IcoTrash />
                  </button>
                </div>
              );
              return (
                <li key={primary.id} className="plist-draft" data-draft-id={primary.id}>
                  {row(primary, false)}
                  {older.length > 0 && (
                    <details className="plist-draft__older">
                      <summary>
                        {older.length === 1
                          ? '1 bozza precedente dello stesso paziente'
                          : `${older.length} bozze precedenti dello stesso paziente`}
                      </summary>
                      <p className="plist-draft__hint">
                        La bozza qui sopra è la più recente. Le precedenti restano qui finché non le
                        riprendi o le elimini.
                      </p>
                      {older.map((draft) => (
                        <div key={draft.id} data-draft-id={draft.id}>
                          {row(draft, true)}
                        </div>
                      ))}
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <ConfirmDialog
        open={draftToDelete !== null || importToDelete !== null}
        title="Eliminare la bozza?"
        message={
          <>
            Tutti i dati provvisori e gli allegati di{' '}
            <strong>
              {draftToDelete
                ? draftPatientName(draftToDelete)
                : (importToDelete?.filename ?? 'questa importazione')}
            </strong>{' '}
            verranno eliminati definitivamente.
            {draftDeleteError && (
              <span role="alert" className="plist-draft__error">
                {' '}
                {draftDeleteError}
              </span>
            )}
          </>
        }
        confirmLabel="Elimina bozza"
        busy={deletingDraft}
        onConfirm={() => void confirmDeleteDraft()}
        onCancel={() => {
          setDraftToDelete(null);
          setImportToDelete(null);
        }}
      />

      <section className="plist-card plist-list" aria-label="Elenco pazienti">
        <div className="plist-toolbar">
          <div className="search-wrap plist-search">
            <span className="search-wrap__ico">
              <IcoSearch />
            </span>
            <input
              className="search-input"
              type="search"
              placeholder="Cerca per nome o codice fiscale…"
              aria-label="Cerca paziente per nome o codice fiscale"
              maxLength={80}
              value={ricerca}
              onChange={(e) => {
                // la ricerca guarda tutti i pazienti, anche i dimessi; cancellata, si torna
                // alla vista di prima
                const value = e.target.value;
                if (value && !ricerca) {
                  setVistaPrimaDellaRicerca(vista);
                  setVista('tutti');
                  setRegime('tutti');
                } else if (!value && ricerca) {
                  setVista(vistaPrimaDellaRicerca ?? 'in_carico');
                  setVistaPrimaDellaRicerca(null);
                }
                setRicerca(value);
              }}
            />
            {ricerca && (
              <button
                className="ds-icon-btn search-clear-btn"
                onClick={() => {
                  setVista(vistaPrimaDellaRicerca ?? 'in_carico');
                  setVistaPrimaDellaRicerca(null);
                  setRicerca('');
                }}
                aria-label="Cancella"
              >
                <IcoX />
              </button>
            )}
          </div>
          <div className="plist-views" role="group" aria-label="Vista dei pazienti caricati">
            {(['in_carico', 'dimessi', 'tutti'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className="ds-chip"
                aria-pressed={vista === v}
                onClick={() => setVista(v)}
              >
                {LIST_VIEW_LABEL[v]}
                {contiVista[v] !== null &&
                  (v === 'tutti' || (!summaryLoading && !summaryError)) && (
                    <span className="ds-chip__count">{contiVista[v]}</span>
                  )}
              </button>
            ))}
            {canIntake && incompletePatients.length > 0 && (
              <button
                type="button"
                className="ds-chip"
                aria-pressed={incompleteOnly}
                onClick={() => setIncompleteOnly((active) => !active)}
              >
                {incompleteOnly ? 'Mostra tutti i pazienti' : 'Filtra anagrafiche da completare'}
              </button>
            )}
            <button
              type="button"
              className="ds-chip"
              aria-expanded={showFilters}
              aria-controls="plist-filters"
              onClick={() => setShowFilters((v) => !v)}
            >
              Filtri e ordine
              {/* un filtro attivo si vede anche a pannello chiuso */}
              {filtroSesso !== 'tutti' && (
                <span className="ds-chip__count">{filtroSesso === 'M' ? 'Maschi' : 'Femmine'}</span>
              )}
            </button>
          </div>
        </div>
        {segnale && (
          <p className="plist-note plist-note--signal" role="status" data-list-signal={segnale}>
            Filtro attivo: <strong>{LIST_SIGNAL_LABEL[segnale]}</strong> ({filtrati.length} fra i
            pazienti caricati).{' '}
            <button type="button" className="link-btn" onClick={() => setSegnale(null)}>
              Mostra tutti
            </button>
          </p>
        )}
        {filtroSesso !== 'tutti' && !showFilters && (
          <p className="plist-note" role="status">
            Filtro attivo: solo {filtroSesso === 'M' ? 'maschi' : 'femmine'}.{' '}
            <button type="button" className="link-btn" onClick={() => setFiltroSesso('tutti')}>
              Mostra tutti
            </button>
          </p>
        )}
        {showFilters && (
          <div className="plist-filters" id="plist-filters">
            <PatientRegimeControls
              regime={regime}
              onChange={setRegime}
              view={vista}
              count={filtrati.length}
              loaded={pazienti.length}
              hasMore={hasMore}
              unverified={
                summaryLoading ||
                Boolean(summaryError) ||
                contiVista.in_carico === null ||
                contiVista.dimessi === null
              }
              loading={summaryLoading}
            />

            <div className="filter-chips" role="group" aria-label="Filtra pazienti per sesso">
              {(['tutti', 'M', 'F'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`filter-chip${filtroSesso === s ? ' active' : ''}`}
                  aria-pressed={filtroSesso === s}
                  onClick={() => {
                    setFiltroSesso(s);
                  }}
                >
                  {s === 'tutti' ? 'Tutti' : s === 'M' ? 'Maschio' : 'Femmina'}
                </button>
              ))}
            </div>
            <RosterOrderControl onSelect={() => setLocalSort(null)} />
          </div>
        )}

        {/* Empty state */}
        {!loading && !pageError && pazienti.length === 0 && (
          <div className="empty-state-card" style={{ textAlign: 'center', padding: '48px 32px' }}>
            <div className="empty-state-card__ico" aria-hidden="true">
              <IcoUser />
            </div>
            <h3 style={{ marginBottom: 8, fontSize: 18 }}>
              {ricerca || filtroSesso !== 'tutti'
                ? 'Nessun paziente trovato'
                : 'Nessun paziente presente'}
            </h3>
            <p
              style={{
                color: 'var(--text-muted)',
                marginBottom: 24,
                maxWidth: 360,
                margin: '0 auto 24px',
              }}
            >
              {ricerca || filtroSesso !== 'tutti'
                ? 'Prova a modificare la ricerca o i filtri.'
                : 'Non ci sono ancora pazienti registrati. Aggiungi il primo paziente per iniziare.'}
            </p>
            {canIntake && !ricerca && filtroSesso === 'tutti' && (
              <button className="btn-success" onClick={onOpenNewIntake}>
                <IcoPlus /> Aggiungi primo paziente
              </button>
            )}
          </div>
        )}

        {/* Tabella + card, sempre aperte (niente sezione collassabile) */}
        {(loading || pazienti.length > 0) && (
          <>
            <PatientRoster
              localSortActive={Boolean(localSort)}
              serverCriterion={rosterOrder.order.criterion}
              patients={rosterPatients}
              completionPatients={canIntake ? filterIncompletePatients(rosterPatients) : []}
              sort={sort}
              onSortChange={setSort}
              hasMore={hasMore}
              loading={loading}
              summaryLoading={summaryLoading}
              summaryMap={summaryMap}
              consegneAperteMap={consegneAperteMap}
              anomalie={anomalie}
              deleteEnabled={deleteEnabled}
              deletingId={deletingId}
              onSelect={onSelect}
              onPrefetch={onPrefetch}
              onDelete={handleDelete}
            />
            {hasMore && nextCursor && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 20 }}>
                <button
                  type="button"
                  className="btn-ghost-outline"
                  disabled={loadingMore}
                  onClick={() => void loadPage(nextCursor, true)}
                >
                  {loadingMore ? 'Caricamento…' : 'Carica altri pazienti'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {newPatientFlow}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Eliminare definitivamente il paziente?"
        message={
          pendingDelete ? (
            <>
              Verranno rimossi anche <strong>cartella e dati clinici</strong> di{' '}
              {pendingDelete.lastName}, {pendingDelete.firstName} (codice fiscale:{' '}
              {pendingDelete.codiceFiscale ?? 'non disponibile'}). Azione di test, non reversibile.
            </>
          ) : null
        }
        confirmLabel="Elimina paziente"
        busy={deletingId !== null}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
