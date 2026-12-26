import { parseDischargeResponse, type DischargeOutcome } from './lib/patientDischarge';
import { facilityLocalDate } from './lib/facilityTime';
import type {
  AgendaTherapyIdentity,
  AgendaTherapyVerificationFeed,
} from './components/shared/AgendaTherapyVerification';
import type { TherapyVerificationGroup } from './types';
import { parseTherapyCalendarState, type TherapyCalendarState } from './lib/therapyCalendarState';
import {
  Component,
  lazy,
  startTransition,
  Suspense,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import type { ReactNode } from 'react';
import './App.css';
// Ultimo foglio: il design system canonico decide l'aspetto di ogni controllo.
import './design-system.css';
import { API_URL } from './config';
import {
  authAvailability,
  canStartLogin,
  parseAuthStatus,
  type AuthCheckState,
  type AuthStatus,
} from './lib/authAvailability';
import { useRosterOrder } from './lib/useRosterOrder';
import { useBedsideTouchLayout } from './lib/useBedsideTouchLayout';
import {
  createConsegna,
  type ConsegnaCreateRequest,
  type ConsegnaCreateResult,
} from './lib/consegnaCreation';
import { createConsegnaDraftStore } from './lib/consegnaDrafts';
import { createAssessmentDraftStore } from './lib/assessments/assessmentDraftStore';
import { WidgetGroup } from './components/shared/WidgetGroup';
import { clearLegacyModuleDrafts } from './lib/useLegacyModuleDraft';
import { useAssessmentExitGuard } from './lib/assessments/useAssessmentExitGuard';
import { useConsegneExitGuard } from './lib/useConsegneExitGuard';
import {
  canApplyPatientConsegne,
  canRefreshPatientConsegne,
  type ConsegneEntry,
} from './lib/consegneNavigation';
import { assertRosterPage, isRosterChanged, throwRosterResponse } from './lib/rosterOrder';
import { RosterOrderContext } from './components/shared/RosterOrderContext';
import {
  CartellaWriteQueue,
  mergeCartellaPatch,
  cartellaWriteData,
} from './lib/cartellaWriteQueue';
import { clearCachedGet, invalidateCachedGet } from './lib/cachedFetch';
import { recordAdministration } from './lib/therapyAdministrationWrite';
import {
  saveTemporaryPsExit,
  TEMPORARY_PS_EXIT_CHANGED,
  type TemporaryPsExitCommand,
} from './lib/temporaryPsExit';
import { clearSessionCache, sessionCacheEpoch } from './lib/sessionCache';
import { prefetchPatientListSnapshot } from './components/operator/usePatientListPage';
import { prefetchPatientParametersSnapshot } from './lib/patientParametersPrefetch';
import { fetchPatientById, fetchPatientPage } from './lib/patientPage';
import { intakeLandingTab } from './lib/intakeLandingTabs';
import type { PatientTarget, PatientTargetRequest } from './lib/patientTarget';
import { landingTarget, permittedTarget, type PatientLanding } from './lib/patientTargetResolver';
import { parsePatientTargetHash, patientTargetHash, storedTarget } from './lib/patientTargetHash';
import type { PatientListEntry } from './lib/patientListView';
import {
  navHistoryState,
  navStateFromHash,
  routeMatchesShell,
  patientDisplayName,
  type NavEntry,
  type NavHistoryState,
} from './lib/navHistory';
import { usePatientDirectorySearch } from './lib/usePatientDirectorySearch';
import {
  buildOperatorDirectoryPageUrl,
  mergeOperatorDirectoryPages,
  parseOperatorDirectoryPage,
  type OperatorDirectoryPageInfo,
  type OperatorDirectoryStatus,
  type OperatorDirectorySummary,
} from './lib/operatorDirectoryPage';
import {
  getCurrentOperator,
  isSimulatorSession,
  setCurrentOperator,
  operatorHeaders,
  updateAccessToken,
} from './lib/operatorSession';
import { acquireApiToken, clearEntraSession, renewApiTokenSilently } from './lib/entraAuth';
import {
  can,
  canNavigate,
  capabilityDeniedMessage,
  setSessionCapabilities,
} from './lib/capabilities';
import {
  buildAppointmentRangeUrl,
  localIsoDate,
  type AppointmentRangeRequest,
} from './lib/appointmentRange';
import {
  buildNotesMailboxUrl,
  mapNoteDto,
  mergeNotesPage,
  type NotesMailboxQuery,
  type NotesPageInfo,
  type NotesPageResponse,
} from './lib/notesMailbox';
import {
  buildConsegnaFeedUrl,
  isConsegnaFeedResponse,
  mergeConsegnaPage,
  type ConsegnaFeedQuery,
} from './lib/consegneFeed';
import { postUrgencyAck, URGENCY_ACKNOWLEDGED_EVENT } from './lib/urgency';
import { useDiaryUnreadCount } from './lib/useDiaryUnreadCount';
import { DIARY_READING_CHANGED_EVENT } from './lib/diaryReading';
import {
  buildTherapySlotPageUrl,
  mergeTherapySlotPages,
  parseTherapySlotPage,
} from './lib/therapySlotPage';

import type {
  UtenteApp,
  AuthzContext,
  CapabilityMap,
  SimulatorIdentity,
  Paziente,
  Operatore,
  Consegna,
  NavKey,
  Appuntamento,
  Camera,
  ScheduleOperatore,
  SlotAgenda,
  Nota,
  NewNotaInput,
  StatoNota,
  CartellaPaziente,
  ClinicalOverview,
  TherapyReadGroup,
  MotivoNonErogazione,
  TipoIntervento,
  ConsegnaOverview,
  ConsegnaPageInfo,
  ConsegnaSummary,
  TherapySlotPageInfo,
  TherapyActionInfo,
} from './types';
import { OPERATOR_COLOR_PALETTE } from './types';
import { createDefaultCartella } from './mockData';

import { Login } from './components/Login';
import { resolvePatientTab, type TabId } from './components/operator/tabGroups';
import type { TherapyRoundsEntry } from './components/operator/TherapyRoundsPage';
import type { AssistantNav } from './components/shared/AIAssistantButton';
import { navigateAgnosTarget } from './components/shared/agnos/agnosActionNavigation';
import { MILO_OPEN_ASSISTANT_EVENT } from './lib/miloEvents';
import { classicScreenTarget } from './components/assistant/classicScreenTarget';
import TeamsLikeSidebar from './components/shared/TeamsLikeSidebar';
import { parseHandoverOverview } from './lib/handoverOverviewResponse';
import { TopbarTitleSlot } from './components/shared/topbarTitleSlot';
import { ShiftClock } from './components/shared/ShiftClock';
import { UserMenu } from './components/shared/UserMenu';

import { IcoAI, IcoSearch, IcoX } from './icons';
import { AssistantEntryBadge } from './components/assistant/AssistantEntryBadge';

// I moduli di pagina sono chunk separati. Le stesse funzioni di import alimentano sia i
// componenti lazy sia il precaricamento dopo il login (preloadRouteModules): cosi' il primo accesso
// a una sezione non mostra piu' "Caricamento modulo…".
const routeLoaders = {
  AdminDashboard: () => import('./components/admin/AdminDashboard'),
  OperatorManagement: () => import('./components/admin/OperatorManagement'),
  AdminAgenda: () => import('./components/admin/AdminAgenda'),
  RoomsManagement: () => import('./components/admin/RoomsManagement'),
  OperatorSchedule: () => import('./components/admin/OperatorSchedule'),
  OperatorDashboard: () => import('./components/operator/OperatorDashboard'),
  PatientList: () => import('./components/operator/PatientList'),
  PatientDetail: () => import('./components/operator/PatientDetail'),
  ConsegneWorkspace: () => import('./components/operator/ConsegneWorkspace'),
  TherapyRoundsPage: () => import('./components/operator/TherapyRoundsPage'),
  OperatorAgenda: () => import('./components/operator/OperatorAgenda'),
  NotesPage: () => import('./components/shared/NotesPage'),
  MultiPatientParametri: () => import('./components/operator/MultiPatientParametri'),
  AnagraficaFarmaciPage: () => import('./components/operator/AnagraficaFarmaciPage'),
  AgnosPanel: () => import('./components/shared/AgnosPanel'),
  RolePermissionsPage: () => import('./components/admin/RolePermissionsPage'),
};

const AdminDashboard = lazy(() =>
  routeLoaders.AdminDashboard().then((module) => ({ default: module.AdminDashboard })),
);
const OperatorManagement = lazy(() =>
  routeLoaders.OperatorManagement().then((module) => ({ default: module.OperatorManagement })),
);
const AdminAgenda = lazy(() =>
  routeLoaders.AdminAgenda().then((module) => ({ default: module.AdminAgenda })),
);
const RoomsManagement = lazy(() =>
  routeLoaders.RoomsManagement().then((module) => ({ default: module.RoomsManagement })),
);
const OperatorSchedule = lazy(() =>
  routeLoaders.OperatorSchedule().then((module) => ({ default: module.OperatorSchedule })),
);
const OperatorDashboard = lazy(() =>
  routeLoaders.OperatorDashboard().then((module) => ({ default: module.OperatorDashboard })),
);
const PatientList = lazy(() =>
  routeLoaders.PatientList().then((module) => ({ default: module.PatientList })),
);
const PatientDetail = lazy(() =>
  routeLoaders.PatientDetail().then((module) => ({ default: module.PatientDetail })),
);
const ConsegneWorkspace = lazy(() =>
  routeLoaders.ConsegneWorkspace().then((module) => ({ default: module.ConsegneWorkspace })),
);
const TherapyRoundsPage = lazy(() =>
  routeLoaders.TherapyRoundsPage().then((module) => ({ default: module.TherapyRoundsPage })),
);
const OperatorAgenda = lazy(() =>
  routeLoaders.OperatorAgenda().then((module) => ({ default: module.OperatorAgenda })),
);
const NotesPage = lazy(() =>
  routeLoaders.NotesPage().then((module) => ({ default: module.NotesPage })),
);
const MultiPatientParametri = lazy(() =>
  routeLoaders
    .MultiPatientParametri()
    .then((module) => ({ default: module.MultiPatientParametri })),
);
const AnagraficaFarmaciPage = lazy(() =>
  routeLoaders
    .AnagraficaFarmaciPage()
    .then((module) => ({ default: module.AnagraficaFarmaciPage })),
);
const AgnosPanel = lazy(() =>
  routeLoaders.AgnosPanel().then((module) => ({ default: module.AgnosPanel })),
);
// Phase 4: full-screen AI Assistant (skills + policy + resident scope). Loaded on demand.
const AssistantMode = lazy(() => import('./components/assistant/AssistantMode'));
const RolePermissionsPage = lazy(() =>
  routeLoaders.RolePermissionsPage().then((module) => ({ default: module.RolePermissionsPage })),
);

/** Esegue `fn` quando il browser è inattivo (al più tardi dopo 2 s). */
function whenIdle(fn: () => void): void {
  if (typeof window.requestIdleCallback === 'function')
    window.requestIdleCallback(() => fn(), { timeout: 2000 });
  else window.setTimeout(fn, 200);
}

let routeModulesPreloaded = false;
/** Scarica in background, uno alla volta e a browser inattivo, i chunk delle pagine e dei tab della
 * cartella. Idempotente: il browser tiene i moduli gia' importati, quindi la navigazione successiva
 * non attende la rete. */
function preloadRouteModules(): void {
  if (routeModulesPreloaded) return;
  routeModulesPreloaded = true;
  // Prima le pagine di atterraggio (dashboard, lista, scheda) in parallelo, poi il resto una
  // alla volta a browser inattivo.
  const first: Array<() => Promise<unknown>> = [
    routeLoaders.OperatorDashboard,
    routeLoaders.AdminDashboard,
    routeLoaders.PatientList,
    routeLoaders.PatientDetail,
  ];
  // In coda per ultime le pagine della sola amministrazione: chi è al letto del paziente trova
  // prima le proprie pagine e i tab della cartella.
  const adminOnly: Array<() => Promise<unknown>> = [
    routeLoaders.OperatorManagement,
    routeLoaders.AdminAgenda,
    routeLoaders.RoomsManagement,
    routeLoaders.OperatorSchedule,
    routeLoaders.RolePermissionsPage,
  ];
  const rest: Array<() => Promise<unknown>> = [
    ...Object.values(routeLoaders).filter(
      (loader) => !first.includes(loader) && !adminOnly.includes(loader),
    ),
    () =>
      import('./components/operator/PatientDetailLazyTabs').then((m) =>
        m.preloadPatientDetailTabs(),
      ),
    ...adminOnly,
  ];
  const next = () => {
    const loader = rest.shift();
    if (!loader) return;
    loader()
      .catch(() => undefined)
      .finally(() => whenIdle(next));
  };
  void Promise.allSettled(first.map((loader) => loader())).finally(() => whenIdle(next));
}

function PageLoading() {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <span className="page-loading__spinner" aria-hidden="true" />
      Caricamento modulo…
    </div>
  );
}

class LazyLoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="page-load-error" role="alert">
          <strong>Il modulo non è stato caricato.</strong>
          <span>Potrebbe essere disponibile una versione più recente dell’applicazione.</span>
          <button type="button" onClick={() => window.location.reload()}>
            Ricarica ClinicOS
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Navigation helpers ─────────────────────────────────────────────────────────

const NAV_LABELS: Record<NavKey, string> = {
  login: 'Login',
  'admin-dashboard': 'Dashboard',
  'gestione-operatori': 'Operatori',
  'agenda-admin': 'Agenda',
  'posti-letto': 'Posti Letto',
  'orari-operatori': 'Orari',
  note: 'Note',
  'operator-dashboard': 'Dashboard',
  pazienti: 'Pazienti',
  'nuovo-ingresso': 'Nuovo ingresso',
  'dettaglio-paziente': 'Scheda Paziente',
  consegne: 'Consegne',
  'agenda-operatore': 'Agenda',
  terapie: 'Terapia',
  'parametri-multipaziente': 'Parametri',
  'anagrafica-farmaci': 'Anagrafica farmaci',
  'ai-assistant': 'Assistente ClinicOS',
  'ruoli-permessi': 'Ruoli e permessi',
};

const OPERATOR_DIRECTORY_NAV_KEYS = new Set<NavKey>([
  'admin-dashboard',
  'gestione-operatori',
  'agenda-admin',
  'orari-operatori',
  'consegne',
  'note',
  'dettaglio-paziente',
  'agenda-operatore',
]);

const NAV_FALLBACK: Partial<Record<NavKey, NavKey>> = {
  'dettaglio-paziente': 'pazienti',
  'nuovo-ingresso': 'pazienti',
  'parametri-multipaziente': 'operator-dashboard',
  'anagrafica-farmaci': 'operator-dashboard',
  'gestione-operatori': 'admin-dashboard',
  'posti-letto': 'admin-dashboard',
  'orari-operatori': 'admin-dashboard',
  'agenda-admin': 'admin-dashboard',
  'agenda-operatore': 'operator-dashboard',
  'ruoli-permessi': 'admin-dashboard',
};

// Risposta di GET /auth/me (campi usati dalla GUI; la policy la applica il server).
interface AuthMeResponse {
  id: string;
  role: string;
  name?: string;
  appRole?: string;
  roleLabel?: string;
  uiShell?: 'admin' | 'operator';
  policyVersion?: number | null;
  capabilities?: CapabilityMap;
  authMode: 'entra' | 'demo' | 'disabled';
  temporaryDemo: boolean;
}

function authzFromIdentity(identity: AuthMeResponse, simulator: boolean): AuthzContext {
  const legacyAdmin = ['admin', 'manager'].includes(identity.role.toLowerCase());
  return {
    appRole: identity.appRole ?? identity.role,
    roleLabel: identity.roleLabel ?? (legacyAdmin ? 'Amministratore' : 'Operatore'),
    uiShell: identity.uiShell ?? (legacyAdmin ? 'admin' : 'operator'),
    policyVersion: identity.policyVersion ?? null,
    capabilities: identity.capabilities ?? null,
    simulator,
  };
}

// ── Appuntamenti: mapping DTO backend → tipo Appuntamento della UI (SPEC-015 US4) ──
//
// Il backend espone il modello Prisma Appointment come { data, ora, durata, tipologia, note,
// stato, patientName, operatorName }. La UI usa lo stesso vocabolario tranne: tipologia libera
// (es. "fisioterapia" via Agnos) → tipoIntervento 'altro' con la tipologia riportata nelle note;
// priorita/cameraId non sono persistiti dal modello → default.

const TIPI_NOTI: readonly TipoIntervento[] = [
  'visita',
  'controllo',
  'procedura',
  'urgenza',
  'consulto',
  'follow-up',
  'altro',
];

function mapAppointmentDTO(r: Record<string, unknown>): Appuntamento {
  const tipologia = String(r.tipologia ?? '');
  const known = (TIPI_NOTI as readonly string[]).includes(tipologia);
  const note = String(r.note ?? '');
  const stato = String(r.stato ?? 'programmato');
  return {
    id: String(r.id ?? ''),
    data: String(r.data ?? ''),
    ora: String(r.ora ?? ''),
    durata: Number(r.durata ?? 30),
    pazienteId: r.patientId ? String(r.patientId) : null,
    pazienteNome: r.patientName ? String(r.patientName) : null,
    operatoreId: String(r.operatorId ?? ''),
    operatoreNome: r.operatorName ? String(r.operatorName) : '',
    tipoIntervento: (known ? tipologia : 'altro') as TipoIntervento,
    stato: (['programmato', 'in_corso', 'completato', 'annullato'].includes(stato)
      ? stato
      : 'programmato') as Appuntamento['stato'],
    priorita: 'normale',
    note: known || !tipologia ? note : note ? `${tipologia} — ${note}` : tipologia,
  };
}

// ── App ────────────────────────────────────────────────────────────────────────

