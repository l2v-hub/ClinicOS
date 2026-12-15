import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getCurrentOperator } from '../../lib/operatorSession';
import { useRecencyClock } from '../../lib/useRecencyClock';
import { ConfirmDialog } from './ConfirmDialog';
import { AccessibleDialogSurface } from './AccessibleDialogSurface';
import { abandonDraft, getDraft } from './intake/intakeDraftApi';
import { IntakeWorkspace } from './intake/IntakeWorkspace';
import { ImportDocumentsWorkspace } from './import/ImportDocumentsWorkspace';
import { ImportReviewWorkspace } from './import/ImportReviewWorkspace';
import { ImportApiError, ImportSessionApi, importPollDelayMs } from './import/importSessionApi';
import {
  importFailureMessage,
  importRecoveryPresentation,
  isUnavailableSession,
} from './import/importSessionRecovery';
import { operatorImportApi } from './import/operatorImportApi';
import { ImportSessionMemory } from './import/importSessionMemory';
import { ImportSourceCache } from './import/importSourceCache';
import {
  activeImport,
  type ImportActor,
  type ImportJob,
  type ImportResult,
} from './import/importSessionTypes';
import { assertNoLegacyImportArrays } from './sections/deriveSections';
import './import/ImportSession.css';

interface Props {
  open: boolean;
  presentation?: 'dialog' | 'page';
  initialDraftId?: string;
  initialImportId?: string;
  onClose(): void;
  /** Paziente creato o aggiornato dall'import e, se scelto nel wizard, il modulo da aprire. */
  onImported?(patientId?: string, moduleTabId?: string): void;
  operatorId?: string;
  operatorRole?: string;
}
/** Unmount on close/actor switch: only opaque session identity outlives this workspace. */
export function DischargeImportModal(props: Props) {
  const current = getCurrentOperator();
  const actor = {
    operatorId: current?.id ?? props.operatorId,
    operatorRole: current?.role ?? props.operatorRole,
  };
  return props.open ? (
    <ImportSession key={`${actor.operatorId}:${actor.operatorRole}`} {...props} actor={actor} />
  ) : null;
}
function ImportSession({
  onClose,
  onImported,
  actor,
  initialDraftId,
  initialImportId,
  presentation = 'dialog',
}: Props & { actor: ImportActor }) {
  const title = useId();
  const [job, setJob] = useState<ImportJob | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [step, setStep] = useState<'documents' | 'review' | 'workspace'>('documents');
  const [draftId, setDraftId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingUpload, setPendingUpload] = useState(false);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [terminal, setTerminal] = useState(false);
  // «Riprendi bozza» su una bozza i cui documenti non esistono più: l'operatore ha scelto di
  // eliminarla e ripetere l'importazione. Da qui la finestra lavora su una sessione nuova.
  const [draftReplaced, setDraftReplaced] = useState(false);
  const resumeDraftId = draftReplaced ? undefined : initialDraftId;
  const resumeImportId = draftReplaced ? undefined : initialImportId;
  const [importSessionMemory] = useState(
    () =>
      new ImportSessionMemory(
        () => null,
        () => crypto.randomUUID(),
      ),
  );
  const [creation, setCreation] = useState<'pending' | 'created' | null>(null);
  const [retryMutation, setRetryMutation] = useState<(() => Promise<ImportJob>) | null>(null);
  const active = useRef(true);
  const reviewSave = useRef<(() => void) | null>(null);
  const [closeRequested, setCloseRequested] = useState(false);
  const [closeSavePending, setCloseSavePending] = useState(false);
  const pendingNavigation = useRef<((allowed: boolean) => void) | null>(null);
  const [navigationNotice, setNavigationNotice] = useState('');
  function finishClose() {
    const resolve = pendingNavigation.current;
    pendingNavigation.current = null;
    onClose();
    resolve?.(true);
  }
  function askBeforeLeaving() {
    setCloseRequested(true);
    return new Promise<boolean>((resolve) => {
      pendingNavigation.current?.(false);
      pendingNavigation.current = resolve;
    });
  }
  function cancelClose() {
    setCloseRequested(false);
    setCloseSavePending(false);
    pendingNavigation.current?.(false);
    pendingNavigation.current = null;
  }
  const [reviewCanSave, setReviewCanSave] = useState(false);
  const registerSave = useCallback((save: (() => void) | null) => {
    reviewSave.current = save;
    setReviewCanSave(!!save);
  }, []);
  function requestClose() {
    // A direct header/footer close starts a new intent, never an old route.
    pendingNavigation.current?.(false);
    pendingNavigation.current = null;
    setCloseSavePending(false);
    if (job?.manifest.pages.length || job?.review.draftId) {
      setCloseRequested(true);
      return;
    }
    onClose();
  }
  useEffect(() => {
    if (!closeSavePending || busy) return;
    // Successful handoff already settled the route in finishClose. If review
    // remains open, release the surface's navigation guard after save/validation.
    const resolve = pendingNavigation.current;
    pendingNavigation.current = null;
    resolve?.(false);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- completes the external save/route handshake
    setCloseSavePending(false);
  }, [closeSavePending, busy]);
  useEffect(() => {
    if (busy || pendingUpload || !navigationNotice) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- discard the notice when its blocking operation ends
    setNavigationNotice('');
  }, [busy, pendingUpload, navigationNotice]);
  const busyRef = useRef(false);
  const jobRef = useRef<ImportJob | null>(null);
  const api = useMemo(
    () => operatorImportApi({ operatorId: actor.operatorId, operatorRole: actor.operatorRole }),
    [actor.operatorId, actor.operatorRole],
  );
  const updateJob = useCallback((value: ImportJob) => {
    jobRef.current = value;
    if (active.current) setJob(value);
  }, []);
  const invalidateSession = useCallback(() => {
    jobRef.current = null;
    setJob(null);
    setResult(null);
    setDraftId(null);
    setRetryMutation(null);
    setStep('documents');
    setTerminal(true);
    setCreation(null);
  }, []);
  const now = useRecencyClock();
  const recovery = importRecoveryPresentation({
    job,
    opening,
    error: !!error,
    terminal,
    pendingUpload,
    now,
  });
  const jobId = job?.id;
  const maxFileBytes = job?.limits.maxFileBytes;
  const [sourceCache, setSourceCache] = useState<{
    jobId: string;
    api: ImportSessionApi;
    value: ImportSourceCache;
  } | null>(null);
  const cache =
    sourceCache && sourceCache.jobId === jobId && sourceCache.api === api
      ? sourceCache.value
      : null;
  useEffect(() => {
    if (!jobId || !maxFileBytes) return;
    const value = new ImportSourceCache(api.request, `${api.base}/${jobId}`, maxFileBytes);
    // Own and dispose this external byte cache for exactly one mounted job lifecycle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSourceCache({ jobId, api, value });
    return () => value.clear();
  }, [api, jobId, maxFileBytes]);
  useEffect(() => {
    if (job) cache?.retain(job.documents);
  }, [cache, job]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pendingNavigation.current?.(false);
      pendingNavigation.current = null;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    let sessionRead = true;
    const opening = resumeDraftId
      ? getDraft(resumeDraftId, actor).then((draft) => {
          if (!draft.importJobId) throw new Error('La bozza non ha un documento collegato.');
          if (draft.status !== 'draft') throw new Error('Questa bozza è già stata confermata.');
          return api.get(draft.importJobId);
        })
      : resumeImportId
        ? api.get(resumeImportId)
        : importSessionMemory.open(actor, api);
    void opening
      .then(async (value) => {
        if (!alive) return;
        updateJob(value);
        sessionRead = false;
        setCreation((current) => (current === 'pending' ? 'created' : current));
        if (
          value.status === 'review_ready' &&
          value.review.draftId &&
          value.review.draftSourceIsCurrent
        ) {
          setDraftId(value.review.draftId);
          setStep('workspace');
        } else if (value.status === 'review_ready') {
          const data = await api.result(value.id);
          if (alive) {
            checkResult(data);
            setResult(data);
            setStep('review');
          }
        }
      })
      .catch((e) => {
        if (alive) {
          if (isUnavailableSession(e, sessionRead)) invalidateSession();
          setError(importFailureMessage(e));
        }
      })
      .finally(() => {
        if (alive) setOpening(false);
      });
    return () => {
      alive = false;
    };
  }, [
    api,
    actor.operatorId,
    actor.operatorRole,
    resumeDraftId,
    resumeImportId,
    importSessionMemory,
    attempt,
    updateJob,
    invalidateSession,
  ]);
  const processing = job ? activeImport(job) : false;
  useEffect(() => {
    if (!processing || !jobId) return;
    let alive = true;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      let sessionRead = true;
      try {
        const value = await api.get(jobId!);
        if (!alive) return;
        sessionRead = false;
        if (value.status === 'review_ready') {
          const data = await api.result(value.id);
          if (alive) {
            checkResult(data);
            setResult(data);
            setStep('review');
            updateJob(value);
            setError('');
          }
        } else {
          updateJob(value);
          setError(!activeImport(value) && value.error ? value.error : '');
        }
      } catch (e) {
        if (alive) {
          setError(importFailureMessage(e));
          if (isUnavailableSession(e, sessionRead)) {
            invalidateSession();
            alive = false;
          }
        }
      } finally {
        if (alive) timer = setTimeout(() => void poll(), importPollDelayMs(attempt++));
      }
    }
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [processing, jobId, api, updateJob, invalidateSession]);
  function checkResult(value: ImportResult) {
    try {
      assertNoLegacyImportArrays(value._narrative as Record<string, unknown> | undefined);
      assertNoLegacyImportArrays(value._sections as unknown as Record<string, unknown> | undefined);
    } catch (error) {
      console.error('[ClinicOS] import contract violation');
      if (import.meta.env.DEV) throw error;
    }
  }
  async function mutate(action: () => Promise<ImportJob>) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setRetryMutation(null);
    try {
      const value = await action();
      if (active.current) updateJob(value);
      return true;
    } catch (e) {
      if (!active.current) return false;
      if (e instanceof ImportApiError && e.code === 'revision_conflict') {
        try {
          const value = e.job ?? (jobRef.current ? await api.get(jobRef.current.id) : null);
          if (value) updateJob(value);
          setError('La sessione è cambiata. Ripeti la modifica dopo aver verificato le pagine.');
        } catch (readError) {
          if (isUnavailableSession(readError, true)) invalidateSession();
          setError(importFailureMessage(readError));
        }
      } else {
        if (isUnavailableSession(e)) invalidateSession();
        setError(importFailureMessage(e));
        if (!(e instanceof ImportApiError) || e.status >= 500) setRetryMutation(() => action);
      }
      return false;
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function reopen() {
    if (!job) return;
    if (await mutate(() => api.action(job, 'reopen'))) {
      setResult(null);
      setStep('documents');
    }
  }
  async function reloadLetter() {
    if (
      !window.confirm(
        'Tornare al caricamento? Potrai sostituire le pagine e rivedere i dati estratti dalla nuova lettera. Le modifiche salvate saranno confrontate con la nuova estrazione.',
      )
    )
      return;
    if (step === 'workspace') setStep('review');
    await reopen();
  }
  async function backFromDraft() {
    if (!job) return;
    let sessionRead = true;
    try {
      const next = await api.get(job.id);
      updateJob(next);
      sessionRead = false;
      const data = await api.result(job.id);
      checkResult(data);
      setResult(data);
      setStep('review');
    } catch (e) {
      if (isUnavailableSession(e, sessionRead)) invalidateSession();
      setError(importFailureMessage(e));
      setStep('documents');
    }
  }
  async function discard() {
    if (
      !job ||
      busyRef.current ||
      !window.confirm(
        'Eliminare definitivamente tutti i dati provvisori e gli allegati di questo ingresso?',
      )
    )
      return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (job.review.draftId) await abandonDraft(job.review.draftId, actor);
      else await api.discard(job.id, true);
      importSessionMemory.clear(actor);
      finishClose();
    } catch (e) {
      if (isUnavailableSession(e)) invalidateSession();
      setError(importFailureMessage(e));
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }
  // Inoltra chi è stato creato: senza, a fine import si tornava alla lista e l'operatore doveva
  // cercare il paziente appena inserito.
  function completed(patientId?: string, moduleTabId?: string) {
    importSessionMemory.clear(actor);
    onImported?.(patientId, moduleTabId);
    onClose();
  }
  const closeDialog =
    closeRequested &&
    createPortal(
      <ConfirmDialog
        open={closeRequested}
        title="Uscire da questo ingresso?"
        message="Puoi riprendere il lavoro da Ingressi in sospeso."
        tone="primary"
        confirmLabel="Salva e chiudi"
        cancelLabel="Continua l’ingresso"
        busy={busy}
        onCancel={cancelClose}
        alternativeAction={{ label: 'Elimina bozza', onClick: () => void discard() }}
        onConfirm={() => {
          if (!reviewCanSave || job?.review.draftId) {
            finishClose();
            return;
          }
          setCloseRequested(false);
          setCloseSavePending(true);
          reviewSave.current?.();
        }}
      />,
      document.body,
    );
  if (step === 'workspace' && draftId)
    return (
      <>
        <IntakeWorkspace
          open
          presentation={presentation}
          onClose={requestClose}
          onBeforeLeave={askBeforeLeaving}
          onCreated={completed}
          operatorId={actor.operatorId}
          operatorRole={actor.operatorRole}
          importDraftId={draftId}
          importDocuments={job ? { job, api } : undefined}
          onBackToDocuments={() => void backFromDraft()}
          onReloadDocuments={() => void reloadLetter()}
        />
        {closeDialog}
      </>
    );
  return (
    <AccessibleDialogSurface
      presentation={presentation}
      beforeNavigate={async () => {
        if (busy || pendingUpload) {
          setNavigationNotice(
            pendingUpload
              ? 'Caricamento in corso. Attendi il completamento prima di cambiare pagina.'
              : 'Operazione in corso. Attendi il completamento prima di cambiare pagina.',
          );
          return false;
        }
        setNavigationNotice('');
        if (job?.manifest.pages.length || job?.review.draftId) return askBeforeLeaving();
        return true;
      }}
      labelledBy={title}
      onClose={requestClose}
      dismissible={!busy && !pendingUpload}
      closeOnOverlay={false}
      surfaceClassName={`modal-card import-modal import-session${step === 'review' ? ' import-modal--review' : ''}`}
    >
      <header className="import-modal__head">
        {(step === 'review' || processing) && (
          <button
            className="btn-ghost"
            disabled={busy || pendingUpload}
            onClick={() => void reopen()}
          >
            ← Torna ai documenti
          </button>
        )}
        <h2 id={title}>
          {step === 'review' ? 'Revisione delle lettere' : 'Importa lettere di dimissione'}
        </h2>
        <button
          className="icon-btn"
          disabled={busy || pendingUpload}
          onClick={requestClose}
          aria-label={recovery.closeLabel}
          data-dialog-initial-focus
        >
          ×
        </button>
      </header>
      {navigationNotice && <p role="alert">{navigationNotice}</p>}
      {error && (
        <div className="import-modal__error" role="alert">
          <p>
            {terminal && resumeDraftId
              ? 'I documenti di questa bozza non sono più disponibili: la bozza non può essere ripresa né completata. Per proseguire con questo paziente eliminala e ripeti l’importazione; i dati inseriti a mano nella bozza andranno reinseriti.'
              : error}
          </p>
          {retryMutation && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => void mutate(retryMutation)}
            >
              Riprova operazione
            </button>
          )}
          {!retryMutation &&
            !opening &&
            (terminal ? (
              <button
                className="btn-primary"
                disabled={busy}
                onClick={() => {
                  const restart = () => {
                    importSessionMemory.clear(actor);
                    setTerminal(false);
                    setCreation('pending');
                    setOpening(true);
                    setError('');
                    setAttempt((value) => value + 1);
                  };
                  if (!resumeDraftId) {
                    setDraftReplaced(true);
                    restart();
                    return;
                  }
                  // Una sola bozza per paziente: la nuova importazione SOSTITUISCE questa bozza,
                  // non le si affianca. È un gesto esplicito dell'operatore (etichetta del tasto).
                  setBusy(true);
                  void abandonDraft(resumeDraftId, actor)
                    .then(() => {
                      setDraftReplaced(true);
                      restart();
                    })
                    .catch((e: unknown) =>
                      setError(e instanceof Error ? e.message : 'Impossibile eliminare la bozza.'),
                    )
                    .finally(() => {
                      if (active.current) setBusy(false);
                    });
                }}
              >
                {resumeDraftId
                  ? 'Elimina questa bozza e ripeti l’importazione'
                  : 'Nuova importazione'}
              </button>
            ) : (
              <button
                className="btn-secondary"
                onClick={() => {
                  setOpening(true);
                  setError('');
                  setAttempt((value) => value + 1);
                }}
              >
                Riprova apertura sessione
              </button>
            ))}
        </div>
      )}
      {closeDialog}
      {opening && (
        <p role="status">
          {creation === 'pending'
            ? 'Creazione nuova sessione…'
            : 'Verifica o creazione della sessione…'}
        </p>
      )}
      {!opening && !error && creation === 'created' && (
        <p role="status">Nuova sessione creata. Aggiungi i documenti da importare.</p>
      )}
      {job &&
        cache &&
        !opening &&
        (step === 'review' && result ? (
          <ImportReviewWorkspace
            onClose={finishClose}
            registerSave={registerSave}
            job={job}
            result={result}
            api={api}
            actor={actor}
            cache={cache}
            onJob={updateJob}
            onResult={setResult}
            onBusy={setBusy}
            onBack={() => void reopen()}
            onImported={completed}
            onWorkspace={(id) => {
              if (pendingNavigation.current) {
                finishClose();
                return;
              }
              setDraftId(id);
              setStep('workspace');
            }}
          />
        ) : (
          <ImportDocumentsWorkspace
            job={job}
            api={api}
            cache={cache}
            busy={busy}
            onJob={updateJob}
            onPending={setPendingUpload}
            onMutation={mutate}
            onProcess={() =>
              void mutate(() =>
                api.action(
                  job,
                  job.canRetry || job.status === 'retryable_error' ? 'retry' : 'process',
                ),
              )
            }
          />
        ))}
      <footer className="import-session-footer">
        <span>{recovery.footer}</span>
        {recovery.expiresAt && (
          <span>
            Scadenza sessione: {recovery.expiresAt.toLocaleString('it-IT')}. Le operazioni salvate
            rinnovano la scadenza.
          </span>
        )}
        <button
          className="btn-secondary btn-sm"
          disabled={busy || pendingUpload}
          onClick={requestClose}
        >
          Chiudi importazione
        </button>
        {job && step === 'review' && (
          <button
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void reloadLetter()}
          >
            Ricarica lettera
          </button>
        )}
        {job && (
          <button
            className="btn-danger btn-sm"
            disabled={busy || pendingUpload}
            onClick={() => void discard()}
          >
            Elimina bozza
          </button>
        )}
      </footer>
    </AccessibleDialogSurface>
  );
}