export default function App({ clinicalWorkspace = false }: { clinicalWorkspace?: boolean }) {
  const clinicalContent = useRef<HTMLElement>(null);
  const [utente, setUtente] = useState<UtenteApp | null>(null);
  const [consegnaDraftStore] = useState(createConsegnaDraftStore);
  const [assessmentDraftStore] = useState(createAssessmentDraftStore);
  useEffect(() => {
    if (utente) {
      assessmentDraftStore.bindStorage(`${utente.id}:${utente.ruolo}`);
      consegnaDraftStore.bindStorage(`${utente.id}:${utente.ruolo}`);
    }
  }, [utente?.id, utente?.ruolo, assessmentDraftStore, consegnaDraftStore]);
  const confirmAssessmentExit = useAssessmentExitGuard(assessmentDraftStore);
  const confirmConsegneExit = useConsegneExitGuard(consegnaDraftStore);
  const rosterOrder = useRosterOrder(utente ? `${utente.id}:${utente.ruolo}` : null);
  const {
    requestKey: rosterKey,
    options: rosterOptions,
    accept: acceptRoster,
    recover: recoverRoster,
  } = rosterOrder;
  const rosterRequest = useMemo(
    () => ({ ...rosterOptions, requestKey: rosterKey }),
    [rosterOptions, rosterKey],
  );
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authCheck, setAuthCheck] = useState<AuthCheckState>('checking');
  const [authCheckAttempt, setAuthCheckAttempt] = useState(0);
  // Ruolo, etichetta, shell e capability della sessione (GET /auth/me). Stato separato da
  // `utente`: aggiornarlo al focus non deve rilanciare i caricamenti legati all'utente.
  const [authz, setAuthz] = useState<AuthzContext | null>(null);
  // I componenti profondi (es. "+ Nuova terapia") leggono le capability con useCan.
  useEffect(() => setSessionCapabilities(authz?.capabilities ?? null), [authz]);
  // La scheda «Nuovo ingresso» porta con sé il catalogo dei comuni (calcolo del codice fiscale):
  // la si scarica in anticipo solo per chi può aprire un ingresso.
  const canIntake = Boolean(authz?.capabilities) && can(authz?.capabilities, 'intake.create_draft');
  useEffect(() => {
    if (canIntake)
      whenIdle(() => void import('./components/shared/intake/IntakeWorkspace').catch(() => {}));
  }, [canIntake]);
  const unreadDiaryNotes = useDiaryUnreadCount(
    utente
      ? `${utente.id}:${authz?.appRole ?? utente.ruolo}:${authz?.policyVersion ?? 'legacy'}`
      : null,
    Boolean(utente) && can(authz?.capabilities ?? null, 'diary.list'),
  );
  const [loginPending, setLoginPending] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [navKey, setNavKey] = useState<NavKey>('admin-dashboard');
  useBedsideTouchLayout(navKey, Boolean(utente));
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [assistantModeOpen, setAssistantModeOpen] = useState(false);
  // Milo: testo preparato dal pannello (es. una prescrizione) con cui aprire lo schermo intero.
  const [assistantModeDraft, setAssistantModeDraft] = useState('');
  useEffect(() => {
    const open = (event: Event) => {
      const message = (event as CustomEvent<{ message?: unknown }>).detail?.message;
      setAssistantModeDraft(typeof message === 'string' ? message.slice(0, 600) : '');
      setAssistantModeOpen(true);
    };
    window.addEventListener(MILO_OPEN_ASSISTANT_EVENT, open);
    return () => window.removeEventListener(MILO_OPEN_ASSISTANT_EVENT, open);
  }, []);
  const [aiOpenTrigger, setAiOpenTrigger] = useState(0);
  const [aiLoaded, setAiLoaded] = useState(false);
  const [aiVisible, setAiVisible] = useState(false);

  function openAiAssistant() {
    setAiLoaded(true);
    setAiOpen(true);
    setAiOpenTrigger((trigger) => trigger + 1);
  }

  // Chiuso il pannello, il fuoco torna alla voce "Assistente" della sidebar (o al menu, se la
  // sidebar è il drawer chiuso del telefono/tablet).
  function closeAiAssistant(options?: { restoreFocus: boolean }) {
    setAiOpen(false);
    // Chiuso con un clic fuori: il fuoco resta dove si è cliccato (un campo della pagina).
    if (options?.restoreFocus === false) return;
    requestAnimationFrame(() => {
      const item = document.querySelector<HTMLElement>('.teams-sidebar__item--ai');
      const visible = item && item.getBoundingClientRect().right > 0;
      (visible ? item : document.querySelector<HTMLElement>('.topbar-hamburger'))?.focus();
    });
  }

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }

  // I chunk delle pagine si scaricano gia' mentre l'operatore e' sulla scelta del profilo: la
  // prima dashboard dopo il login non mostra "Caricamento modulo…" (idempotente, vedi sotto).
  useEffect(() => {
    const timer = window.setTimeout(preloadRouteModules, 50);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setAuthStatus(null);
      setAuthCheck('unavailable');
      controller.abort();
    }, 15_000);
    fetch(`${API_URL}/auth/status`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('auth_status_unavailable');
        return parseAuthStatus(await response.json());
      })
      .then((status) => {
        if (controller.signal.aborted) return;
        setAuthStatus(status);
        setAuthCheck('available');
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          (error instanceof DOMException && error.name === 'AbortError')
        )
          return;
        setAuthStatus(null);
        setAuthCheck('unavailable');
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [authCheckAttempt]);

  // Navigation history tracking
  const prevNavKeyRef = useRef<NavKey | null>(null);
  const historyDepth = useRef(0);
  // Voce corrente della cronologia (pagina, paziente, sezione della cartella) e destinazione della
  // freccia "indietro" mostrata nella barra superiore.
  const currentNavEntryRef = useRef<NavEntry | null>(null);
  const [backLabel, setBackLabel] = useState<string | null>(null);
  // Patient id parsed from the hash on mount (refresh/reopened tab). It is resolved with one
  // authenticated lookup after login; no facility-wide roster is downloaded.
  const pendingPazienteRestoreIdRef = useRef<string | null>(null);
  const patientNavigationSequenceRef = useRef(0);
  const sessionEpochRef = useRef(0);
  // Phase 9: rinnovo silenzioso del token Entra (gli access token scadono in ~60-90 min).
  const tokenRenewalRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      sessionEpochRef.current++;
      if (tokenRenewalRef.current !== null) window.clearInterval(tokenRenewalRef.current);
      consegnaDraftStore.clear();
    },
    [consegnaDraftStore, assessmentDraftStore],
  );
  const appointmentRequestSequenceRef = useRef(0);
  const therapyRequestSequenceRef = useRef(0);
  const therapyAbortControllerRef = useRef<AbortController | null>(null);
  const notesRequestSequenceRef = useRef(0);
  const notesAbortControllerRef = useRef<AbortController | null>(null);
  const consegneRequestSequenceRef = useRef(0);
  const consegneAbortControllerRef = useRef<AbortController | null>(null);
  const consegneQueryRef = useRef<ConsegnaFeedQuery>({});
  const consegnePageInfoRef = useRef<ConsegnaPageInfo>({ hasMore: false, nextCursor: null });
  const consegneOverviewRequestRef = useRef(0);
  const consegneOverviewAbortRef = useRef<AbortController | null>(null);
  const clinicalOverviewRequestRef = useRef(0);
  const clinicalOverviewAbortRef = useRef<AbortController | null>(null);
  const camereRequestSequenceRef = useRef(0);
  const camereAbortControllerRef = useRef<AbortController | null>(null);
  const camereLoadStateRef = useRef<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const camereScopeRef = useRef<string | null>(null);
  const schedulesRequestSequenceRef = useRef(0);
  const schedulesAbortControllerRef = useRef<AbortController | null>(null);
  const schedulesLoadStateRef = useRef<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const operatorDirectoryRequestRef = useRef(0);
  const operatorDirectoryAbortRef = useRef<AbortController | null>(null);
  const operatorDirectoryLoadStateRef = useRef<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const operatorDirectoryQueryRef = useRef('');
  const operatorDirectoryStatusRef = useRef<OperatorDirectoryStatus>('all');
  const patientConsegneRequestRef = useRef(0);
  const patientConsegneAbortRef = useRef<AbortController | null>(null);
  const patientConsegnePageInfoRef = useRef<ConsegnaPageInfo>({
    hasMore: false,
    nextCursor: null,
  });
  const notesQueryRef = useRef<NotesMailboxQuery>({ box: 'all', q: '' });
  const notesPageInfoRef = useRef<NotesPageInfo>({ hasMore: false, nextCursor: null });
  const therapyDateRef = useRef(facilityLocalDate());
  const appointmentRangeRef = useRef<AppointmentRangeRequest>({
    from: localIsoDate(),
    to: localIsoDate(),
  });
  // Chiavi dell'ultimo caricamento riuscito per dataset: una richiesta con la stessa chiave
  // rivalida senza svuotare cio' che e' a schermo (stale-while-revalidate).
  const loadedAppointmentRangeRef = useRef<string | null>(null);
  /** Intervallo della richiesta di appuntamenti in corso (null a richiesta conclusa). */
  const appointmentInFlightKeyRef = useRef<string | null>(null);
  const loadedConsegneKeyRef = useRef<string | null>(null);
  const loadedNotesKeyRef = useRef<string | null>(null);
  const loadedTherapyKeyRef = useRef<string | null>(null);
  const loadedPatientConsegneIdRef = useRef<string | null>(null);
  // True while that restore is pending, so the render below can show a loading state instead of
  // flashing the "Nessun paziente selezionato" empty state before the patients list arrives.
  const [restoringPazienteFromHash, setRestoringPazienteFromHash] = useState(false);

  // Search
  const [searchOpen, setSearchOpen] = useState(false);
  // Spazio del titolo nell'intestazione: le pagine vi portano titolo e sottotitolo (HMI 1).
  const [topbarTitleSlot, setTopbarTitleSlot] = useState<HTMLElement | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  // PatientList owns its bounded page; only the selected patient is retained globally. Its filters
  // stay lifted here so they survive while that component unmounts for an open patient chart.
  const [pazientiRicerca, setPazientiRicerca] = useState('');
  const intakeReturnFocusRef = useRef(false);
  const [pazientiFiltroSesso, setPazientiFiltroSesso] = useState<'tutti' | 'M' | 'F'>('tutti');
  const [pazienteSelezionato, setPazienteSelezionato] = useState<Paziente | null>(null);
  // Direct access: vista e filtro con cui aprire la lista (tessere KPI, segnalazioni).
  const [patientListEntry, setPatientListEntry] = useState<PatientListEntry & { key: number }>({
    key: 0,
  });
  // #243: "Moduli" tab to land on when opening pazienteSelezionato (set only right after a
  // patient is created from the intake wizard with a module card selected in step 4).
  const [pendingModuleTab, setPendingModuleTab] = useState<TabId | undefined>(undefined);
  const [patientTabRequest, setPatientTabRequest] = useState(0);
  // Direct access: section + sub-view + item the chart must land on (one request per navigation).
  const [patientTargetRequest, setPatientTargetRequest] = useState<PatientTargetRequest | null>(
    null,
  );
  const patientTargetSequenceRef = useRef(0);
  function requestPatientLanding(target: PatientTarget | null) {
    setPendingModuleTab(target?.tab);
    setPatientTabRequest((value) => value + 1);
    setPatientTargetRequest(
      target ? { ...target, requestId: ++patientTargetSequenceRef.current } : null,
    );
  }
  const [assistantSectionRefresh, setAssistantSectionRefresh] = useState({
    actionType: '',
    version: 0,
  });

  // Mock state
  const [operatori, setOperatori] = useState<Operatore[]>([]);
  const [operatorDirectoryLoadState, setOperatorDirectoryLoadState] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle');
  const [operatorDirectoryLoadError, setOperatorDirectoryLoadError] = useState<string | null>(null);
  const [operatorDirectoryRetryCursor, setOperatorDirectoryRetryCursor] = useState<string | null>(
    null,
  );
  const [operatorDirectoryPageInfo, setOperatorDirectoryPageInfo] =
    useState<OperatorDirectoryPageInfo>({ hasMore: false, nextCursor: null });
  const [operatorDirectorySummary, setOperatorDirectorySummary] =
    useState<OperatorDirectorySummary | null>(null);
  const [consegne, setConsegne] = useState<Consegna[]>([]);
  const [patientConsegne, setPatientConsegne] = useState<Consegna[]>([]);
  const [patientConsegneSummary, setPatientConsegneSummary] = useState<ConsegnaSummary | null>(
    null,
  );
  const [patientConsegnePageInfo, setPatientConsegnePageInfo] = useState<ConsegnaPageInfo>({
    hasMore: false,
    nextCursor: null,
  });
  const [loadingPatientConsegne, setLoadingPatientConsegne] = useState(false);
  const [patientConsegneError, setPatientConsegneError] = useState<string | null>(null);
  const [consegneOverview, setConsegneOverview] = useState<ConsegnaOverview | null>(null);
  const [consegneOverviewState, setConsegneOverviewState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [consegneSummary, setConsegneSummary] = useState<ConsegnaSummary>({
    total: 0,
    urgentActive: 0,
    urgentTaken: 0,
  });
  const [consegnePageInfo, setConsegnePageInfo] = useState<ConsegnaPageInfo>({
    hasMore: false,
    nextCursor: null,
  });
  const [loadingConsegne, setLoadingConsegne] = useState(false);
  const [consegneLoadError, setConsegneLoadError] = useState<string | null>(null);
  // #283: come aprire la pagina Consegne (filtro iniziale + eventuale consegna da evidenziare)
  const [consegneView, setConsegneView] = useState<ConsegneEntry>({ mode: 'unread', key: 0 });
  const [consegneMode, setConsegneMode] = useState<'rounds' | 'feed' | 'unread'>('unread');
  const consegnaViewScopeRef = useRef({
    navKey,
    mode: consegneMode,
    patientId: pazienteSelezionato?.id,
  });
  useEffect(() => {
    consegnaViewScopeRef.current = {
      navKey,
      mode: consegneMode,
      patientId: pazienteSelezionato?.id,
    };
  }, [navKey, consegneMode, pazienteSelezionato?.id]);
  const [cartelle, setCartelle] = useState<CartellaPaziente[]>([]);
  const cartellaWrites = useRef(new CartellaWriteQueue<CartellaPaziente>());
  // Le dashboard consumano un aggregato di dimensione costante, indipendente dal roster.
  const [clinicalOverview, setClinicalOverview] = useState<ClinicalOverview | null>(null);
  const [clinicalOverviewState, setClinicalOverviewState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const loadingClinicalOverview = clinicalOverviewState === 'loading';
  const [appuntamenti, setAppuntamenti] = useState<Appuntamento[]>([]); // SPEC-015 US4: da GET /appointments
  // Senza questo flag l'agenda, prima che la fetch risponda, dichiara "tutti gli slot liberi":
  // su uno strumento clinico e' un'informazione falsa, non solo mancante.
  const [loadingAppuntamenti, setLoadingAppuntamenti] = useState(true);
  const [appointmentLoadError, setAppointmentLoadError] = useState<string | null>(null);
  const [camere, setCamere] = useState<Camera[]>([]);
  const [camereLoadState, setCamereLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle',
  );
  const [camereLoadError, setCamereLoadError] = useState<string | null>(null);
  // #285: orari operatori persistiti via /operators/schedules (prima erano MOCK_SCHEDULES)
  const [schedules, setSchedules] = useState<ScheduleOperatore[]>([]);
  const [schedulesLoadState, setSchedulesLoadState] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle');
  const [schedulesLoadError, setSchedulesLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<Nota[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null);
  const [notesUnreadCount, setNotesUnreadCount] = useState(0);
  const [notesPageInfo, setNotesPageInfo] = useState<NotesPageInfo>({
    hasMore: false,
    nextCursor: null,
  });
  const [therapySlots, setTherapySlots] = useState<TherapyReadGroup[]>([]);
  const [therapyAcceptedIdentity, setTherapyAcceptedIdentity] =
    useState<AgendaTherapyIdentity | null>(null);
  const [therapyRequestedIdentity, setTherapyRequestedIdentity] =
    useState<AgendaTherapyIdentity | null>(null);
  const therapyScopeKey = JSON.stringify([
    utente?.id,
    utente?.ruolo,
    authz?.appRole,
    authz?.policyVersion,
    sessionEpochRef.current,
    rosterKey,
  ]);
  // Giorno del giro caricato: la pagina Terapia riparte da qui quando viene rimontata.
  const [therapyDate, setTherapyDate] = useState(facilityLocalDate);
  const [loadingTherapySlots, setLoadingTherapySlots] = useState(true);
  const [loadingMoreTherapySlots, setLoadingMoreTherapySlots] = useState(false);
  const [therapyLoadError, setTherapyLoadError] = useState<string | null>(null);
  const [therapyLoadMoreError, setTherapyLoadMoreError] = useState<string | null>(null);
  const [therapyPageInfo, setTherapyPageInfo] = useState<TherapySlotPageInfo>({
    hasMore: false,
    nextCursor: null,
    loadedTherapies: 0,
    completeness: 'complete',
    summaryExact: true,
  });

  // #285: il widget agenda della dashboard operatore deriva dagli appuntamenti REALI di oggi
  // (prima mostrava MOCK_AGENDA, dati finti mai persistiti).
  const todayISO = localIsoDate();
  const agendaOggi: SlotAgenda[] = appuntamenti
    .filter((a) => a.data === todayISO)
    .sort((a, b) => a.ora.localeCompare(b.ora))
    .map((a) => ({
      id: a.id,
      patientId: a.pazienteId ?? undefined,
      ora: a.ora,
      pazienteNome: a.pazienteNome,
      motivo: a.tipoIntervento,
      stato: a.stato,
      operatoreId: a.operatoreId,
    }));

  // ── History API navigation ─────────────────────────────────────────────────

  function pushNav(key: NavKey, paziente?: Paziente, target?: PatientTarget) {
    if (key !== 'dettaglio-paziente') {
      // La nuova pagina prevale anche sulle letture della cartella ancora in corso.
      patientNavigationSequenceRef.current += 1;
      restoreSequenceRef.current += 1;
      pendingPazienteRestoreIdRef.current = null;
      setRestoringPazienteFromHash(false);
      requestPatientLanding(null);
    }
    const patientTab = target?.tab;
    if (key === 'orari-operatori' && navKey !== 'orari-operatori') {
      setSchedulesLoadState('idle');
      setSchedulesLoadError(null);
    }
    prevNavKeyRef.current = navKey;
    historyDepth.current += 1;
    // #<loop-cycle-1>: encode the patient id in the hash (dettaglio-paziente only) so a page
    // refresh/reopen can restore the chart by re-fetching that id — see the mount effect below.
    // Direct access: the hash also carries section and item (#/dettaglio-paziente/<id>/<tab>?…),
    // so reload and shared links land on the same place.
    const hash =
      key === 'dettaglio-paziente' && paziente
        ? patientTargetHash({ ...target, patientId: paziente.id })
        : `#/${key}`;
    const item = target ? storedTarget(target) : undefined;
    const next: NavEntry = {
      navKey: key,
      ...(paziente ? { pazienteId: paziente.id, pazienteNome: patientDisplayName(paziente) } : {}),
      ...(patientTab ? { patientTab } : {}),
      ...(item ? { patientTarget: item } : {}),
    };
    const state = navHistoryState(next, currentNavEntryRef.current ?? { navKey }, NAV_LABELS);
    window.history.pushState(state, '', hash);
    currentNavEntryRef.current = next;
    setBackLabel(state.prevLabel ?? null);
    // Transition: se il chunk della pagina di destinazione non e' ancora in memoria, React tiene
    // a schermo la pagina corrente invece del fallback "Caricamento modulo…".
    startTransition(() => {
      setNavKey(key);
      if (paziente) {
        setPazienteSelezionato(paziente);
      } else if (key !== 'dettaglio-paziente') {
        setPazienteSelezionato(null);
      }
    });
  }

  // Accesso diretto al Giro terapia: ora con dosi in ritardo, solo quelle da somministrare.
  const [therapyCalendarReturn, setTherapyCalendarReturn] = useState<
    TherapyCalendarState | undefined
  >(() => parseTherapyCalendarState(window.history.state?.therapyCalendar));
  const [therapyRoundsEntry, setTherapyRoundsEntry] = useState<TherapyRoundsEntry | undefined>();
  const [therapyPageKey, setTherapyPageKey] = useState(0);
  const therapyRoundsRequestRef = useRef(0); // sempre crescente: ogni ingresso mirato si riapplica
  function openLateTherapyRounds() {
    navigate('terapie'); // azzera l'ingresso precedente; quello nuovo si imposta dopo (vince)
    therapyRoundsRequestRef.current += 1;
    setTherapyRoundsEntry({
      requestId: therapyRoundsRequestRef.current,
      late: true,
      filter: 'pending',
    });
  }

  function navigate(key: NavKey) {
    setMobileNavOpen(false); // chiudi il drawer di navigazione mobile a ogni cambio sezione
    if (key === 'ai-assistant') {
      if (!can(capabilities, 'agnos.plan_command')) return;
      // la voce "Assistente" alterna apertura e chiusura (dichiara aria-expanded)
      if (aiVisible) closeAiAssistant();
      else openAiAssistant();
      return;
    }
    if (aiVisible) closeAiAssistant({ restoreFocus: false });
    // Le voci globali aprono sempre il reparto, senza dipendere dalla cartella precedente.
    // Una navigazione generica verso Terapia non conserva l'ingresso mirato precedente.
    if (key === 'terapie') {
      setTherapyRoundsEntry(undefined);
      setTherapyCalendarReturn(undefined);
      setTherapyPageKey((value) => value + 1);
    }
    // #283: una navigazione "generica" verso Consegne (sidebar) azzera filtro/focus impostati
    // dalla card della dashboard — unico writer di consegneView è navigate/openConsegneAperte.
    if (key === 'consegne') {
      setConsegneView((value) => ({ mode: 'unread', key: value.key + 1 }));
      setConsegneMode('unread');
      consegneQueryRef.current = {};
    }
    // La voce generica «Pazienti» riapre la lista sulla vista predefinita, senza filtri.
    if (key === 'pazienti') setPatientListEntry((value) => ({ key: value.key + 1 }));
    pushNav(key);
  }

  // Direct access: una tessera che conta qualcosa apre la lista già filtrata su quel qualcosa.
  function openPatientList(entry: PatientListEntry) {
    setPatientListEntry((value) => ({ ...entry, key: value.key + 1 }));
    setMobileNavOpen(false);
    pushNav('pazienti');
  }

  // #283 / UX2 W8: la card «Urgenze da prendere in carico» apre il feed filtrato sulle urgenze
  // attive; se è UNA sola, evidenzia e scrolla direttamente quella card.
  function openConsegneAperte() {
    const summary = consegneOverview?.summary;
    const single = summary?.urgentActive === 1 ? consegneOverview?.urgentPreview[0] : undefined;
    openConsegneFeed({ urgency: 'active' }, single?.id);
  }
  function openConsegneFeed(query: ConsegnaFeedQuery = {}, focusId?: string) {
    consegneQueryRef.current = query;
    setConsegneView((value) => ({
      mode: 'feed',
      query,
      focusId: focusId ?? null,
      key: value.key + 1,
    }));
    setConsegneMode('feed');
    setMobileNavOpen(false);
    pushNav('consegne');
  }

  // Direct access: the single way into a patient's chart. Every entry point (Turno, dashboards,
  // lists, notifications, Assistant, Agnos) describes WHERE to land; a section the role cannot read
  // falls back to the overview instead of a "section not available" dead end.
  function openPatientAt(target: PatientTarget, signal?: AbortSignal): Promise<boolean> {
    if (pazienteSelezionato?.id === target.patientId && !signal) {
      showPatientAt(pazienteSelezionato, target);
      return Promise.resolve(true);
    }
    return selectPazienteById(target.patientId, target, signal);
  }

  function selectPaziente(p: Paziente, landing?: PatientLanding) {
    showPatientAt(p, landingTarget(p.id, landing));
  }

  function showPatientAt(p: Paziente, requested: PatientTarget) {
    const target = permittedTarget({ ...requested, patientId: p.id }, (capability) =>
      can(capabilities, capability),
    );
    patientNavigationSequenceRef.current += 1;
    setRestoringPazienteFromHash(false);
    pushNav('dettaglio-paziente', p, target);
    loadCartella(p.id, { pending: cartellaPrefetchRef.current.get(p.id) });
    // Il riepilogo della lista non porta indirizzo e referente, che vivono solo nelle colonne del
    // paziente: una lettura mirata completa la scheda senza bloccarne l'apertura.
    if (!('address' in p)) {
      const request = patientNavigationSequenceRef.current;
      void fetchPatientById(API_URL, p.id, { headers: operatorHeaders() })
        .then((full) => {
          if (request !== patientNavigationSequenceRef.current) return;
          setPazienteSelezionato((current) =>
            current?.id === full.id ? { ...current, ...full } : current,
          );
        })
        .catch(() => {});
    }
    // Reset on every selection (not just when a module is passed) so a stale target from a
    // previous intake-created patient never leaks into an unrelated navigation.
    requestPatientLanding(target);
  }

  async function selectPazienteById(
    patientId: string,
    moduleTabId?: PatientLanding,
    signal?: AbortSignal,
  ) {
    const request = ++patientNavigationSequenceRef.current;
    const restore = restoreSequenceRef.current;
    try {
      const patient = await fetchPatientById(API_URL, patientId, {
        headers: operatorHeaders(),
        signal,
      });
      if (
        signal?.aborted ||
        request !== patientNavigationSequenceRef.current ||
        restore !== restoreSequenceRef.current
      )
        return false;
      selectPaziente(patient, moduleTabId);
      return true;
    } catch {
      if (
        !signal?.aborted &&
        request === patientNavigationSequenceRef.current &&
        restore === restoreSequenceRef.current
      ) {
        showToast('Paziente non disponibile o non autorizzato');
      }
      return false;
    }
  }

  // AC5: la NavAction del backend porta sectionKey/recordId/documentId/pageNumber e non solo il
  // paziente — leggerne solo l'id faceva atterrare ogni azione sulla scheda generica, perdendo
  // la sezione citata. Le destinazioni di reparto (agenda, consegne, terapie di oggi) non hanno
  // alcun paziente: vanno gestite prima.
  async function agnosNavigate(n: AssistantNav, signal?: AbortSignal): Promise<boolean> {
    return navigateAgnosTarget(
      n,
      {
        isAdmin,
        navigate,
        openPatient: (patientId, tab, navSignal, item) =>
          openPatientAt({ ...item, patientId, ...(tab ? { tab } : {}) }, navSignal),
        openConsegne: (recordId, patientId) =>
          openConsegneFeed(patientId ? { patientId } : {}, recordId),
      },
      signal,
    );
  }
  const goBack = useCallback(
    (fallbackKey?: NavKey) => {
      if (historyDepth.current > 0) {
        window.history.back();
      } else {
        const target =
          fallbackKey ??
          NAV_FALLBACK[navKey] ??
          (utente?.ruolo === 'admin' ? 'admin-dashboard' : 'operator-dashboard');
        navigate(target);
      }
    },
    [navKey, utente?.ruolo],
  );

  // Ogni cambio di sezione nella cartella è un passo della cronologia: "indietro" riporta alla
  // sezione precedente dello stesso paziente.
  function pushPatientTab(tab: TabId) {
    const current = currentNavEntryRef.current;
    // Durante un ripristino in caricamento la cartella a schermo è ancora quella del paziente
    // precedente: il clic non diventa una voce della cronologia del paziente in arrivo.
    if (current?.pazienteId && current.pazienteId !== pazienteSelezionato?.id) return;
    // La cartella si apre sulla sezione predefinita (Panoramica) quando la voce non ne indica una.
    if (
      !current ||
      current.navKey !== 'dettaglio-paziente' ||
      (current.patientTab ?? resolvePatientTab()) === tab
    )
      return;
    const next: NavEntry = { ...current, patientTab: tab, patientTarget: undefined };
    const state = navHistoryState(next, current, NAV_LABELS);
    historyDepth.current += 1;
    window.history.pushState(
      state,
      '',
      current.pazienteId
        ? patientTargetHash({ patientId: current.pazienteId, tab })
        : window.location.hash,
    );
    currentNavEntryRef.current = next;
    setBackLabel(state.prevLabel ?? null);
  }

  // Ripristino di una voce della cronologia (popstate): paziente e sezione, non solo la pagina.
  // Riassegnato a ogni render così usa sempre lo stato e le funzioni correnti.
  const restoreNavEntryRef = useRef<(state: NavHistoryState | null) => void>(() => {});
  // Contatore dei soli ripristini: invalida le letture di paziente avviate da un "indietro"
  // precedente senza toccare patientNavigationSequenceRef, che protegge anche il caricamento
  // della cartella (azzerarlo durante un caricamento lasciava la cartella vuota).
  const restoreSequenceRef = useRef(0);
  const normalizeLocationRef = useRef<(state: NavHistoryState | null) => NavHistoryState | null>(
    (state) => state,
  );
  normalizeLocationRef.current = (state) => {
    if (!state || !authz) return state;
    if (
      routeMatchesShell(state.navKey, authz.uiShell) &&
      canNavigate(capabilities, state.navKey as NavKey)
    )
      return state;
    const fallback = {
      navKey: authz.uiShell === 'admin' ? 'admin-dashboard' : 'operator-dashboard',
    };
    window.history.replaceState(fallback, '', `#/${fallback.navKey}`);
    return fallback;
  };
  restoreNavEntryRef.current = (state) => {
    // Due "indietro" rapidi: la risposta del primo non deve atterrare sopra il paziente del secondo.
    const restore = ++restoreSequenceRef.current;
    const navigation = patientNavigationSequenceRef.current;
    pendingPazienteRestoreIdRef.current = null;
    setRestoringPazienteFromHash(false);
    setBackLabel(state?.prevLabel ?? null);
    const therapySnapshot =
      state?.navKey === 'terapie' ? parseTherapyCalendarState(state.therapyCalendar) : undefined;
    setTherapyCalendarReturn(therapySnapshot);
    if (state?.navKey === 'terapie') {
      setTherapyRoundsEntry(undefined);
      setTherapyPageKey((value) => value + 1);
      if (therapySnapshot?.mode === 'giro' && therapySnapshot.date !== therapyDateRef.current)
        void loadTherapySlots(therapySnapshot.date);
    }
    // Dopo una ricarica la profondità di sessione è 0 ma il browser ha ancora voci precedenti.
    if (state?.prevLabel && historyDepth.current === 0) historyDepth.current = 1;
    if (!state?.navKey) {
      currentNavEntryRef.current = null;
      // Prompt 10 §2: un link #/dettaglio-paziente/<id> aperto con l'app già avviata (incollato,
      // condiviso) non porta history.state: apre comunque quel paziente, come al primo caricamento.
      const linked = parsePatientTargetHash(window.location.hash);
      if (linked) void openPatientAt(linked);
      return;
    }
    const known =
      pazienteSelezionato && pazienteSelezionato.id === state.pazienteId
        ? pazienteSelezionato
        : null;
    currentNavEntryRef.current = {
      navKey: state.navKey,
      ...(state.pazienteId ? { pazienteId: state.pazienteId } : {}),
      ...(known ? { pazienteNome: patientDisplayName(known) } : {}),
      ...(state.patientTab ? { patientTab: state.patientTab } : {}),
      ...(state.patientTarget ? { patientTarget: state.patientTarget } : {}),
    };
    if (state.navKey !== 'dettaglio-paziente' || !state.pazienteId) return;
    const tab: TabId = state.patientTab ?? resolvePatientTab();
    const landing: PatientTarget = { ...state.patientTarget, patientId: state.pazienteId, tab };
    if (known) {
      // La cartella di questo paziente potrebbe non essere ancora arrivata: senza, la scheda
      // mostrerebbe una cartella vuota come se fosse reale.
      if (!cartelle.some((c) => c.pazienteId === known.id)) void loadCartella(known.id);
      requestPatientLanding(landing);
      return;
    }
    void fetchPatientById(API_URL, state.pazienteId, { headers: operatorHeaders() })
      .then((patient) => {
        // Scartata se nel frattempo c'è stato un altro ripristino o una nuova navigazione.
        if (
          restore !== restoreSequenceRef.current ||
          navigation !== patientNavigationSequenceRef.current
        )
          return;
        if (currentNavEntryRef.current?.pazienteId === patient.id)
          currentNavEntryRef.current.pazienteNome = patientDisplayName(patient);
        setPazienteSelezionato(patient);
        void loadCartella(patient.id);
        requestPatientLanding(landing);
      })
      .catch(() => {
        if (
          restore === restoreSequenceRef.current &&
          navigation === patientNavigationSequenceRef.current
        )
          showToast('Paziente non disponibile o non autorizzato');
      });
  };

  // Il nome del paziente per l'etichetta della freccia arriva quando il paziente è caricato
  // (ripristino da cronologia o ricarica della pagina).
  useEffect(() => {
    const entry = currentNavEntryRef.current;
    if (
      entry &&
      !entry.pazienteNome &&
      pazienteSelezionato &&
      pazienteSelezionato.id === entry.pazienteId
    )
      entry.pazienteNome = patientDisplayName(pazienteSelezionato);
  }, [pazienteSelezionato]);

  // Restore nav from hash on mount + listen to popstate
  useEffect(() => {
    // Dopo una ricarica la voce corrente e la destinazione della freccia vivono ancora in
    // history.state: riprenderle, così i cambi di sezione restano passi della cronologia.
    const saved = window.history.state as NavHistoryState | null;
    if (saved?.navKey) {
      currentNavEntryRef.current = {
        navKey: saved.navKey,
        ...(saved.pazienteId ? { pazienteId: saved.pazienteId } : {}),
        ...(saved.patientTab ? { patientTab: saved.patientTab } : {}),
        ...(saved.patientTarget ? { patientTarget: saved.patientTarget } : {}),
      };
      if (saved.prevLabel) {
        setBackLabel(saved.prevLabel);
        historyDepth.current = 1;
      }
    }
    const hash = window.location.hash.replace('#/', '');
    // dettaglio-paziente/<id>[/<tab>][?item]: restore the chart (section and item included) with a
    // single lookup after authentication. history.state wins over the hash when both exist.
    const linked = parsePatientTargetHash(window.location.hash);
    if (linked) {
      const fromState =
        saved?.navKey === 'dettaglio-paziente' && saved.pazienteId === linked.patientId
          ? { ...saved.patientTarget, tab: saved.patientTab }
          : null;
      const landing: PatientTarget = fromState
        ? { ...fromState, patientId: linked.patientId }
        : linked;
      if (landing.tab || storedTarget(landing)) requestPatientLanding(landing);
      const id = linked.patientId;
      if (id) {
        pendingPazienteRestoreIdRef.current = id;
        setRestoringPazienteFromHash(true);
        setNavKey('dettaglio-paziente');
      }
    } else if (
      hash &&
      hash !== 'dettaglio-paziente' &&
      hash !== 'login' &&
      Object.hasOwn(NAV_LABELS, hash)
    ) {
      const k = hash as NavKey;
      setNavKey(k);
    }

    function restoreLocation(state: NavHistoryState | null) {
      state = normalizeLocationRef.current(state);
      if (!state) return;
      setMobileNavOpen(false);
      restoreNavEntryRef.current(state);
      if (state.navKey) {
        prevNavKeyRef.current = (state.prevNavKey as NavKey) ?? null;
        if (state.navKey === 'orari-operatori' && state.prevNavKey !== 'orari-operatori') {
          setSchedulesLoadState('idle');
          setSchedulesLoadError(null);
        }
        startTransition(() => {
          setNavKey(state.navKey as NavKey);
          if (state.navKey !== 'dettaglio-paziente') {
            setPazienteSelezionato(null);
          }
        });
      }
    }

    // Il browser emette anche hashchange dopo popstate: ripristina la stessa voce una sola volta.
    let restoredHash: string | null = null;
    function onPopState(e: PopStateEvent) {
      if (historyDepth.current > 0) historyDepth.current -= 1;
      restoredHash = window.location.hash;
      restoreLocation(
        (e.state as NavHistoryState | null) ?? navStateFromHash(restoredHash, NAV_LABELS),
      );
    }
    function onHashChange() {
      if (window.location.hash === restoredHash) return;
      restoredHash = window.location.hash;
      restoreLocation(navStateFromHash(restoredHash, NAV_LABELS));
    }

    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  // ── Load therapy slots (clinical API; never substitute mock data on failure) ──

  const loadTherapySlots = useCallback(
    async (date?: string, options: { append?: boolean; cursor?: string } = {}) => {
      const sessionEpoch = sessionEpochRef.current;
      const d = date || therapyDateRef.current;
      const append = options.append === true;
      const therapyKey = JSON.stringify([d, therapyScopeKey]);
      if (append && loadedTherapyKeyRef.current !== therapyKey) return;
      const request = ++therapyRequestSequenceRef.current;
      const identity = { date: d, scopeKey: therapyScopeKey };
      setTherapyRequestedIdentity(identity);
      therapyDateRef.current = d;
      setTherapyDate(d);
      therapyAbortControllerRef.current?.abort();
      const controller = new AbortController();
      therapyAbortControllerRef.current = controller;
      // Stesso giorno gia' caricato: la pagina terapie resta visibile durante la rivalidazione.
      const sameDay = !append && loadedTherapyKeyRef.current === therapyKey;
      if (!append) setLoadingMoreTherapySlots(false);
      if (append) {
        setLoadingMoreTherapySlots(true);
        setTherapyLoadMoreError(null);
      } else if (sameDay) {
        setTherapyLoadError(null);
        setTherapyLoadMoreError(null);
      } else {
        setLoadingTherapySlots(true);
        setTherapyLoadError(null);
        setTherapyLoadMoreError(null);
        setTherapySlots([]);
        setTherapyAcceptedIdentity(null);
        loadedTherapyKeyRef.current = null;
        setTherapyPageInfo({
          hasMore: false,
          nextCursor: null,
          loadedTherapies: 0,
          completeness: 'complete',
          summaryExact: true,
        });
      }
      try {
        const response = await fetch(
          buildTherapySlotPageUrl(API_URL, d, options.cursor, rosterRequest),
          {
            headers: operatorHeaders(),
            signal: controller.signal,
          },
        );
        if (!response.ok) await throwRosterResponse(response);
        const page = parseTherapySlotPage(await response.json());
        assertRosterPage(page.roster, rosterRequest, d);
        if (append && page.pageInfo.hasMore && page.pageInfo.nextCursor === options.cursor) {
          throw new Error('therapy page cursor did not advance');
        }
        if (
          sessionEpoch === sessionEpochRef.current &&
          request === therapyRequestSequenceRef.current &&
          d === therapyDateRef.current
        ) {
          acceptRoster(page.roster);
          setTherapySlots((current) =>
            append
              ? mergeTherapySlotPages(current, page.slots, page.pageInfo.summaryExact)
              : page.slots,
          );
          setTherapyPageInfo((current) => ({
            ...page.pageInfo,
            loadedTherapies: append
              ? current.loadedTherapies + page.pageInfo.loadedTherapies
              : page.pageInfo.loadedTherapies,
            summaryExact: append
              ? current.summaryExact || page.pageInfo.summaryExact
              : page.pageInfo.summaryExact,
          }));
          if (!append) {
            setTherapyAcceptedIdentity(identity);
            loadedTherapyKeyRef.current = therapyKey;
          }
        }
      } catch (error) {
        if (
          (error as { name?: string }).name !== 'AbortError' &&
          sessionEpoch === sessionEpochRef.current &&
          request === therapyRequestSequenceRef.current &&
          d === therapyDateRef.current
        ) {
          if (isRosterChanged(error) && (await recoverRoster())) return;
          const message = append
            ? 'Altre terapie non disponibili: i dati già caricati restano visibili'
            : 'Terapie non disponibili: riprova prima di registrare una somministrazione';
          if (append) setTherapyLoadMoreError(message);
          else {
            setTherapyLoadError(message);
            setTherapyAcceptedIdentity(null);
            loadedTherapyKeyRef.current = null;
          }
          showToast(message);
        }
      } finally {
        if (
          sessionEpoch === sessionEpochRef.current &&
          request === therapyRequestSequenceRef.current &&
          d === therapyDateRef.current
        ) {
          if (append) setLoadingMoreTherapySlots(false);
          else setLoadingTherapySlots(false);
        }
      }
    },
    [rosterRequest, acceptRoster, recoverRoster, therapyScopeKey],
  );

  const loadMoreTherapySlots = useCallback(
    (date?: string) => {
      if (
        typeof date === 'string' &&
        (date !== therapyDateRef.current ||
          loadedTherapyKeyRef.current !== JSON.stringify([date, therapyScopeKey]))
      )
        return;
      if (!therapyPageInfo.nextCursor || loadingMoreTherapySlots) return;
      void loadTherapySlots(therapyDateRef.current, {
        append: true,
        cursor: therapyPageInfo.nextCursor,
      });
    },
    [loadTherapySlots, loadingMoreTherapySlots, therapyPageInfo.nextCursor, therapyScopeKey],
  );

  // ── Load appointments (API — SPEC-015 US4, sostituisce MOCK_APPUNTAMENTI) ──

  const loadAppuntamenti = useCallback(async (range?: AppointmentRangeRequest) => {
    const sessionEpoch = sessionEpochRef.current;
    const request = ++appointmentRequestSequenceRef.current;
    const today = localIsoDate();
    const requestedRange = range ?? { from: today, to: today };
    appointmentRangeRef.current = requestedRange;
    const rangeKey = JSON.stringify(requestedRange);
    appointmentInFlightKeyRef.current = rangeKey;
    // Stesso intervallo gia' caricato in sessione: l'agenda resta visibile con gli ultimi dati
    // mentre si rivalida. Un intervallo nuovo non mostra mai appuntamenti di un altro periodo.
    const sameRange = loadedAppointmentRangeRef.current === rangeKey;
    setAppointmentLoadError(null);
    if (!sameRange) {
      setLoadingAppuntamenti(true);
      setAppuntamenti([]);
    }
    try {
      const res = await fetch(buildAppointmentRangeUrl(API_URL, requestedRange), {
        headers: operatorHeaders(),
      });
      if (!res.ok) {
        if (request === appointmentRequestSequenceRef.current) {
          const message =
            res.status === 422
              ? 'Troppi appuntamenti: restringi periodo o operatore'
              : res.status === 403
                ? 'Agenda non consentita per il tuo ruolo'
                : 'Impossibile caricare gli appuntamenti';
          setAppointmentLoadError(message);
          showToast(message);
        }
        return;
      }
      const raw = await res.json();
      const rows = Array.isArray(raw) ? raw : [];
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === appointmentRequestSequenceRef.current
      ) {
        setAppuntamenti(rows.map((r: Record<string, unknown>) => mapAppointmentDTO(r)));
        loadedAppointmentRangeRef.current = rangeKey;
      }
    } catch {
      if (request === appointmentRequestSequenceRef.current) {
        const message = 'Connessione non disponibile: agenda non caricata';
        setAppointmentLoadError(message);
        showToast(message);
      }
    } finally {
      if (request === appointmentRequestSequenceRef.current)
        appointmentInFlightKeyRef.current = null;
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === appointmentRequestSequenceRef.current
      )
        setLoadingAppuntamenti(false);
    }
  }, []);

  const loadAppointmentRange = useCallback(
    (from: string, to: string, operatorId?: string) => {
      void loadAppuntamenti({ from, to, operatorId });
    },
    [loadAppuntamenti],
  );

  const retryAppointmentRange = useCallback(() => {
    void loadAppuntamenti(appointmentRangeRef.current);
  }, [loadAppuntamenti]);

  // Il Turno mostra gli appuntamenti di oggi dell'operatore (la stessa richiesta del caricamento
  // iniziale): se l'Agenda ha caricato un altro periodo o un altro filtro, tornando al Turno si
  // ricarica esattamente quella, invece di dire "nessun appuntamento" o mostrare quelli di altri.
  useEffect(() => {
    if (navKey !== 'operator-dashboard' || !utente) return;
    const today = localIsoDate();
    const expected = {
      from: today,
      to: today,
      operatorId: utente.ruolo === 'operatore' ? utente.id : undefined,
    };
    const range = appointmentRangeRef.current;
    if (
      range.from !== expected.from ||
      range.to !== expected.to ||
      (range.operatorId ?? undefined) !== expected.operatorId
    )
      void loadAppuntamenti(expected);
  }, [navKey, utente, loadAppuntamenti]);

  // ── Bounded handover feed and exact dashboard read model ──────────────────

  const loadConsegne = useCallback(async (query?: ConsegnaFeedQuery, append = false) => {
    const requestedQuery = query ?? consegneQueryRef.current;
    const cursor = append ? consegnePageInfoRef.current.nextCursor : null;
    if (append && !cursor) return;
    const sessionEpoch = sessionEpochRef.current;
    const request = ++consegneRequestSequenceRef.current;
    consegneAbortControllerRef.current?.abort();
    const controller = new AbortController();
    consegneAbortControllerRef.current = controller;
    consegneQueryRef.current = requestedQuery;
    const consegneKey = JSON.stringify(requestedQuery);
    setLoadingConsegne(true);
    setConsegneLoadError(null);
    // Stessa query gia' caricata: il feed resta visibile durante la rivalidazione.
    if (!append && loadedConsegneKeyRef.current !== consegneKey) setConsegne([]);
    try {
      const response = await fetch(buildConsegnaFeedUrl(API_URL, requestedQuery, cursor), {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`consegne_${response.status}`);
      const page = (await response.json()) as unknown;
      if (!isConsegnaFeedResponse(page)) throw new Error('consegne_shape');
      if (
        sessionEpoch !== sessionEpochRef.current ||
        request !== consegneRequestSequenceRef.current
      )
        return;
      const items = page.items.map((c) => ({ ...c, oraScadenza: c.oraScadenza ?? undefined }));
      setConsegne((current) => mergeConsegnaPage(current, items, append));
      setConsegneSummary(page.summary);
      consegnePageInfoRef.current = page.pageInfo;
      setConsegnePageInfo(page.pageInfo);
      loadedConsegneKeyRef.current = consegneKey;
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') return;
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === consegneRequestSequenceRef.current
      ) {
        setConsegneLoadError(
          (error as Error).message === 'consegne_403'
            ? 'Consegne non consentite per il tuo ruolo.'
            : 'Consegne non disponibili. Riprova.',
        );
      }
    } finally {
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === consegneRequestSequenceRef.current
      ) {
        setLoadingConsegne(false);
      }
    }
  }, []);

  const loadConsegneOverview = useCallback(async () => {
    const sessionEpoch = sessionEpochRef.current;
    const request = ++consegneOverviewRequestRef.current;
    consegneOverviewAbortRef.current?.abort();
    const controller = new AbortController();
    consegneOverviewAbortRef.current = controller;
    setConsegneOverviewState('loading');
    try {
      const response = await fetch(`${API_URL}/consegne/overview`, {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('consegne_overview');
      const overview = parseHandoverOverview(await response.json());
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === consegneOverviewRequestRef.current
      ) {
        setConsegneOverview(overview);
        setConsegneOverviewState('ready');
      }
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') return;
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === consegneOverviewRequestRef.current
      ) {
        // Keep the last known snapshot if there is one, but never present a failed initial read
        // as a real zero. Dashboards receive this explicit error state.
        setConsegneOverviewState('error');
      }
    }
  }, []);

  const loadPatientConsegne = useCallback(async (patientId: string, append = false) => {
    const scope = consegnaViewScopeRef.current;
    if (!canRefreshPatientConsegne(scope, patientId)) return;
    const cursor = append ? patientConsegnePageInfoRef.current.nextCursor : null;
    if (append && !cursor) return;
    const sessionEpoch = sessionEpochRef.current;
    const request = ++patientConsegneRequestRef.current;
    patientConsegneAbortRef.current?.abort();
    const controller = new AbortController();
    patientConsegneAbortRef.current = controller;
    setLoadingPatientConsegne(true);
    setPatientConsegneError(null);
    // Stesso paziente riaperto: le sue consegne restano visibili durante la rivalidazione.
    if (!append && loadedPatientConsegneIdRef.current !== patientId) {
      setPatientConsegne([]);
      setPatientConsegneSummary(null);
      patientConsegnePageInfoRef.current = { hasMore: false, nextCursor: null };
      setPatientConsegnePageInfo({ hasMore: false, nextCursor: null });
    }
    try {
      const response = await fetch(buildConsegnaFeedUrl(API_URL, { patientId }, cursor), {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('patient_consegne');
      const page = (await response.json()) as unknown;
      if (!isConsegnaFeedResponse(page)) throw new Error('patient_consegne_shape');
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === patientConsegneRequestRef.current &&
        canApplyPatientConsegne(scope, consegnaViewScopeRef.current, patientId)
      ) {
        setPatientConsegne((current) => mergeConsegnaPage(current, page.items, append));
        setPatientConsegneSummary(page.summary);
        patientConsegnePageInfoRef.current = page.pageInfo;
        setPatientConsegnePageInfo(page.pageInfo);
        loadedPatientConsegneIdRef.current = patientId;
      }
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') return;
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === patientConsegneRequestRef.current &&
        canApplyPatientConsegne(scope, consegnaViewScopeRef.current, patientId)
      ) {
        setPatientConsegneError('Consegne del paziente non disponibili. Riprova.');
      }
    } finally {
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === patientConsegneRequestRef.current &&
        canApplyPatientConsegne(scope, consegnaViewScopeRef.current, patientId)
      ) {
        setLoadingPatientConsegne(false);
      }
    }
  }, []);

  // ── Load note private e paginate ───────────────────────────────────────────

  const loadNotes = useCallback(async (query?: NotesMailboxQuery, append = false) => {
    const requestedQuery = query ?? notesQueryRef.current;
    const sessionEpoch = sessionEpochRef.current;
    const request = ++notesRequestSequenceRef.current;
    notesAbortControllerRef.current?.abort();
    const controller = new AbortController();
    notesAbortControllerRef.current = controller;
    notesQueryRef.current = requestedQuery;
    const cursor = append ? notesPageInfoRef.current.nextCursor : null;
    if (append && !cursor) return;
    const notesKey = JSON.stringify(requestedQuery);
    setLoadingNotes(true);
    setNotesLoadError(null);
    // Stessa casella gia' caricata: le note restano visibili durante la rivalidazione.
    if (!append && loadedNotesKeyRef.current !== notesKey) setNote([]);
    try {
      const response = await fetch(buildNotesMailboxUrl(API_URL, requestedQuery, cursor), {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`notes_${response.status}`);
      const page = (await response.json()) as NotesPageResponse;
      if (!Array.isArray(page.items) || !page.pageInfo || !page.summary) {
        throw new Error('notes_shape');
      }
      if (sessionEpoch !== sessionEpochRef.current || request !== notesRequestSequenceRef.current)
        return;
      const items = page.items.map(mapNoteDto);
      setNote((current) => (append ? mergeNotesPage(current, items) : items));
      notesPageInfoRef.current = page.pageInfo;
      setNotesPageInfo(page.pageInfo);
      setNotesUnreadCount(page.summary.unread);
      loadedNotesKeyRef.current = notesKey;
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') return;
      if (sessionEpoch === sessionEpochRef.current && request === notesRequestSequenceRef.current) {
        setNotesLoadError(
          (error as Error).message === 'notes_403'
            ? 'Note non consentite per il tuo ruolo.'
            : 'Note non disponibili. Riprova.',
        );
      }
    } finally {
      if (sessionEpoch === sessionEpochRef.current && request === notesRequestSequenceRef.current) {
        setLoadingNotes(false);
      }
    }
  }, []);

  // ── Load rooms (camere + letti con occupazione reale) ───────────────────────

  const loadCamere = useCallback(async (force = false, patientId?: string) => {
    const requestedScope = patientId ? `patient:${patientId}` : 'facility';
    if (
      !force &&
      camereScopeRef.current === requestedScope &&
      (camereLoadStateRef.current === 'loading' || camereLoadStateRef.current === 'ready')
    ) {
      return;
    }
    const sessionEpoch = sessionEpochRef.current;
    const request = ++camereRequestSequenceRef.current;
    camereAbortControllerRef.current?.abort();
    const controller = new AbortController();
    camereAbortControllerRef.current = controller;
    camereScopeRef.current = requestedScope;
    camereLoadStateRef.current = 'loading';
    setCamereLoadState('loading');
    setCamereLoadError(null);
    try {
      const response = await fetch(
        patientId
          ? `${API_URL}/patients/${encodeURIComponent(patientId)}/room-options`
          : `${API_URL}/admin/rooms`,
        {
          headers: operatorHeaders(),
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error(`rooms_${response.status}`);
      const rooms = (await response.json()) as Array<{
        id: string;
        numero: string;
        tipo: string;
        piano: string;
        reparto: string;
        stato: string;
        note: string;
        beds: Array<{
          id: string;
          label: string;
          stato: string;
          availability?: 'available' | 'occupied' | 'current' | 'maintenance';
          assignments?: Array<{
            patientId: string;
            patient: { firstName: string; lastName: string };
          }>;
        }>;
      }>;
      if (!Array.isArray(rooms)) throw new Error('rooms_shape');
      if (
        sessionEpoch !== sessionEpochRef.current ||
        request !== camereRequestSequenceRef.current
      ) {
        return;
      }
      setCamere(
        rooms.map((room) => ({
          id: room.id,
          numero: room.numero,
          tipo: room.tipo as Camera['tipo'],
          piano: room.piano,
          reparto: room.reparto,
          stato: room.stato as Camera['stato'],
          note: room.note,
          letti: room.beds.map((bed, index) => {
            const alphaIndex = 'ABCDEFGH'.indexOf(bed.label.trim().toUpperCase());
            const numericLabel = Number.parseInt(bed.label, 10);
            return {
              id: bed.id,
              label: bed.label,
              numero:
                alphaIndex >= 0
                  ? alphaIndex + 1
                  : Number.isInteger(numericLabel) && numericLabel > 0
                    ? numericLabel
                    : index + 1,
              stato: (bed.availability === 'occupied' ||
              bed.availability === 'current' ||
              (bed.assignments?.length ?? 0) > 0
                ? 'occupato'
                : bed.availability === 'maintenance' || bed.stato === 'manutenzione'
                  ? 'manutenzione'
                  : 'libero') as Camera['letti'][0]['stato'],
              pazienteId:
                bed.availability === 'current' ? patientId : bed.assignments?.[0]?.patientId,
              pazienteNome: bed.assignments?.[0]?.patient
                ? `${bed.assignments[0].patient.lastName}, ${bed.assignments[0].patient.firstName}`
                : undefined,
            };
          }),
        })),
      );
      camereLoadStateRef.current = 'ready';
      setCamereLoadState('ready');
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') {
        if (request === camereRequestSequenceRef.current) {
          camereLoadStateRef.current = 'idle';
          setCamereLoadState('idle');
        }
        return;
      }
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === camereRequestSequenceRef.current
      ) {
        camereLoadStateRef.current = 'error';
        setCamereLoadState('error');
        setCamereLoadError('Dati camere non disponibili. Riprova.');
      }
    } finally {
      if (request === camereRequestSequenceRef.current) {
        camereAbortControllerRef.current = null;
      }
    }
  }, []);

  const loadSchedules = useCallback(async (force = false) => {
    if (
      !force &&
      (schedulesLoadStateRef.current === 'loading' || schedulesLoadStateRef.current === 'ready')
    ) {
      return;
    }
    const sessionEpoch = sessionEpochRef.current;
    const request = ++schedulesRequestSequenceRef.current;
    schedulesAbortControllerRef.current?.abort();
    const controller = new AbortController();
    schedulesAbortControllerRef.current = controller;
    schedulesLoadStateRef.current = 'loading';
    setSchedulesLoadState('loading');
    setSchedulesLoadError(null);
    try {
      const response = await fetch(`${API_URL}/operators/schedules`, {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`operator_schedules_${response.status}`);
      const data = (await response.json()) as unknown;
      if (!Array.isArray(data)) throw new Error('operator_schedules_shape');
      if (
        sessionEpoch !== sessionEpochRef.current ||
        request !== schedulesRequestSequenceRef.current
      ) {
        return;
      }
      setSchedules(data as ScheduleOperatore[]);
      schedulesLoadStateRef.current = 'ready';
      setSchedulesLoadState('ready');
    } catch (error) {
      if ((error as { name?: string }).name === 'AbortError') {
        if (request === schedulesRequestSequenceRef.current) {
          schedulesLoadStateRef.current = 'idle';
          setSchedulesLoadState('idle');
        }
        return;
      }
      if (
        sessionEpoch === sessionEpochRef.current &&
        request === schedulesRequestSequenceRef.current
      ) {
        schedulesLoadStateRef.current = 'error';
        setSchedulesLoadState('error');
        setSchedulesLoadError('Orari operatori non disponibili. Riprova.');
      }
    } finally {
      if (request === schedulesRequestSequenceRef.current) {
        schedulesAbortControllerRef.current = null;
      }
    }
  }, []);

  const loadOperatorDirectory = useCallback(
    async (
      force = false,
      cursor: string | null = null,
      q = operatorDirectoryQueryRef.current,
      status = operatorDirectoryStatusRef.current,
    ) => {
      if (!utente) return;
      if (!force && !cursor && operatorDirectoryLoadStateRef.current === 'ready') return;
      if (operatorDirectoryLoadStateRef.current === 'loading' && !force) return;

      const sessionEpoch = sessionEpochRef.current;
      const request = ++operatorDirectoryRequestRef.current;
      operatorDirectoryAbortRef.current?.abort();
      const controller = new AbortController();
      operatorDirectoryAbortRef.current = controller;
      operatorDirectoryLoadStateRef.current = 'loading';
      setOperatorDirectoryLoadState('loading');
      setOperatorDirectoryLoadError(null);
      setOperatorDirectoryRetryCursor(null);
      const normalizedQuery = q.trim();
      const normalizedStatus = utente.ruolo === 'admin' ? status : 'all';
      if (!cursor) {
        operatorDirectoryQueryRef.current = normalizedQuery;
        operatorDirectoryStatusRef.current = normalizedStatus;
        setOperatorDirectoryPageInfo({ hasMore: false, nextCursor: null });
      }

      try {
        const response = await fetch(
          buildOperatorDirectoryPageUrl(
            API_URL,
            utente.ruolo === 'admin',
            cursor,
            operatorDirectoryQueryRef.current,
            operatorDirectoryStatusRef.current,
          ),
          {
            headers: operatorHeaders(),
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error(`operator directory unavailable: ${response.status}`);
        const page = parseOperatorDirectoryPage<Omit<Operatore, 'iniziali' | 'colore'>>(
          await response.json(),
        );
        if (
          controller.signal.aborted ||
          sessionEpoch !== sessionEpochRef.current ||
          request !== operatorDirectoryRequestRef.current
        ) {
          return;
        }
        setOperatori((previous) => {
          const base = cursor ? previous : [];
          const decorated = page.items.map((row, index) => ({
            ...row,
            iniziali: `${row.nome[0] ?? ''}${row.cognome[0] ?? ''}`.toUpperCase(),
            colore: OPERATOR_COLOR_PALETTE[(base.length + index) % OPERATOR_COLOR_PALETTE.length],
          }));
          return mergeOperatorDirectoryPages(base, decorated);
        });
        setOperatorDirectoryPageInfo(page.pageInfo);
        if (!cursor) setOperatorDirectorySummary(page.summary);
        operatorDirectoryLoadStateRef.current = 'ready';
        setOperatorDirectoryLoadState('ready');
      } catch (error) {
        if ((error as { name?: string }).name === 'AbortError') return;
        if (
          sessionEpoch === sessionEpochRef.current &&
          request === operatorDirectoryRequestRef.current
        ) {
          operatorDirectoryLoadStateRef.current = 'error';
          setOperatorDirectoryLoadState('error');
          setOperatorDirectoryLoadError('Directory operatori non disponibile. Riprova.');
          setOperatorDirectoryRetryCursor(cursor);
        }
      } finally {
        if (request === operatorDirectoryRequestRef.current) {
          operatorDirectoryAbortRef.current = null;
        }
      }
    },
    [utente],
  );

  const searchOperatorDirectory = useCallback(
    (q: string) => loadOperatorDirectory(true, null, q, operatorDirectoryStatusRef.current),
    [loadOperatorDirectory],
  );

  const filterOperatorDirectoryByStatus = useCallback(
    (status: OperatorDirectoryStatus) =>
      loadOperatorDirectory(true, null, operatorDirectoryQueryRef.current, status),
    [loadOperatorDirectory],
  );

  const loadClinicalOverview = useCallback(async () => {
    if (!utente) return;
    const sessionEpoch = sessionEpochRef.current;
    const request = ++clinicalOverviewRequestRef.current;
    clinicalOverviewAbortRef.current?.abort();
    const controller = new AbortController();
    clinicalOverviewAbortRef.current = controller;
    setClinicalOverviewState('loading');

    try {
      const response = await fetch(`${API_URL}/patients/clinical-summary/overview`, {
        headers: operatorHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('overview unavailable');
      const data = (await response.json()) as ClinicalOverview;
      if (
        controller.signal.aborted ||
        sessionEpoch !== sessionEpochRef.current ||
        request !== clinicalOverviewRequestRef.current
      ) {
        return;
      }
      setClinicalOverview(data);
      setClinicalOverviewState('ready');
    } catch (error: unknown) {
      if (
        (error as { name?: string }).name !== 'AbortError' &&
        sessionEpoch === sessionEpochRef.current &&
        request === clinicalOverviewRequestRef.current
      ) {
        setClinicalOverview(null);
        setClinicalOverviewState('error');
      }
    } finally {
      if (request === clinicalOverviewRequestRef.current) {
        clinicalOverviewAbortRef.current = null;
      }
    }
  }, [utente]);

  // ── Fetch constant-size session data ───────────────────────────────────────

  useEffect(() => {
    if (!utente) return;
    preloadRouteModules();
    const clinicalOverviewTimer = window.setTimeout(() => void loadClinicalOverview(), 0);
    const appointmentDay = localIsoDate();
    const sessionRange = {
      from: appointmentDay,
      to: appointmentDay,
      operatorId: utente.ruolo === 'operatore' ? utente.id : undefined,
    };
    // Il Turno, montato nello stesso istante, può aver già chiesto la stessa giornata.
    if (appointmentInFlightKeyRef.current !== JSON.stringify(sessionRange))
      void loadAppuntamenti(sessionRange);
    // Dashboard receives only a constant-size exact read model; the feed loads on navigation.
    void loadConsegneOverview();
    void loadNotes({ box: 'all', q: '' });
    return () => {
      window.clearTimeout(clinicalOverviewTimer);
      clinicalOverviewRequestRef.current += 1;
      clinicalOverviewAbortRef.current?.abort();
      clinicalOverviewAbortRef.current = null;
    };
  }, [utente, loadAppuntamenti, loadClinicalOverview, loadConsegneOverview, loadNotes]);

  // Prefetch a browser inattivo dei contesti piu' usati (prima pagina della lista pazienti,
  // directory operatori usata da consegne/note/agenda/scheda): la prima apertura trova i dati
  // gia' in cache di sessione e si rivalida in background. Il feed terapie NON viene
  // precaricato: lo richiedono soltanto Terapia o le verifiche dell'Agenda visibile.
  useEffect(() => {
    if (!utente) return;
    const timer = window.setTimeout(() => {
      void prefetchPatientListSnapshot(API_URL, {
        query: '',
        sex: 'tutti',
        rosterKey,
        rosterOptions,
        headers: operatorHeaders(),
      });
      if (operatorDirectoryLoadStateRef.current === 'idle') void loadOperatorDirectory(false);
      if (utente.ruolo === 'operatore')
        void prefetchPatientParametersSnapshot({ rosterKey, rosterOptions });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [utente, rosterKey, rosterOptions, loadOperatorDirectory]);

  const needsOperatorDirectory = !!utente && OPERATOR_DIRECTORY_NAV_KEYS.has(navKey);
  useEffect(() => {
    if (!needsOperatorDirectory) {
      operatorDirectoryRequestRef.current += 1;
      operatorDirectoryAbortRef.current?.abort();
      operatorDirectoryAbortRef.current = null;
      operatorDirectoryLoadStateRef.current = 'idle';
      // L'elenco non filtrato resta in memoria: al ritorno su una pagina che lo usa si disegna
      // subito e viene rivalidato (stato 'idle'); un elenco filtrato dalla ricerca operatori
      // invece non deve comparire altrove.
      const filtered =
        operatorDirectoryQueryRef.current !== '' || operatorDirectoryStatusRef.current !== 'all';
      operatorDirectoryQueryRef.current = '';
      operatorDirectoryStatusRef.current = 'all';
      if (filtered) {
        setOperatori([]);
        setOperatorDirectoryPageInfo({ hasMore: false, nextCursor: null });
        setOperatorDirectorySummary(null);
      }
      setOperatorDirectoryLoadState('idle');
      setOperatorDirectoryLoadError(null);
      setOperatorDirectoryRetryCursor(null);
      return;
    }
    const nextQuery = navKey === 'gestione-operatori' ? operatorDirectoryQueryRef.current : '';
    const nextStatus = navKey === 'gestione-operatori' ? operatorDirectoryStatusRef.current : 'all';
    const force =
      operatorDirectoryQueryRef.current !== nextQuery ||
      operatorDirectoryStatusRef.current !== nextStatus;
    const timer = window.setTimeout(
      () => void loadOperatorDirectory(force, null, nextQuery, nextStatus),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [needsOperatorDirectory, navKey, loadOperatorDirectory]);

  // Facility occupancy contains patient identity and remains confined to the admin dashboard.
  // Patient detail pages instead use
  // a patient-scoped availability model without other occupants' identities.
  useEffect(() => {
    const patientRoomScope = navKey === 'dettaglio-paziente' ? pazienteSelezionato?.id : undefined;
    const needsRooms =
      Boolean(utente) &&
      (patientRoomScope !== undefined ||
        (utente?.ruolo === 'admin' && navKey === 'admin-dashboard'));
    if (!needsRooms) {
      if (camereAbortControllerRef.current) {
        camereRequestSequenceRef.current += 1;
        camereAbortControllerRef.current.abort();
        camereAbortControllerRef.current = null;
      }
      // Keep the last snapshot for a truthful background-refresh UI, but mark it stale so the
      // next relevant navigation always revalidates changes made in RoomsManagement.
      camereLoadStateRef.current = 'idle';
      return;
    }
    const timer = window.setTimeout(() => void loadCamere(false, patientRoomScope), 0);
    return () => window.clearTimeout(timer);
  }, [utente, navKey, pazienteSelezionato?.id, loadCamere]);

  // Weekly schedules are an admin-only, potentially growing dataset. Fetch them only while the
  // schedule page is active; abort on navigation/session changes and revalidate on every return.
  useEffect(() => {
    const needsSchedules = utente?.ruolo === 'admin' && navKey === 'orari-operatori';
    if (!needsSchedules) {
      if (schedulesAbortControllerRef.current) {
        schedulesRequestSequenceRef.current += 1;
        schedulesAbortControllerRef.current.abort();
        schedulesAbortControllerRef.current = null;
      }
      schedulesLoadStateRef.current = 'idle';
      return;
    }
    const timer = window.setTimeout(() => void loadSchedules(), 0);
    return () => window.clearTimeout(timer);
  }, [utente, navKey, loadSchedules]);

  // Terapia owns this request; mounted Agenda verification blocks request their selected day.
  // Navigation also covers browser back/forward and a direct therapy hash.
  useEffect(() => {
    if (!utente || navKey !== 'terapie') return;
    void loadTherapySlots();
  }, [utente, navKey, loadTherapySlots]);

  useEffect(() => {
    if (!utente || navKey !== 'consegne' || consegneMode !== 'feed') return;
    void loadConsegne(consegneQueryRef.current);
  }, [utente, navKey, consegneMode, loadConsegne]);

  // Dipende dal solo id: il paziente aperto viene arricchito (indirizzo, referente) dopo
  // l'apertura, e quell'aggiornamento non deve rileggere le consegne.
  const selectedPatientId = pazienteSelezionato?.id;
  useEffect(() => {
    if (!utente || navKey !== 'dettaglio-paziente' || !selectedPatientId) return;
    const timer = window.setTimeout(() => void loadPatientConsegne(selectedPatientId), 0);
    return () => window.clearTimeout(timer);
  }, [utente, navKey, selectedPatientId, loadPatientConsegne]);

  // Resolve a patient restored from the hash with one URL-encoded authenticated lookup. The
  // pending id is consumed once and every outcome closes the loading state.
  useEffect(() => {
    if (!utente || !pendingPazienteRestoreIdRef.current) return;
    const id = pendingPazienteRestoreIdRef.current;
    pendingPazienteRestoreIdRef.current = null;
    const request = ++patientNavigationSequenceRef.current;
    // Un "indietro" mentre questa lettura è in corso ha la precedenza: la risposta non deve
    // sostituire il paziente ripristinato dalla cronologia.
    const restore = restoreSequenceRef.current;
    const controller = new AbortController();
    fetchPatientById(API_URL, id, {
      headers: operatorHeaders(),
      signal: controller.signal,
    })
      .then((patient) => {
        if (request !== patientNavigationSequenceRef.current) return;
        if (restore !== restoreSequenceRef.current) return;
        setPazienteSelezionato(patient);
        return loadCartella(patient.id);
      })
      .catch((error: unknown) => {
        if (
          request === patientNavigationSequenceRef.current &&
          restore === restoreSequenceRef.current &&
          (error as { name?: string }).name !== 'AbortError'
        ) {
          showToast('Paziente non disponibile o non autorizzato');
        }
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          request === patientNavigationSequenceRef.current &&
          restore === restoreSequenceRef.current
        ) {
          setRestoringPazienteFromHash(false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadCartella/cartelle stabili per lo scopo dell'effetto
  }, [utente]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────────

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        // Un modale clinico full-overlay (.modal-overlay/.therapy-modal-overlay, z-index >=
        // 1000) blocca gia' i click di sfondo, incluso il bottone di ricerca in topbar — ma
        // questo listener e' globale su window e non lo sapeva, aprendo .search-overlay
        // (z-index 300) VISIVAMENTE SOTTO il modale gia' aperto: un secondo overlay invisibile
        // e incliccabile, non un rischio dati (nessun risultato raggiungibile), ma un
        // comportamento incoerente con l'equivalente click col mouse (gia' bloccato).
        if (document.querySelector('.modal-overlay, .therapy-modal-overlay')) return;
        setSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') setSearchOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  // ── Auth ────────────────────────────────────────────────────────────────────

  // Revoca: ricarica ruolo e capability da /auth/me (al focus della finestra e dopo l'applicazione
  // di una nuova policy). Il backend resta l'unico arbitro; qui si aggiorna solo la GUI.
  const refreshAuthz = useCallback(async () => {
    const operator = getCurrentOperator();
    if (!operator) return;
    const epoch = sessionEpochRef.current;
    try {
      const response = await fetch(`${API_URL}/auth/me`, {
        headers: operatorHeaders(),
        cache: 'no-store',
      });
      if (!response.ok || epoch !== sessionEpochRef.current) return;
      const identity = (await response.json()) as AuthMeResponse;
      if (epoch !== sessionEpochRef.current) return;
      const next = authzFromIdentity(identity, isSimulatorSession());
      setSessionCapabilities(next.capabilities);
      setAuthz(next);
      const ruolo = next.uiShell === 'admin' ? 'admin' : 'operatore';
      if (operator.role === ruolo) return;
      // Il ruolo ora appartiene all'altra shell: si torna alla sua dashboard.
      setCurrentOperator({ ...operator, role: ruolo });
      setUtente((prev) => (prev ? { ...prev, ruolo } : prev));
      const key: NavKey = ruolo === 'admin' ? 'admin-dashboard' : 'operator-dashboard';
      window.history.replaceState({ navKey: key }, '', `#/${key}`);
      setNavKey(key);
    } catch {
      // Rete assente: restano le capability note, il server continua a far rispettare la policy.
    }
  }, []);

  const loggedIn = utente !== null;
  useEffect(() => {
    if (!loggedIn) return;
    const onFocus = () => void refreshAuthz();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loggedIn, refreshAuthz]);

  // Simulatore ruoli: il profilo scelto è solo un id; nome, ruolo e permessi arrivano dal server.
  function handleSimulatorLogin(identity: SimulatorIdentity) {
    const parts = identity.name.trim().split(/\s+/);
    void handleLogin(
      {
        id: identity.id,
        nome: identity.name,
        ruolo: 'operatore',
        iniziali: `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase(),
        reparto: '',
      },
      identity.id,
    );
  }

  function retryAuthStatus() {
    setAuthStatus(null);
    setAuthCheck('checking');
    setLoginError(null);
    setAuthCheckAttempt((attempt) => attempt + 1);
  }

  async function handleLogin(u: UtenteApp, simulatorIdentityId?: string) {
    if (loginPending || !canStartLogin(authCheck, authStatus)) return;
    setLoginPending(true);
    setLoginError(null);
    sessionEpochRef.current += 1;
    consegnaDraftStore.clear();
    assessmentDraftStore.clear();
    appointmentRequestSequenceRef.current += 1;
    therapyRequestSequenceRef.current += 1;
    therapyAbortControllerRef.current?.abort();
    setTherapyAcceptedIdentity(null);
    setTherapyRequestedIdentity(null);
    notesRequestSequenceRef.current += 1;
    notesAbortControllerRef.current?.abort();
    consegneRequestSequenceRef.current += 1;
    consegneAbortControllerRef.current?.abort();
    consegneOverviewRequestRef.current += 1;
    consegneOverviewAbortRef.current?.abort();
    clinicalOverviewRequestRef.current += 1;
    clinicalOverviewAbortRef.current?.abort();
    clinicalOverviewAbortRef.current = null;
    camereRequestSequenceRef.current += 1;
    camereAbortControllerRef.current?.abort();
    camereAbortControllerRef.current = null;
    camereLoadStateRef.current = 'idle';
    camereScopeRef.current = null;
    schedulesRequestSequenceRef.current += 1;
    schedulesAbortControllerRef.current?.abort();
    schedulesAbortControllerRef.current = null;
    schedulesLoadStateRef.current = 'idle';
    setSchedulesLoadState('idle');
    setSchedulesLoadError(null);
    setSchedules([]);
    setCamereLoadState('idle');
    setCamereLoadError(null);
    setCamere([]);
    patientConsegneRequestRef.current += 1;
    patientConsegneAbortRef.current?.abort();
    patientNavigationSequenceRef.current += 1;
    // In Entra mode the redirect/silent flow completes before any clinical fetch starts.
    // The selected card is only a demo/local hint: with a token, id and UI role are replaced by
    // the identity resolved server-side so an operator cannot unlock admin UI by choosing a card.
    try {
      let accessToken: string | null;
      if (simulatorIdentityId) {
        // Sessione firmata dal server: il token è l'unica credenziale (nessun ruolo dentro).
        const sessionResponse = await fetch(`${API_URL}/auth/simulator/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identityId: simulatorIdentityId }),
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          token?: string;
          error?: string;
          code?: string;
        } | null;
        if (!sessionResponse.ok || !session?.token) {
          if (session?.code === 'simulator_disabled' || session?.code === 'auth_disabled')
            retryAuthStatus();
          setLoginError(session?.error ?? 'Profilo simulato non disponibile');
          return;
        }
        accessToken = session.token;
      } else {
        accessToken = await acquireApiToken();
      }
      const identityHeaders: Record<string, string> = accessToken
        ? { Authorization: `Bearer ${accessToken}` }
        : { 'X-Operator-Id': u.id, 'X-Operator-Role': u.ruolo };
      const identityResponse = await fetch(`${API_URL}/auth/me`, {
        headers: identityHeaders,
      });
      if (!identityResponse.ok) {
        const payload = (await identityResponse.json().catch(() => null)) as {
          error?: string;
          code?: string;
        } | null;
        if (payload?.code === 'auth_disabled') retryAuthStatus();
        setLoginError(payload?.error ?? 'Identità non autorizzata in ClinicOS');
        return;
      }
      const identity = (await identityResponse.json()) as AuthMeResponse;
      setAuthStatus((prev) =>
        prev
          ? {
              ...prev,
              mode: identity.authMode,
              temporaryDemo: identity.temporaryDemo,
            }
          : null,
      );
      const nextAuthz = authzFromIdentity(identity, Boolean(simulatorIdentityId));
      setSessionCapabilities(nextAuthz.capabilities);
      setAuthz(nextAuthz);
      // La shell (admin/operatore) la decide il ruolo risolto dal server.
      const resolvedRole = nextAuthz.uiShell === 'admin' ? 'admin' : 'operatore';
      const resolvedUser: UtenteApp = {
        ...u,
        id: identity.id,
        ruolo: resolvedRole,
        nome: identity.name?.trim() || u.nome,
      };
      setCurrentOperator({
        id: resolvedUser.id,
        role: resolvedUser.ruolo,
        accessToken: accessToken ?? undefined,
      });
      if (tokenRenewalRef.current !== null) window.clearInterval(tokenRenewalRef.current);
      tokenRenewalRef.current = null;
      if (accessToken && !simulatorIdentityId) {
        const epoch = sessionEpochRef.current;
        tokenRenewalRef.current = window.setInterval(() => {
          void renewApiTokenSilently().then((token) => {
            if (token && sessionEpochRef.current === epoch) updateAccessToken(token);
          });
        }, 4 * 60_000);
      }
      setClinicalOverview(null);
      setClinicalOverviewState('loading');
      setUtente(resolvedUser);
      // The mount effect above already parsed a dettaglio-paziente/<id> hash (set before login,
      // since there's no session persistence — every reload hits the role-picker first) and left
      // pendingPazienteRestoreIdRef set for the resolve effect below to pick up once the patients
      // list loads. Read window.location.hash directly here (rather than that ref) so this check
      // never depends on React's effect/commit timing relative to the login click.
      const linkedNavigation = navStateFromHash(window.location.hash, NAV_LABELS);
      if (linkedNavigation?.navKey === 'dettaglio-paziente') return;
      if (
        linkedNavigation &&
        linkedNavigation.navKey !== 'login' &&
        routeMatchesShell(linkedNavigation.navKey, nextAuthz.uiShell) &&
        canNavigate(nextAuthz.capabilities, linkedNavigation.navKey as NavKey)
      ) {
        setNavKey(linkedNavigation.navKey as NavKey);
        return;
      }
      const key: NavKey = resolvedUser.ruolo === 'admin' ? 'admin-dashboard' : 'operator-dashboard';
      window.history.replaceState({ navKey: key }, '', `#/${key}`);
      setNavKey(key);
    } catch {
      setLoginError('Servizio di autenticazione non raggiungibile');
    } finally {
      setLoginPending(false);
    }
  }

  function handleLogout() {
    if (!confirmAssessmentExit()) return;
    if (!confirmConsegneExit()) return;
    // Phase 9: simulatore → sessione revocata lato server; Entra → token e account rimossi dalla
    // cache MSAL locale (la sessione SSO dell'IdP resta: il JWT vale fino alla scadenza).
    if (tokenRenewalRef.current !== null) window.clearInterval(tokenRenewalRef.current);
    tokenRenewalRef.current = null;
    if (isSimulatorSession()) {
      void fetch(`${API_URL}/auth/simulator/logout`, {
        method: 'POST',
        headers: operatorHeaders(),
      }).catch(() => undefined);
    } else {
      void clearEntraSession();
    }
    sessionEpochRef.current += 1;
    consegnaDraftStore.clear();
    assessmentDraftStore.clear();
    appointmentRequestSequenceRef.current += 1;
    therapyRequestSequenceRef.current += 1;
    therapyAbortControllerRef.current?.abort();
    setTherapyAcceptedIdentity(null);
    setTherapyRequestedIdentity(null);
    patientNavigationSequenceRef.current += 1;
    notesRequestSequenceRef.current += 1;
    notesAbortControllerRef.current?.abort();
    consegneRequestSequenceRef.current += 1;
    consegneAbortControllerRef.current?.abort();
    consegneOverviewRequestRef.current += 1;
    consegneOverviewAbortRef.current?.abort();
    clinicalOverviewRequestRef.current += 1;
    clinicalOverviewAbortRef.current?.abort();
    clinicalOverviewAbortRef.current = null;
    camereRequestSequenceRef.current += 1;
    camereAbortControllerRef.current?.abort();
    camereAbortControllerRef.current = null;
    camereLoadStateRef.current = 'idle';
    camereScopeRef.current = null;
    schedulesRequestSequenceRef.current += 1;
    schedulesAbortControllerRef.current?.abort();
    schedulesAbortControllerRef.current = null;
    schedulesLoadStateRef.current = 'idle';
    patientConsegneRequestRef.current += 1;
    patientConsegneAbortRef.current?.abort();
    setUtente(null);
    setAppointmentLoadError(null);
    setTherapyLoadError(null);
    setTherapyLoadMoreError(null);
    setNotesLoadError(null);
    setLoadingNotes(false);
    setNotesUnreadCount(0);
    notesQueryRef.current = { box: 'all', q: '' };
    notesPageInfoRef.current = { hasMore: false, nextCursor: null };
    setNotesPageInfo({ hasMore: false, nextCursor: null });
    setConsegne([]);
    setPatientConsegne([]);
    setPatientConsegneSummary(null);
    setPatientConsegneError(null);
    setLoadingPatientConsegne(false);
    patientConsegnePageInfoRef.current = { hasMore: false, nextCursor: null };
    setPatientConsegnePageInfo({ hasMore: false, nextCursor: null });
    setConsegneOverview(null);
    setConsegneOverviewState('loading');
    setCamereLoadState('idle');
    setCamereLoadError(null);
    setSchedulesLoadState('idle');
    setSchedulesLoadError(null);
    setConsegneLoadError(null);
    setLoadingConsegne(false);
    consegneQueryRef.current = {};
    consegnePageInfoRef.current = { hasMore: false, nextCursor: null };
    setConsegnePageInfo({ hasMore: false, nextCursor: null });
    setLoadingTherapySlots(true);
    setLoadingMoreTherapySlots(false);
    setTherapyPageInfo({
      hasMore: false,
      nextCursor: null,
      loadedTherapies: 0,
      completeness: 'complete',
      summaryExact: true,
    });
    clearLegacyModuleDrafts();
    setCurrentOperator(null);
    setAuthz(null);
    clearCachedGet();
    clearSessionCache();
    loadedAppointmentRangeRef.current = null;
    loadedConsegneKeyRef.current = null;
    loadedNotesKeyRef.current = null;
    loadedTherapyKeyRef.current = null;
    loadedPatientConsegneIdRef.current = null;
    setClinicalOverview(null);
    setClinicalOverviewState('loading');
    setPazienteSelezionato(null);
    pendingPazienteRestoreIdRef.current = null;
    setRestoringPazienteFromHash(false);
    setSearchOpen(false);
    setSearchQuery('');
    setAiOpen(false);
    setAiLoaded(false);
    // Phase 6: the full-screen Assistant never reopens for the next operator.
    setAssistantModeOpen(false);
    setAssistantModeDraft('');
    setToastMsg(null);
    setMobileNavOpen(false);
    setPazientiRicerca('');
    setPazientiFiltroSesso('tutti');
    setPendingModuleTab(undefined);
    setConsegneView({ mode: 'unread', key: 0 });
    setConsegneMode('unread');
    setCartelle([]);
    setAppuntamenti([]);
    setNote([]);
    setConsegne([]);
    setTherapySlots([]);
    setCamere([]);
    operatorDirectoryRequestRef.current += 1;
    operatorDirectoryAbortRef.current?.abort();
    operatorDirectoryAbortRef.current = null;
    operatorDirectoryLoadStateRef.current = 'idle';
    operatorDirectoryQueryRef.current = '';
    operatorDirectoryStatusRef.current = 'all';
    setOperatori([]);
    setOperatorDirectoryLoadState('idle');
    setOperatorDirectoryLoadError(null);
    setOperatorDirectoryRetryCursor(null);
    setOperatorDirectoryPageInfo({ hasMore: false, nextCursor: null });
    setOperatorDirectorySummary(null);
    setSchedules([]);
    window.history.replaceState({}, '', '#/login');
    setNavKey('login');
  }

  // ── Operatori CRUD (API-persisted, Fase 1b) ────────────────────────────────
  // Il backend restituisce righe già nella forma `Operatore` SENZA iniziali/colore:
  // derivati client-side (iniziali da nome+cognome, colore dalla palette per indice).

  type OperatoreApi = Omit<Operatore, 'iniziali' | 'colore'>;

  function decorateOperatore(row: OperatoreApi, index: number, colore?: string): Operatore {
    return {
      ...row,
      iniziali: `${row.nome[0] ?? ''}${row.cognome[0] ?? ''}`.toUpperCase(),
      colore: colore || OPERATOR_COLOR_PALETTE[index % OPERATOR_COLOR_PALETTE.length],
    };
  }

  async function addOperatore(
    op: Omit<Operatore, 'id' | 'pazientiAssegnati' | 'appuntamentiOggi' | 'iniziali'>,
  ) {
    try {
      const res = await fetch(`${API_URL}/operators`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify(op),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast(err?.error ?? "Impossibile creare l'operatore");
        return;
      }
      const created = (await res.json()) as OperatoreApi;
      if (operatorDirectoryQueryRef.current || operatorDirectoryStatusRef.current !== 'all') {
        await loadOperatorDirectory(
          true,
          null,
          operatorDirectoryQueryRef.current,
          operatorDirectoryStatusRef.current,
        );
      } else {
        setOperatori((prev) => [...prev, decorateOperatore(created, prev.length, op.colore)]);
        setOperatorDirectorySummary((previous) =>
          previous
            ? {
                ...previous,
                total: previous.total + 1,
                active: previous.active + (created.stato === 'attivo' ? 1 : 0),
                matching: previous.matching + 1,
                appointmentsToday:
                  previous.appointmentsToday +
                  (created.stato === 'attivo' ? created.appuntamentiOggi : 0),
              }
            : null,
        );
      }
      showToast('Operatore creato');
    } catch {
      showToast("Impossibile creare l'operatore");
    }
  }

  async function updateOperatore(id: string, updates: Partial<Operatore>) {
    const previousOperator = operatori.find((operator) => operator.id === id);
    try {
      const res = await fetch(`${API_URL}/operators/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify(updates),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast(err?.error ?? "Impossibile aggiornare l'operatore");
        return;
      }
      const saved = (await res.json()) as OperatoreApi;
      if (operatorDirectoryQueryRef.current || operatorDirectoryStatusRef.current !== 'all') {
        await loadOperatorDirectory(
          true,
          null,
          operatorDirectoryQueryRef.current,
          operatorDirectoryStatusRef.current,
        );
        showToast('Operatore aggiornato');
        return;
      }
      setOperatori((prev) =>
        prev.map((o, i) =>
          o.id === id ? decorateOperatore(saved, i, updates.colore ?? o.colore) : o,
        ),
      );
      if (previousOperator) {
        const previousContribution =
          previousOperator.stato === 'attivo' ? previousOperator.appuntamentiOggi : 0;
        const savedContribution = saved.stato === 'attivo' ? saved.appuntamentiOggi : 0;
        setOperatorDirectorySummary((previous) =>
          previous
            ? {
                ...previous,
                active:
                  previous.active +
                  (saved.stato === 'attivo' ? 1 : 0) -
                  (previousOperator.stato === 'attivo' ? 1 : 0),
                appointmentsToday:
                  previous.appointmentsToday + savedContribution - previousContribution,
              }
            : null,
        );
      }
      showToast('Operatore aggiornato');
    } catch {
      showToast("Impossibile aggiornare l'operatore");
    }
  }

  function toggleStatoOperatore(id: string) {
    const current = operatori.find((o) => o.id === id);
    if (!current) return;
    void updateOperatore(id, { stato: current.stato === 'attivo' ? 'inattivo' : 'attivo' });
  }

  // ── Consegne CRUD ───────────────────────────────────────────────────────────

  // ── Consegne CRUD (API-persisted) ─────────────────────────────────────────

  function refreshConsegnaViews(savedPatientId?: string) {
    window.dispatchEvent(new Event(DIARY_READING_CHANGED_EVENT));
    const scope = consegnaViewScopeRef.current;
    void loadConsegneOverview();
    if (scope.navKey === 'consegne' && scope.mode === 'feed')
      void loadConsegne(consegneQueryRef.current);
    if (scope.patientId && canRefreshPatientConsegne(scope, savedPatientId ?? scope.patientId))
      void loadPatientConsegne(scope.patientId);
  }

  // A handover acknowledged through the diary must refresh the same shell badges.
  useEffect(() => {
    if (!utente) return;
    const onDiaryAck = (event: Event) => {
      const patientId = (event as CustomEvent<{ patientId?: string }>).detail?.patientId;
      void loadConsegneOverview();
      void loadClinicalOverview();
      const scope = consegnaViewScopeRef.current;
      if (scope.navKey === 'consegne' && scope.mode === 'feed')
        void loadConsegne(consegneQueryRef.current);
      if (
        scope.patientId &&
        patientId === scope.patientId &&
        canRefreshPatientConsegne(scope, patientId)
      )
        void loadPatientConsegne(patientId);
    };
    window.addEventListener(URGENCY_ACKNOWLEDGED_EVENT, onDiaryAck);
    return () => window.removeEventListener(URGENCY_ACKNOWLEDGED_EVENT, onDiaryAck);
  }, [utente, loadConsegneOverview, loadClinicalOverview, loadConsegne, loadPatientConsegne]);

  async function addConsegna(c: ConsegnaCreateRequest): Promise<ConsegnaCreateResult> {
    const sessionEpoch = sessionEpochRef.current;
    const result = await createConsegna(API_URL, c, { headers: operatorHeaders() });
    if (sessionEpoch !== sessionEpochRef.current)
      return {
        kind: 'failed',
        code: 'session_changed',
        uncertain: true,
        message: 'Sessione cambiata. Esito non disponibile in questa sessione.',
      };
    if (result.kind === 'saved') {
      refreshConsegnaViews(c.pazienteId);
      showToast(`Consegna salvata per ${result.record.pazienteNome}`);
    }
    return result;
  }

  async function updateConsegna(id: string, patch: Partial<Consegna>): Promise<boolean> {
    const sessionEpoch = sessionEpochRef.current;
    const allowedPatch = {
      ...(patch.priorita !== undefined ? { priorita: patch.priorita } : {}),
      // UX2 W8: the legacy stato is never sent by the UX.
      ...(patch.tipo !== undefined ? { tipo: patch.tipo } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.scadenza !== undefined ? { scadenza: patch.scadenza } : {}),
      ...(patch.oraScadenza !== undefined ? { oraScadenza: patch.oraScadenza || null } : {}),
      ...(patch.operatoreAssegnatoId !== undefined
        ? { operatoreAssegnatoId: patch.operatoreAssegnatoId }
        : {}),
    };
    try {
      const res = await fetch(`${API_URL}/consegne/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify(allowedPatch),
      });
      if (!res.ok) {
        showToast('Impossibile salvare la consegna');
        return false;
      }
      await res.json();
      if (sessionEpoch !== sessionEpochRef.current) return false;
      refreshConsegnaViews();
      showToast('Consegna aggiornata');
      return true;
    } catch {
      showToast('Impossibile salvare la consegna');
      return false;
    }
  }

  // UX2 W8: «Ho capito» su una consegna urgente — il primo non-autore la prende in carico per
  // tutti; contatori, Turno e notifiche si riallineano subito.
  async function acknowledgeConsegna(id: string): Promise<boolean> {
    const sessionEpoch = sessionEpochRef.current;
    try {
      await postUrgencyAck(`${API_URL}/consegne/${encodeURIComponent(id)}/ack`, operatorHeaders());
      if (sessionEpoch !== sessionEpochRef.current) return false;
      refreshConsegnaViews();
      void loadClinicalOverview();
      showToast('Lettura confermata');
      return true;
    } catch (error) {
      showToast(
        error instanceof Error && error.message
          ? error.message
          : 'Conferma di lettura non registrata',
      );
      return false;
    }
  }

  async function deleteConsegna(id: string): Promise<void> {
    const sessionEpoch = sessionEpochRef.current;
    try {
      const res = await fetch(`${API_URL}/consegne/${id}`, {
        method: 'DELETE',
        headers: operatorHeaders(),
      });
      if (!res.ok) {
        showToast('Impossibile eliminare la consegna');
        return;
      }
      if (sessionEpoch === sessionEpochRef.current) refreshConsegnaViews();
    } catch {
      showToast('Impossibile eliminare la consegna');
    }
  }

  // ── Appuntamenti CRUD (API-persisted — SPEC-015 US4) ───────────────────────

  /** POST /appointments; ritorna il messaggio di errore (mostrato nel form) o null se salvato. */
  async function addAppuntamento(apt: Omit<Appuntamento, 'id'>): Promise<string | null> {
    if (!apt.pazienteId) return 'Seleziona un paziente per l’appuntamento.';
    try {
      const res = await fetch(`${API_URL}/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({
          patientId: apt.pazienteId,
          operatorId: apt.operatoreId,
          operatorName: apt.operatoreNome,
          data: apt.data,
          ora: apt.ora,
          durata: apt.durata,
          tipologia: apt.tipoIntervento,
          note: apt.note,
          stato: apt.stato,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { kind?: string; message?: string };
      } & Record<string, unknown>;
      if (res.status === 409)
        return body.error?.message ?? 'Slot già occupato: scegli un altro orario.';
      if (!res.ok)
        return (
          capabilityDeniedMessage(res.status, body) ??
          body.error?.message ??
          'Impossibile salvare l’appuntamento.'
        );
      setAppuntamenti((prev) => [...prev, mapAppointmentDTO(body)]);
      showToast('Appuntamento salvato');
      return null;
    } catch {
      return 'Errore di rete: appuntamento non salvato.';
    }
  }

  /** PATCH /appointments/:id; stessa convenzione di addAppuntamento: messaggio d'errore o null. */
  async function updateAppuntamento(
    id: string,
    apt: Omit<Appuntamento, 'id'>,
  ): Promise<string | null> {
    try {
      const res = await fetch(`${API_URL}/appointments/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({
          operatorId: apt.operatoreId,
          data: apt.data,
          ora: apt.ora,
          durata: apt.durata,
          tipologia: apt.tipoIntervento,
          note: apt.note,
          stato: apt.stato,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { kind?: string; message?: string };
      } & Record<string, unknown>;
      if (res.status === 409)
        return body.error?.message ?? 'Slot gia occupato: scegli un altro orario.';
      if (!res.ok)
        return (
          capabilityDeniedMessage(res.status, body) ??
          body.error?.message ??
          'Impossibile aggiornare l’appuntamento.'
        );
      const updated = mapAppointmentDTO(body);
      setAppuntamenti((prev) => prev.map((a) => (a.id === id ? updated : a)));
      showToast('Appuntamento aggiornato');
      return null;
    } catch {
      return 'Errore di rete: appuntamento non aggiornato.';
    }
  }

  /** DELETE /appointments/:id con rollback della lista se il server rifiuta. */
  async function deleteAppuntamento(id: string): Promise<void> {
    const snapshot = appuntamenti;
    setAppuntamenti((prev) => prev.filter((a) => a.id !== id));
    try {
      const res = await fetch(`${API_URL}/appointments/${id}`, {
        method: 'DELETE',
        headers: operatorHeaders(),
      });
      if (!res.ok) {
        setAppuntamenti(snapshot);
        showToast('Impossibile eliminare l’appuntamento');
        return;
      }
      showToast('Appuntamento eliminato');
    } catch {
      setAppuntamenti(snapshot);
      showToast('Impossibile eliminare l’appuntamento');
    }
  }

  // ── Camere CRUD ─────────────────────────────────────────────────────────────

  // Room CRUD now handled by RoomsManagement component directly via API

  // ── Schedules ───────────────────────────────────────────────────────────────

  // #285: persistiti su DB (upsert per operatore); lo stato locale segue la risposta del server.
  async function saveSchedule(s: ScheduleOperatore) {
    const mutationEpoch = sessionEpochRef.current;
    try {
      const res = await fetch(`${API_URL}/operators/${s.operatoreId}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({ turni: s.turni, note: s.note }),
      });
      if (!res.ok) {
        if (mutationEpoch === sessionEpochRef.current) {
          showToast('Impossibile salvare gli orari');
        }
        return;
      }
      const saved = (await res.json()) as ScheduleOperatore;
      if (mutationEpoch !== sessionEpochRef.current) return;
      setSchedules((prev) => {
        const idx = prev.findIndex((x) => x.operatoreId === saved.operatoreId);
        if (idx >= 0) return prev.map((x, i) => (i === idx ? saved : x));
        return [...prev, saved];
      });
      schedulesLoadStateRef.current = 'ready';
      setSchedulesLoadState('ready');
      setSchedulesLoadError(null);
      showToast('Orari salvati');
    } catch {
      if (mutationEpoch === sessionEpochRef.current) {
        showToast('Impossibile salvare gli orari');
      }
    }
  }

  // ── Cartella CRUD (API-persisted) ─────────────────────────────────────────

  function getCartella(pazienteId: string): CartellaPaziente {
    return cartelle.find((c) => c.pazienteId === pazienteId) ?? createDefaultCartella(pazienteId);
  }

  type CartellaRead = { patientId: string; data: CartellaPaziente | null } | null;
  async function readCartella(pazienteId: string): Promise<CartellaRead> {
    const res = await fetch(`${API_URL}/patients/${pazienteId}/cartella`, {
      headers: operatorHeaders(),
    });
    return res.ok ? ((await res.json()) as CartellaRead) : null;
  }

  // Cartelle richieste in anticipo (hover/focus su una riga della lista) e non ancora arrivate:
  // evita richieste doppie mentre il puntatore si muove sull'elenco, e il clic che apre il
  // paziente riusa la lettura già in corso invece di ripeterla.
  const cartellaPrefetchRef = useRef(new Map<string, Promise<CartellaRead>>());
  function prefetchCartella(p: Paziente): void {
    if (cartelle.some((c) => c.pazienteId === p.id) || cartellaPrefetchRef.current.has(p.id))
      return;
    const pending = readCartella(p.id);
    cartellaPrefetchRef.current.set(p.id, pending);
    void loadCartella(p.id, { silent: true, pending }).finally(() => {
      cartellaPrefetchRef.current.delete(p.id);
    });
  }

  async function loadCartella(
    pazienteId: string,
    options: { silent?: boolean; pending?: Promise<CartellaRead> } = {},
  ): Promise<void> {
    const sessionEpoch = patientNavigationSequenceRef.current;
    try {
      const json = await (options.pending ?? readCartella(pazienteId));
      if (!json) return;
      if (sessionEpoch !== patientNavigationSequenceRef.current) return;
      if (json.data) {
        setCartelle((prev) => {
          const idx = prev.findIndex((c) => c.pazienteId === pazienteId);
          const base = createDefaultCartella(pazienteId);
          const baseRec = base as unknown as Record<string, unknown>;
          const merged = { ...base, ...json.data, pazienteId } as unknown as Record<
            string,
            unknown
          >;
          // Defensive: a clinical-list field stored as a non-array (e.g. an object written by an
          // older import) must never reach the UI — coerce it back to the default array so
          // `.filter`/`.map` never crash the patient record.
          for (const k of Object.keys(baseRec)) {
            if (Array.isArray(baseRec[k]) && !Array.isArray(merged[k])) merged[k] = baseRec[k];
          }
          const safe = merged as unknown as CartellaPaziente;
          if (idx >= 0) return prev.map((c, i) => (i === idx ? safe : c));
          return [...prev, safe];
        });
      }
    } catch {
      if (!options.silent && sessionEpoch === patientNavigationSequenceRef.current) {
        showToast('Impossibile caricare la cartella clinica');
      }
    }
  }

  async function updateTemporaryPsExit(
    patientId: string,
    command: TemporaryPsExitCommand,
  ): Promise<CartellaPaziente> {
    const epoch = sessionEpochRef.current;
    const initial =
      cartelle.find((record) => record.pazienteId === patientId) ??
      createDefaultCartella(patientId);
    const confirmed = await cartellaWrites.current.enqueueMutation(
      `${epoch}:${patientId}`,
      initial,
      async () => {
        if (epoch !== sessionEpochRef.current)
          throw new Error('Sessione cambiata. Riapri la cartella.');
        const result = await saveTemporaryPsExit(patientId, command);
        if (epoch !== sessionEpochRef.current)
          throw new Error('Sessione cambiata. Riapri la cartella.');
        return { ...createDefaultCartella(patientId), ...result };
      },
    );
    if (epoch !== sessionEpochRef.current)
      throw new Error('Sessione cambiata. Riapri la cartella.');
    setCartelle((previous) => {
      if (epoch !== sessionEpochRef.current) return previous;
      return previous.some((record) => record.pazienteId === patientId)
        ? previous.map((record) => (record.pazienteId === patientId ? confirmed : record))
        : [...previous, confirmed];
    });
    invalidateCachedGet(`${API_URL}/therapy-slots`);
    void loadTherapySlots(therapyDateRef.current);
    window.dispatchEvent(new CustomEvent(TEMPORARY_PS_EXIT_CHANGED, { detail: { patientId } }));
    return confirmed;
  }

  // Dimissione: una sola operazione del server (stato «dimesso» + posto letto liberato). Passa
  // dalla stessa coda dei salvataggi della cartella, così un salvataggio in corso non la sovrascrive
  // con una copia precedente, e in memoria entra solo la cartella confermata dal server.
  async function runDischargeCommand(
    patientId: string,
    action: 'discharge' | 'undo',
  ): Promise<DischargeOutcome> {
    const epoch = sessionEpochRef.current;
    const initial =
      cartelle.find((record) => record.pazienteId === patientId) ??
      createDefaultCartella(patientId);
    const failed =
      action === 'discharge'
        ? 'Paziente non dimesso: operazione non riuscita. Riprova.'
        : 'Dimissione non annullata: operazione non riuscita. Riprova.';
    let outcome: DischargeOutcome = { ok: false, message: failed };
    try {
      const confirmed = await cartellaWrites.current.enqueueMutation(
        `${epoch}:${patientId}`,
        initial,
        async () => {
          if (epoch !== sessionEpochRef.current) throw new Error('session');
          const response = await fetch(
            `${API_URL}/patients/${patientId}/discharge${action === 'undo' ? '/undo' : ''}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
              body: JSON.stringify({ confirmed: true }),
            },
          );
          const payload = await response.json().catch(() => null);
          if (!response.ok) {
            const denied = capabilityDeniedMessage(response.status, payload);
            if (denied) outcome = { ok: false, message: `${failed.split(':')[0]}. ${denied}.` };
            throw new Error('refused');
          }
          const parsed = parseDischargeResponse(patientId, payload, action);
          if (!parsed || epoch !== sessionEpochRef.current) throw new Error('unverified');
          outcome = { ok: true, freedBeds: parsed.freedBeds };
          return {
            ...createDefaultCartella(patientId),
            ...parsed.data,
            pazienteId: patientId,
          } as CartellaPaziente;
        },
      );
      setCartelle((previous) => {
        if (epoch !== sessionEpochRef.current) return previous;
        return previous.some((record) => record.pazienteId === patientId)
          ? previous.map((record) => (record.pazienteId === patientId ? confirmed : record))
          : [...previous, confirmed];
      });
      if (action === 'discharge') {
        // L'intestazione della cartella legge il posto letto anche dal paziente in elenco: senza
        // questo resterebbe scritto il letto appena liberato fino al prossimo caricamento.
        setPazienteSelezionato((current) =>
          current?.id === patientId
            ? {
                ...current,
                location: {
                  status: 'unassigned',
                  source: null,
                  room: null,
                  bed: null,
                  asOf: facilityLocalDate(),
                },
              }
            : current,
        );
        void loadCamere(true, patientId);
      }
      // Conteggi di presenti e dimessi nelle panoramiche.
      void loadClinicalOverview();
    } catch {
      /* outcome already says why */
    }
    return outcome;
  }

  async function updateCartella(
    pazienteId: string,
    updates: Partial<CartellaPaziente>,
    options?: { optimistic?: boolean },
  ): Promise<boolean> {
    const documentSaveEpoch = sessionEpochRef.current;
    const existing =
      cartelle.find((c) => c.pazienteId === pazienteId) ?? createDefaultCartella(pazienteId);
    const updated = mergeCartellaPatch(existing, existing, updates);
    let saveError = 'Impossibile salvare i dati';

    // Optimistic update
    const applyUpdate = () =>
      setCartelle((prev) => {
        if (documentSaveEpoch !== sessionEpochRef.current) return prev;
        const idx = prev.findIndex((c) => c.pazienteId === pazienteId);
        return idx >= 0
          ? prev.map((c, i) => (i === idx ? mergeCartellaPatch(c, existing, updates) : c))
          : [...prev, updated];
      });
    if (options?.optimistic !== false) applyUpdate();

    // Persist to backend; return success so callers (e.g. inline edit) can react to failure.
    const headers = { 'Content-Type': 'application/json', ...operatorHeaders() };
    try {
      const ok = await cartellaWrites.current.enqueue(
        `${documentSaveEpoch}:${pazienteId}`,
        existing,
        updates,
        async (snapshot) => {
          if (documentSaveEpoch !== sessionEpochRef.current) return false;
          const data = cartellaWriteData(snapshot);
          const response = await fetch(`${API_URL}/patients/${pazienteId}/cartella`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({ data }),
          });
          if (!response.ok) {
            const failure = await response.json().catch(() => null);
            if (failure?.code === 'tinetti_legacy_read_only')
              saveError =
                'Lo storico Tinetti è di sola lettura. I campi inseriti sono conservati; ricarica lo storico prima di riprovare.';
          }
          if (!response.ok || documentSaveEpoch !== sessionEpochRef.current) return false;
          const verified = await response.json().catch(() => null);
          if (documentSaveEpoch !== sessionEpochRef.current) return false;
          if (
            verified?.patientId !== pazienteId ||
            !verified.data ||
            typeof verified.data !== 'object' ||
            Array.isArray(verified.data)
          )
            return false;
          const confirmed = {
            ...createDefaultCartella(pazienteId),
            ...verified.data,
            pazienteId,
          } as CartellaPaziente;
          setCartelle((previous) => {
            if (documentSaveEpoch !== sessionEpochRef.current) return previous;
            return previous.some((record) => record.pazienteId === pazienteId)
              ? previous.map((record) => (record.pazienteId === pazienteId ? confirmed : record))
              : [...previous, confirmed];
          });
          return confirmed;
        },
        mergeCartellaPatch,
      );
      if (documentSaveEpoch !== sessionEpochRef.current) return false;
      if (ok) {
        showToast('Dati salvati correttamente');
        return true;
      }
      showToast(saveError);
      return false;
    } catch {
      if (documentSaveEpoch !== sessionEpochRef.current) return false;
      showToast('Impossibile salvare i dati');
      return false;
    }
  }

  // ── Issue #128: sincronizza l'assegnazione camera reale (letti/PatientRoomAssignment) ──
  // La cartella (JSON) conserva solo cameraNumero/lettoNumero visuali: l'occupazione
  // vera vive nelle assegnazioni letto. Senza questa sync la camera restava "libera".
  async function syncCameraAssignment(
    pazienteId: string,
    cameraNumero?: string,
    bedId?: string,
  ): Promise<{ ok: boolean; lettoLabel?: string }> {
    try {
      const today = facilityLocalDate();
      const assignRes = await fetch(
        `${API_URL}/patients/${pazienteId}/room-assignments?scope=active`,
        {
          headers: operatorHeaders(),
        },
      );
      const assignments: Array<{ id: string; bedId: string; endDate: string | null }> = assignRes.ok
        ? await assignRes.json()
        : [];
      if (!assignRes.ok) {
        showToast('Impossibile verificare l’assegnazione attuale');
        return { ok: false };
      }
      const active = assignments.find((a) => a.endDate === null || a.endDate >= today);

      // Camera rimossa → chiudi l'assegnazione attiva
      if (!cameraNumero) {
        if (active) {
          const closeRes = await fetch(
            `${API_URL}/patients/${pazienteId}/room-assignments/${active.id}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
              body: JSON.stringify({ endDate: today }),
            },
          );
          // Una chiusura rifiutata (es. ruolo senza permesso) non è una chiusura riuscita: il letto
          // resta occupato e chi ha chiesto l'operazione deve saperlo.
          if (!closeRes.ok) {
            const failure = await closeRes.json().catch(() => null);
            showToast(
              capabilityDeniedMessage(closeRes.status, failure) ??
                'Posto letto non liberato. Riprova.',
            );
            return { ok: false };
          }
          void loadCamere(true, pazienteId);
        }
        return { ok: true };
      }

      // The patient detail owns a scoped room snapshot that exposes availability without
      // revealing the identities assigned to other beds.
      const room = camere.find((candidate) => candidate.numero === cameraNumero);
      if (!room) {
        showToast(`Camera ${cameraNumero} non trovata`);
        return { ok: false };
      }

      const isFree = (bed: Camera['letti'][number]) =>
        bed.stato !== 'manutenzione' && (bed.stato === 'libero' || bed.pazienteId === pazienteId);
      if (!bedId) {
        showToast('Seleziona un letto per completare l’assegnazione');
        return { ok: false };
      }
      const bed = room.letti.find((candidate) => candidate.id === bedId);
      if (bed && !isFree(bed)) {
        showToast(`Il letto selezionato nella camera ${cameraNumero} non è più disponibile`);
        return { ok: false };
      }
      if (!bed) {
        showToast('Il letto selezionato non appartiene alla camera indicata');
        return { ok: false };
      }

      if (active && active.bedId === bed.id) {
        return {
          ok: true,
          lettoLabel: bed.label ?? 'ABCDEFGH'[bed.numero - 1] ?? String(bed.numero),
        };
      }

      const assignmentUrl = active
        ? `${API_URL}/patients/${pazienteId}/room-assignments/${active.id}`
        : `${API_URL}/patients/${pazienteId}/room-assignments`;
      const res = await fetch(assignmentUrl, {
        method: active ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify(active ? { bedId: bed.id } : { bedId: bed.id, startDate: today }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast(err?.error ?? 'Impossibile assegnare la camera');
        if (res.status === 409) void loadCamere(true, pazienteId);
        return { ok: false };
      }
      void loadCamere(true, pazienteId);
      return {
        ok: true,
        lettoLabel: bed.label ?? 'ABCDEFGH'[bed.numero - 1] ?? String(bed.numero),
      };
    } catch {
      showToast('Impossibile assegnare la camera');
      return { ok: false };
    }
  }

  async function updatePaziente(
    id: string,
    updates: Partial<Pick<Paziente, 'email' | 'phone' | 'codiceFiscale' | 'dateOfBirth'>>,
  ): Promise<boolean> {
    try {
      const res = await fetch(`${API_URL}/patients/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify(updates),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        showToast(body?.error ?? 'Impossibile aggiornare il paziente');
        return false;
      }
      const updated = (await res.json()) as Paziente;
      setPazienteSelezionato((current) =>
        current?.id === id ? { ...current, ...updated } : current,
      );
      showToast('Dati paziente aggiornati');
      return true;
    } catch {
      showToast('Impossibile aggiornare il paziente');
      return false;
    }
  }

  // ── Navigate to patient by name ─────────────────────────────────────────────

  async function goToPazienteByNome(nome: string, patientId?: string, tab?: PatientLanding) {
    if (patientId) {
      await selectPazienteById(patientId, tab);
      return;
    }
    if (!nome) return;
    const request = ++patientNavigationSequenceRef.current;
    const restore = restoreSequenceRef.current;
    const normalizeName = (value: string) =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('it-IT')
        .replace(/[,\s]+/g, ' ')
        .trim();
    const q = normalizeName(nome);
    try {
      const page = await fetchPatientPage(
        API_URL,
        { q: nome, limit: 25 },
        {
          headers: operatorHeaders(),
        },
      );
      const exact = page.items.filter((patient) => {
        const firstLast = normalizeName(`${patient.firstName} ${patient.lastName}`);
        const lastFirst = normalizeName(`${patient.lastName} ${patient.firstName}`);
        return q === firstLast || q === lastFirst;
      });
      if (
        request !== patientNavigationSequenceRef.current ||
        restore !== restoreSequenceRef.current
      )
        return;
      if (exact.length === 1 && !page.hasMore) selectPaziente(exact[0], tab);
      else if (page.hasMore) showToast('Ricerca non univoca: usa il codice fiscale del paziente');
      else if (exact.length > 1)
        showToast('Più pazienti hanno questo nome: usa la ricerca per codice fiscale');
      else showToast('Paziente non trovato');
    } catch {
      if (
        request === patientNavigationSequenceRef.current &&
        restore === restoreSequenceRef.current
      ) {
        showToast('Ricerca paziente non disponibile');
      }
    }
  }

  // ── Note CRUD ───────────────────────────────────────────────────────────────

  // ── Note / Messaggi CRUD (API-persisted) ──────────────────────────────────

  async function addNota(n: NewNotaInput): Promise<boolean> {
    try {
      const res = await fetch(`${API_URL}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({
          destinatarioId: n.destinatarioId,
          pazienteId: n.pazienteId ?? null,
          priorita: n.priorita,
          messaggio: n.messaggio,
        }),
      });
      if (!res.ok) {
        showToast('Impossibile inviare la nota');
        return false;
      }
      await res.json();
      await loadNotes(notesQueryRef.current);
      showToast('Nota inviata');
      return true;
    } catch {
      showToast('Impossibile inviare la nota');
      return false;
    }
  }

  async function updateNota(id: string, patch: Partial<Nota>): Promise<boolean> {
    const snapshot = note;
    const mutationSession = sessionEpochRef.current;
    const mutationQuery = notesQueryRef.current;
    const mutationRequest = notesRequestSequenceRef.current;
    setNote((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
    try {
      const res = await fetch(`${API_URL}/notes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...operatorHeaders() },
        body: JSON.stringify({
          ...(patch.destinatarioId !== undefined ? { destinatarioId: patch.destinatarioId } : {}),
          ...(patch.pazienteId !== undefined ? { pazienteId: patch.pazienteId ?? null } : {}),
          ...(patch.priorita !== undefined ? { priorita: patch.priorita } : {}),
          ...(patch.messaggio !== undefined ? { messaggio: patch.messaggio } : {}),
          ...(patch.stato !== undefined ? { stato: patch.stato } : {}),
        }),
      });
      if (mutationSession !== sessionEpochRef.current) return false;
      if (!res.ok) {
        if (
          mutationQuery === notesQueryRef.current &&
          mutationRequest === notesRequestSequenceRef.current
        ) {
          setNote(snapshot);
        } else {
          void loadNotes(notesQueryRef.current);
        }
        showToast('Impossibile salvare la nota');
        return false;
      }
      const updated = (await res.json()) as Nota;
      setNote((prev) =>
        prev.map((n) =>
          n.id === id
            ? {
                ...updated,
                pazienteId: updated.pazienteId ?? undefined,
                pazienteNome: updated.pazienteNome ?? undefined,
              }
            : n,
        ),
      );
      await loadNotes(notesQueryRef.current);
      return true;
    } catch {
      if (mutationSession !== sessionEpochRef.current) return false;
      if (
        mutationQuery === notesQueryRef.current &&
        mutationRequest === notesRequestSequenceRef.current
      ) {
        setNote(snapshot);
      } else {
        void loadNotes(notesQueryRef.current);
      }
      showToast('Impossibile salvare la nota');
      return false;
    }
  }

  function updateNotaStato(id: string, stato: StatoNota): Promise<boolean> {
    return updateNota(id, { stato });
  }

  // ── Therapy CRUD (API-persisted with optimistic update) ─────────────────────

  async function confirmTherapy(info: TherapyActionInfo) {
    const epoch = sessionCacheEpoch();
    try {
      const result = await recordAdministration(info, { kind: 'administered' });
      if (epoch !== sessionCacheEpoch()) return;

      // Il motivo del server distingue «già erogata» da «non prevista per questo slot» (entrambi 409).
      showToast(result.ok ? 'Somministrazione confermata' : result.message);
      loadTherapySlots(info.date);
    } catch {
      showToast('Errore di rete');
      loadTherapySlots(info.date);
    } finally {
      invalidateCachedGet(`${API_URL}/therapy-slots`);
    }
  }

  async function notAdministeredTherapy(
    info: TherapyActionInfo,
    motivo: MotivoNonErogazione,
    noteText: string,
  ) {
    const epoch = sessionCacheEpoch();
    try {
      const result = await recordAdministration(info, {
        kind: 'not_administered',
        motivo,
        note: noteText,
      });
      if (epoch !== sessionCacheEpoch()) return;

      showToast(result.ok ? 'Non somministrazione registrata' : result.message);
      loadTherapySlots(info.date);
    } catch {
      showToast('Errore di rete');
      loadTherapySlots(info.date);
    } finally {
      invalidateCachedGet(`${API_URL}/therapy-slots`);
    }
  }

  // ── Search ──────────────────────────────────────────────────────────────────

  const globalPatientSearch = usePatientDirectorySearch(searchQuery, {
    enabled: searchOpen,
    limit: 6,
  });
  const searchResults = globalPatientSearch.results;

  const utenteId = utente?.id ?? '';
  const isAdmin = utente?.ruolo === 'admin';
  // Capability della sessione: la GUI nasconde/disabilita, il backend applica la policy.
  const capabilities = authz?.capabilities ?? null;
  const agendaVerificationFeed: AgendaTherapyVerificationFeed = {
    groups: therapySlots.filter(
      (group): group is TherapyVerificationGroup => group.kind === 'verification',
    ),
    accepted: therapyAcceptedIdentity,
    requested: therapyRequestedIdentity,
    scopeKey: therapyScopeKey,
    allowed: can(capabilities, 'administration.list_slots'),
    loading: loadingTherapySlots,
    error: therapyLoadError,
    pageInfo: therapyPageInfo,
    loadingMore: loadingMoreTherapySlots,
    loadMoreError: therapyLoadMoreError,
    onLoad: loadTherapySlots,
    onLoadMore: loadMoreTherapySlots,
  };
  const canAdministerTherapy =
    can(capabilities, 'administration.confirm') &&
    can(capabilities, 'administration.record_not_administered');

  // ── Login gate ──────────────────────────────────────────────────────────────

  if (!utente)
    return (
      <Login
        availability={authAvailability(authCheck, authStatus)}
        authMode={authStatus?.mode ?? null}
        onRetryAuth={retryAuthStatus}
        onLogin={handleLogin}
        demoMode={authStatus?.temporaryDemo === true}
        loading={loginPending}
        error={loginError}
        simulator={authStatus?.simulator === true}
        onSimulatorLogin={handleSimulatorLogin}
      />
    );

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <RosterOrderContext.Provider value={rosterOrder}>
      <div
        className={`app-shell${mobileNavOpen ? ' app-shell--nav-open' : ''}${clinicalWorkspace ? ' app-shell--clinical-workspace' : ''}`}
      >
        {clinicalWorkspace && (
          <a
            className="ds-btn ds-btn--primary clinical-skip-link"
            href="#clinical-content"
            onClick={(event) => {
              event.preventDefault();
              clinicalContent.current?.focus();
            }}
          >
            Vai al contenuto
          </a>
        )}
        {/* Scrim per il drawer di navigazione mobile (≤1023px) */}
        {mobileNavOpen && (
          <div
            className="mobile-nav-scrim"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        )}
        {toastMsg && (
          <div className="app-toast app-toast--success" role="status">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>{toastMsg}</span>
            <button
              className="app-toast__close"
              onClick={() => setToastMsg(null)}
              aria-label="Chiudi"
            >
              ×
            </button>
          </div>
        )}

        {/* Teams-style sidebar */}
        <TeamsLikeSidebar
          activeKey={navKey}
          utente={utente}
          onNavigate={(k) => navigate(k)}
          unreadDiaryNotes={unreadDiaryNotes}
          assistantOpen={aiVisible}
          capabilities={authz?.capabilities ?? null}
        />

        {/* Main */}
        <div className="main-area-clean">
          {authStatus?.temporaryDemo && (
            <div className="demo-mode-chip" role="status">
              <strong>DEMO</strong>
              <span>Solo dati sintetici · azioni persistenti</span>
            </div>
          )}
          {/* Compact Topbar */}
          <div className="compact-topbar">
            <button
              type="button"
              className="topbar-hamburger"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label={mobileNavOpen ? 'Chiudi menu' : 'Apri menu'}
              aria-expanded={mobileNavOpen}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            {backLabel && (
              <button
                type="button"
                className="topbar-back"
                onClick={() => goBack()}
                aria-label={`Indietro: ${backLabel}`}
                title={`Torna a ${backLabel} (Alt+←)`}
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
            )}
            <div className="topbar-title" ref={setTopbarTitleSlot} />
            <ShiftClock />
            <div className="topbar-right">
              {utente && (
                <button
                  type="button"
                  className="topbar-search topbar-assistant"
                  onClick={() => setAssistantModeOpen(true)}
                  title="Milo · assistente clinico AI (schermo intero)"
                  aria-label="Apri Milo, assistente clinico AI, a schermo intero"
                  data-testid="assistant-entry"
                >
                  <IcoAI />
                  <span className="topbar-assistant__label">Milo</span>
                  {/* Milo fase 5: promemoria e novità visibili senza aprire il pannello. */}
                  <AssistantEntryBadge refreshKey={assistantModeOpen} />
                </button>
              )}
              <button
                type="button"
                className="topbar-search"
                onClick={() => setSearchOpen(true)}
                title="Cerca paziente (Ctrl+K)"
                aria-label="Cerca paziente, camera, codice fiscale"
              >
                <IcoSearch />
              </button>
              {utente && (
                <>
                  {utente.reparto && (
                    <span className="topbar-status">
                      <span className="topbar-status__dot" aria-hidden="true" />
                      {utente.reparto}
                    </span>
                  )}
                  {authz?.simulator && (
                    <span className="badge badge--amber" title="Simulatore ruoli — solo sviluppo">
                      Simulatore
                    </span>
                  )}
                  <UserMenu
                    utente={utente}
                    onLogout={handleLogout}
                    roleLabel={authz?.roleLabel}
                    simulator={authz?.simulator === true}
                  />
                </>
              )}
            </div>
          </div>

          {/* Search overlay */}
          {searchOpen && (
            <div className="search-overlay" onClick={() => setSearchOpen(false)}>
              <div className="search-modal" onClick={(e) => e.stopPropagation()}>
                <div className="search-modal__input-wrap">
                  <IcoSearch />
                  <input
                    ref={searchRef}
                    className="search-modal__input"
                    type="search"
                    placeholder="Cerca paziente per nome o codice fiscale…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    maxLength={80}
                  />
                  <button className="icon-btn" onClick={() => setSearchOpen(false)}>
                    <IcoX />
                  </button>
                </div>
                {searchResults.length > 0 && (
                  <ul className="search-modal__results">
                    {searchResults.map((p) => (
                      <li key={p.id}>
                        <button
                          className="search-modal__result-item"
                          onClick={() => {
                            selectPaziente(p);
                            setSearchOpen(false);
                            setSearchQuery('');
                          }}
                        >
                          <span
                            className="op-avatar-sm"
                            style={{ width: 32, height: 32, fontSize: 12 }}
                            aria-hidden="true"
                          >
                            {p.firstName[0]}
                            {p.lastName[0]}
                          </span>
                          <div>
                            <span className="search-result__name">
                              {p.lastName}, {p.firstName}
                            </span>
                            <span className="search-result__cf">
                              {p.codiceFiscale ?? 'Codice fiscale non disponibile'}
                            </span>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {globalPatientSearch.loading && (
                  <p className="search-modal__empty" role="status">
                    Ricerca in corso…
                  </p>
                )}
                {globalPatientSearch.error && (
                  <p className="search-modal__empty" role="alert">
                    {globalPatientSearch.error}
                  </p>
                )}
                {searchQuery.trim().length > 1 &&
                  !globalPatientSearch.loading &&
                  !globalPatientSearch.error &&
                  searchResults.length === 0 && (
                    <p className="search-modal__empty">Nessun paziente trovato.</p>
                  )}
              </div>
            </div>
          )}

          {/* Page content */}
          <main
            className="page-content content-panel"
            id={clinicalWorkspace ? 'clinical-content' : undefined}
            tabIndex={clinicalWorkspace ? -1 : undefined}
            ref={clinicalContent}
          >
            <WidgetGroup
              key={`${navKey}:${pazienteSelezionato?.id ?? ''}`}
              controls={navKey !== 'dettaglio-paziente' && navKey !== 'operator-dashboard'}
            >
              <TopbarTitleSlot.Provider value={topbarTitleSlot}>
                <LazyLoadBoundary>
                  <Suspense fallback={<PageLoading />}>
                    {needsOperatorDirectory &&
                    operatori.length === 0 &&
                    (operatorDirectoryLoadState === 'idle' ||
                      operatorDirectoryLoadState === 'loading') ? (
                      <PageLoading />
                    ) : needsOperatorDirectory &&
                      operatori.length === 0 &&
                      operatorDirectoryLoadState === 'error' ? (
                      <div className="load-error-state" role="alert">
                        <p>{operatorDirectoryLoadError}</p>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => void loadOperatorDirectory(true)}
                        >
                          Riprova
                        </button>
                      </div>
                    ) : (
                      <>
                        {needsOperatorDirectory &&
                          operatori.length > 0 &&
                          operatorDirectoryLoadState === 'error' && (
                            <div className="load-error-state" role="alert">
                              <p>
                                {operatorDirectoryLoadError} Sono mostrati gli ultimi dati
                                disponibili.
                              </p>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() =>
                                  void loadOperatorDirectory(
                                    !operatorDirectoryRetryCursor,
                                    operatorDirectoryRetryCursor,
                                  )
                                }
                              >
                                Riprova
                              </button>
                            </div>
                          )}
                        {needsOperatorDirectory &&
                          operatori.length > 0 &&
                          operatorDirectoryPageInfo.hasMore &&
                          operatorDirectoryPageInfo.nextCursor && (
                            <div className="cdt__pagination" role="status">
                              <span>{operatori.length} operatori caricati</span>
                              <button
                                type="button"
                                className="btn-ghost-outline"
                                disabled={operatorDirectoryLoadState === 'loading'}
                                onClick={() =>
                                  void loadOperatorDirectory(
                                    false,
                                    operatorDirectoryPageInfo.nextCursor,
                                  )
                                }
                              >
                                {operatorDirectoryLoadState === 'loading'
                                  ? 'Caricamento…'
                                  : 'Carica altri operatori'}
                              </button>
                            </div>
                          )}
                        {/* ── ADMIN ── */}
                        {isAdmin && navKey === 'admin-dashboard' && (
                          <AdminDashboard
                            onOpenLateTherapy={openLateTherapyRounds}
                            operatori={operatori}
                            operatorSummary={operatorDirectorySummary}
                            consegneOverview={consegneOverview}
                            consegneOverviewState={consegneOverviewState}
                            camere={camere}
                            camereLoadState={camereLoadState}
                            camereLoadError={camereLoadError}
                            onRetryCamere={() => void loadCamere(true)}
                            totalePazienti={clinicalOverview?.totalPatients ?? 0}
                            loadingPazienti={loadingClinicalOverview}
                            onNavigate={navigate}
                            onOpenConsegneAperte={openConsegneAperte}
                            onOpenConsegneFeed={() => openConsegneFeed()}
                            onOpenConsegneQuery={(query) => openConsegneFeed(query)}
                            onSelectPaziente={goToPazienteByNome}
                            onOpenPatientList={openPatientList}
                            clinicalOverview={clinicalOverview}
                            clinicalOverviewState={clinicalOverviewState}
                            onRetryClinicalOverview={() => void loadClinicalOverview()}
                          />
                        )}
                        {isAdmin && navKey === 'gestione-operatori' && (
                          <OperatorManagement
                            operatori={operatori}
                            summary={operatorDirectorySummary}
                            onSearch={searchOperatorDirectory}
                            onStatusChange={filterOperatorDirectoryByStatus}
                            onAdd={addOperatore}
                            onUpdate={updateOperatore}
                            onToggleStato={toggleStatoOperatore}
                          />
                        )}
                        {isAdmin && navKey === 'agenda-admin' && (
                          <AdminAgenda
                            verificationFeed={agendaVerificationFeed}
                            operatori={operatori}
                            appuntamenti={appuntamenti}
                            onAddAppuntamento={addAppuntamento}
                            onUpdateAppuntamento={updateAppuntamento}
                            onDeleteAppuntamento={deleteAppuntamento}
                            loadingAppuntamenti={loadingAppuntamenti}
                            appointmentLoadError={appointmentLoadError}
                            onRetryAppointments={retryAppointmentRange}
                            onLoadAppointments={loadAppointmentRange}
                            onSelectPaziente={goToPazienteByNome}
                          />
                        )}
                        {isAdmin && navKey === 'posti-letto' && <RoomsManagement />}
                        {isAdmin && navKey === 'orari-operatori' && (
                          <OperatorSchedule
                            operatori={operatori}
                            schedules={schedules}
                            loadState={schedulesLoadState}
                            loadError={schedulesLoadError}
                            onRetry={() => void loadSchedules(true)}
                            onSave={saveSchedule}
                          />
                        )}
                        {navKey === 'ruoli-permessi' &&
                          (canNavigate(capabilities, 'ruoli-permessi') ? (
                            <RolePermissionsPage onPolicyApplied={() => void refreshAuthz()} />
                          ) : (
                            <div className="page-load-error" role="alert">
                              <strong>Accesso non consentito</strong>
                              <span>Il tuo ruolo non può consultare ruoli e permessi.</span>
                            </div>
                          ))}

                        {/* ── SHARED ── */}
                        {navKey === 'terapie' && (
                          <TherapyRoundsPage
                            key={therapyPageKey}
                            entry={therapyRoundsEntry}
                            calendarState={therapyCalendarReturn}
                            onOpenPatient={(patientId, date, time, therapyId) =>
                              void openPatientAt({
                                patientId,
                                tab: 'terapia-farmacologica',
                                therapy: therapyId
                                  ? { subView: 'attivi', therapyId }
                                  : { subView: 'calendario', date, fascia: time },
                              })
                            }
                            date={therapyDate}
                            slots={therapySlots}
                            loading={loadingTherapySlots}
                            error={therapyLoadError}
                            pageInfo={therapyPageInfo}
                            loadingMore={loadingMoreTherapySlots}
                            loadMoreError={therapyLoadMoreError}
                            onLoad={loadTherapySlots}
                            onLoadMore={loadMoreTherapySlots}
                            readOnly={isAdmin || !canAdministerTherapy}
                            onConfirm={confirmTherapy}
                            onNotAdministered={notAdministeredTherapy}
                          />
                        )}
                        {navKey === 'consegne' && (
                          <ConsegneWorkspace
                            sessionKey={`${utenteId}:${authz?.appRole ?? utente.ruolo}:${authz?.policyVersion ?? 'legacy'}`}
                            entry={consegneView}
                            draftStore={consegnaDraftStore}
                            onModeChange={setConsegneMode}
                            consegne={consegne}
                            summary={consegneSummary}
                            operatori={operatori}
                            operatoreId={utenteId}
                            isAdmin={isAdmin}
                            onAdd={addConsegna}
                            onUpdate={updateConsegna}
                            onAcknowledge={acknowledgeConsegna}
                            onDelete={deleteConsegna}
                            loading={loadingConsegne}
                            loadError={consegneLoadError}
                            hasMore={consegnePageInfo.hasMore}
                            onQueryChange={loadConsegne}
                            onLoadMore={() => void loadConsegne(consegneQueryRef.current, true)}
                            onRetry={() => void loadConsegne(consegneQueryRef.current)}
                            onSelectPaziente={goToPazienteByNome}
                            initialUrgency={consegneView.query?.urgency}
                            focusId={consegneView.focusId}
                          />
                        )}
                        {navKey === 'note' && (
                          <NotesPage
                            note={note}
                            utenteId={utenteId}
                            isAdmin={isAdmin}
                            operatori={operatori}
                            loading={loadingNotes}
                            loadError={notesLoadError}
                            unreadCount={notesUnreadCount}
                            hasMore={notesPageInfo.hasMore}
                            onAdd={addNota}
                            onUpdate={updateNota}
                            onUpdateStato={updateNotaStato}
                            onQueryChange={loadNotes}
                            onLoadMore={() => void loadNotes(notesQueryRef.current, true)}
                            onRetry={() => void loadNotes(notesQueryRef.current)}
                            onOpenPatient={(nome, patientId) =>
                              void goToPazienteByNome(nome, patientId, 'note')
                            }
                          />
                        )}

                        {/* ── OPERATOR ── */}
                        {!isAdmin && navKey === 'operator-dashboard' && (
                          <OperatorDashboard
                            onOpenLateTherapy={openLateTherapyRounds}
                            utente={utente}
                            consegneOverview={consegneOverview}
                            consegneOverviewState={consegneOverviewState}
                            agenda={agendaOggi}
                            agendaState={
                              appointmentLoadError
                                ? 'error'
                                : loadingAppuntamenti
                                  ? 'loading'
                                  : 'ready'
                            }
                            onRetryAgenda={retryAppointmentRange}
                            onNavigate={navigate}
                            onOpenConsegneAperte={openConsegneAperte}
                            onOpenConsegneFeed={() => openConsegneFeed()}
                            onSelectPaziente={goToPazienteByNome}
                            onOpenPatientList={openPatientList}
                            clinicalOverview={clinicalOverview}
                            clinicalOverviewState={clinicalOverviewState}
                            onRetryClinicalOverview={() => void loadClinicalOverview()}
                          />
                        )}
                        {/* Nuovo ingresso è una voce di navigazione: ricerca e filtri vivono in App;
                          il gruppo della pagina viene rimontato al cambio di route. */}
                        {/* Anche la shell di amministrazione (supervisore) arriva qui dalle tessere
                          «Apri lista pazienti»: decide la capability, non la shell. */}
                        {(!isAdmin || canNavigate(capabilities, 'pazienti')) &&
                          (navKey === 'pazienti' || navKey === 'nuovo-ingresso') && (
                            <PatientList
                              newIntake={navKey === 'nuovo-ingresso'}
                              entry={patientListEntry}
                              onOpenNewIntake={() => navigate('nuovo-ingresso')}
                              intakeReturnFocus={intakeReturnFocusRef}
                              onCloseNewIntake={() => {
                                intakeReturnFocusRef.current = true;
                                goBack('pazienti');
                              }}
                              totalPatients={clinicalOverview?.totalPatients ?? 0}
                              ricerca={pazientiRicerca}
                              onRicercaChange={setPazientiRicerca}
                              filtroSesso={pazientiFiltroSesso}
                              onFiltroSessoChange={setPazientiFiltroSesso}
                              onSelect={selectPaziente}
                              onPrefetch={prefetchCartella}
                              operatorId={utente?.id}
                              operatorRole={utente?.ruolo}
                              onDeleted={(patientId) => {
                                setPazienteSelezionato((current) =>
                                  current?.id === patientId ? null : current,
                                );
                              }}
                              onImported={(patientId, moduleTabId) => {
                                // La lista ricarica gia' la propria pagina. Per navigare a un paziente appena
                                // creato basta un lookup puntuale: non scaricare di nuovo l'intero roster.
                                if (!patientId) return;
                                const tab = intakeLandingTab(moduleTabId);
                                void selectPazienteById(patientId, tab);
                              }}
                            />
                          )}
                        {navKey === 'dettaglio-paziente' &&
                          !pazienteSelezionato &&
                          restoringPazienteFromHash && (
                            <div
                              style={{
                                padding: '48px 32px',
                                textAlign: 'center',
                                color: 'var(--text-muted)',
                              }}
                            >
                              <p style={{ fontSize: 16 }}>Caricamento scheda paziente…</p>
                            </div>
                          )}
                        {navKey === 'dettaglio-paziente' &&
                          !pazienteSelezionato &&
                          !restoringPazienteFromHash && (
                            <div
                              style={{
                                padding: '48px 32px',
                                textAlign: 'center',
                                color: 'var(--text-muted)',
                              }}
                            >
                              <p style={{ fontSize: 16, marginBottom: 16 }}>
                                Nessun paziente selezionato.
                              </p>
                              <button className="btn-primary" onClick={() => goBack('pazienti')}>
                                Vai alla lista pazienti
                              </button>
                            </div>
                          )}
                        {navKey === 'dettaglio-paziente' && pazienteSelezionato && (
                          <PatientDetail
                            key={pazienteSelezionato.id}
                            paziente={pazienteSelezionato}
                            cartella={getCartella(pazienteSelezionato.id)}
                            consegne={patientConsegne}
                            consegneSummary={patientConsegneSummary}
                            consegneLoading={loadingPatientConsegne}
                            consegneError={patientConsegneError}
                            consegneHasMore={patientConsegnePageInfo.hasMore}
                            onLoadMoreConsegne={() =>
                              void loadPatientConsegne(pazienteSelezionato.id, true)
                            }
                            onRetryConsegne={() => void loadPatientConsegne(pazienteSelezionato.id)}
                            operatori={operatori}
                            camere={camere}
                            camereLoadState={camereLoadState}
                            camereLoadError={camereLoadError}
                            onRetryCamere={() => void loadCamere(true, pazienteSelezionato.id)}
                            canAssignRooms
                            onBack={() => goBack('pazienti')}
                            backLabel={backLabel ?? NAV_LABELS[prevNavKeyRef.current ?? 'pazienti']}
                            onTabNavigate={pushPatientTab}
                            onAddConsegna={addConsegna}
                            consegnaDraftStore={consegnaDraftStore}
                            assessmentDraftStore={assessmentDraftStore}
                            onAcknowledgeConsegna={acknowledgeConsegna}
                            onUpdateCartella={updateCartella}
                            onTemporaryPsExit={updateTemporaryPsExit}
                            onUpdatePaziente={updatePaziente}
                            onAssignCamera={syncCameraAssignment}
                            onDischargePatient={runDischargeCommand}
                            operatoreNome={utente.nome}
                            operatoreId={utenteId}
                            initialTab={pendingModuleTab}
                            navigationRequestId={patientTabRequest}
                            navigationTarget={
                              patientTargetRequest?.patientId === pazienteSelezionato.id
                                ? patientTargetRequest
                                : undefined
                            }
                            assistantSectionRefresh={assistantSectionRefresh}
                            operatoreRole={utente?.ruolo}
                          />
                        )}
                        {!isAdmin && navKey === 'anagrafica-farmaci' && <AnagraficaFarmaciPage />}
                        {!isAdmin && navKey === 'parametri-multipaziente' && (
                          <MultiPatientParametri
                            key={utenteId}
                            operatoreNome={utente.nome}
                            onSelectPaziente={(patientId) =>
                              void selectPazienteById(patientId, 'parametri')
                            }
                          />
                        )}
                        {!isAdmin && navKey === 'agenda-operatore' && (
                          <OperatorAgenda
                            verificationFeed={agendaVerificationFeed}
                            operatoreId={utenteId}
                            nomeOperatore={utente.nome}
                            operatori={operatori}
                            appuntamenti={appuntamenti}
                            onAddAppuntamento={addAppuntamento}
                            onUpdateAppuntamento={updateAppuntamento}
                            onDeleteAppuntamento={deleteAppuntamento}
                            loadingAppuntamenti={loadingAppuntamenti}
                            appointmentLoadError={appointmentLoadError}
                            onRetryAppointments={retryAppointmentRange}
                            onLoadAppointments={loadAppointmentRange}
                            onSelectPaziente={goToPazienteByNome}
                          />
                        )}
                      </>
                    )}
                  </Suspense>
                </LazyLoadBoundary>
              </TopbarTitleSlot.Provider>
            </WidgetGroup>
          </main>
        </div>

        {assistantModeOpen && utente && (
          <LazyLoadBoundary>
            <Suspense fallback={null}>
              <AssistantMode
                pageResident={
                  navKey === 'dettaglio-paziente' && pazienteSelezionato
                    ? { id: pazienteSelezionato.id }
                    : null
                }
                key={assistantModeDraft}
                initialDraft={assistantModeDraft}
                onClose={() => {
                  setAssistantModeOpen(false);
                  setAssistantModeDraft('');
                }}
                onOpenClassic={(screen) => {
                  setAssistantModeOpen(false);
                  setAssistantModeDraft('');
                  const target = classicScreenTarget(screen);
                  if (target.kind === 'patient')
                    void openPatientAt({
                      patientId: target.patientId,
                      ...(target.tab ? { tab: target.tab } : {}),
                      ...(target.therapy ? { therapy: target.therapy } : {}),
                    });
                  else navigate(target.screen);
                }}
              />
            </Suspense>
          </LazyLoadBoundary>
        )}

        {aiLoaded ? (
          <LazyLoadBoundary>
            <Suspense fallback={null}>
              <AgnosPanel
                openRequestId={aiOpenTrigger}
                forceOpen={aiOpen}
                onClose={closeAiAssistant}
                onVisibleChange={setAiVisible}
                operatorId={utente?.id}
                operatorRole={utente?.ruolo}
                operatorName={utente?.nome}
                currentPatientId={
                  navKey === 'dettaglio-paziente'
                    ? pazienteSelezionato?.id
                    : navKey === 'consegne' && consegneMode === 'feed'
                      ? consegneView.query?.patientId
                      : undefined
                }
                currentPatientName={
                  navKey === 'dettaglio-paziente' && pazienteSelezionato
                    ? `${pazienteSelezionato.lastName ?? ''} ${pazienteSelezionato.firstName ?? ''}`.trim()
                    : undefined
                }
                onExecuted={async (info) => {
                  const sessionEpoch = sessionEpochRef.current;
                  if (info.patientId) await loadCartella(info.patientId);
                  if (sessionEpoch !== sessionEpochRef.current) return;
                  setAssistantSectionRefresh((value) => ({
                    actionType: info.actionType ?? '',
                    version: value.version + 1,
                  }));
                  if (info.actionType === 'update_patient_demographics' && info.patientId) {
                    const patient = await fetchPatientById(API_URL, info.patientId, {
                      headers: operatorHeaders(),
                    });
                    if (sessionEpoch === sessionEpochRef.current) {
                      setPazienteSelezionato((current) =>
                        current?.id === patient.id ? patient : current,
                      );
                    }
                  }
                  // SPEC-015 US4: un'azione Agnos sull'agenda aggiorna subito la lista appuntamenti (FR-020)
                  if (
                    info?.actionType === 'create_appointment' ||
                    info?.actionType === 'update_appointment'
                  )
                    await loadAppuntamenti(appointmentRangeRef.current);
                  // Agnos invalidates the same bounded feed/overview/patient read models as the UI.
                  if (info?.actionType === 'create_consegna') refreshConsegnaViews();
                }}
                navKey={navKey}
                resolvePatientName={(id) => {
                  const patient = pazienteSelezionato?.id === id ? pazienteSelezionato : null;
                  return patient
                    ? `${patient.lastName ?? ''} ${patient.firstName ?? ''}`.trim()
                    : undefined;
                }}
                onNavigate={agnosNavigate}
              />
            </Suspense>
          </LazyLoadBoundary>
        ) : null}
      </div>
    </RosterOrderContext.Provider>
  );
}
