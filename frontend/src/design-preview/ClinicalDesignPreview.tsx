import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import '../App.css';
import { PageHeader } from '../components/shared/PageHeader';
import { TopNav } from '../components/navigation/TopNav';
import { PatientIdentity } from '../components/shared/PatientIdentity';
import { IntakeIndex } from '../components/shared/intake/IntakeIndex';
import {
  INTAKE_SECTIONS,
  type IntakeMissingStep,
  type IntakeSectionId,
  type IntakeSectionStatus,
} from '../components/shared/intake/intakeProgress';
import '../components/operator/PatientList.css';
import '../components/shared/intake/IntakePage.css';
import '../design-system.css';
import './clinical-design-preview.css';
import {
  comparisonAsNeeded,
  comparisonHistory,
  comparisonInsulin,
  comparisonPatient,
  comparisonTherapies,
  letterUrl,
} from './intakeComparison';
import { draftCases, intakeDetails, residents, therapies } from './previewCases';

const views = [
  { key: 'pazienti', label: 'Pazienti' },
  { key: 'ingresso', label: 'Ingresso' },
  { key: 'cartella', label: 'Cartella' },
] as const;
type View = (typeof views)[number]['key'];

const chartTabs = [
  { key: 'riepilogo', label: 'Panoramica' },
  { key: 'allergie', label: 'Allergie' },
  { key: 'terapia', label: 'Terapia' },
  { key: 'documenti', label: 'Documenti' },
  { key: 'parametri', label: 'Parametri' },
  { key: 'diario', label: 'Diario' },
];

type Resident = (typeof residents)[number];
const nameOf = ({ firstName, lastName }: Resident) => `${firstName} ${lastName}`;
type ReviewState = {
  section: IntakeSectionId;
  therapyChecked: boolean;
  allergyChecked: boolean;
  insulinChecked: boolean;
};

function remainingChecks(
  { therapyChecked, allergyChecked, insulinChecked }: ReviewState,
  comparison: boolean,
) {
  return Number(!therapyChecked) + Number(!allergyChecked) + Number(comparison && !insulinChecked);
}

const initialReview: ReviewState = {
  section: 'terapia',
  therapyChecked: false,
  allergyChecked: false,
  insulinChecked: false,
};

const missingTherapy: IntakeMissingStep = {
  section: 'terapia',
  label: 'Conferma la dose del collirio',
};
const missingComparisonTherapy: IntakeMissingStep = {
  section: 'terapia',
  label: 'Conferma la terapia di dimissione',
};
const missingInsulin: IntakeMissingStep = {
  section: 'terapia',
  label: 'Verifica la scala insulinica',
};
const missingAllergy: IntakeMissingStep = {
  section: 'allergie',
  label: 'Verifica l’allergia riportata',
};

function SafetySummary({
  allergy,
  openAllergies,
}: {
  allergy: string | null;
  openAllergies: () => void;
}) {
  return (
    <section className="cdp-safety" aria-label="Allergie documentate">
      <div>
        <strong>{allergy ? 'Allergia documentata' : 'Allergie'}</strong>
        <span>{allergy ?? 'Stato da verificare'}</span>
      </div>
      <button type="button" className="ds-btn ds-btn--secondary" onClick={openAllergies}>
        Vedi allergie
      </button>
    </section>
  );
}

function TherapySummary({
  scenario,
  comparison = false,
}: {
  scenario: number;
  comparison?: boolean;
}) {
  const scenarioTherapies =
    scenario % 2 === 0 ? therapies : therapies.filter((_, index) => index !== 2);
  const entries = comparison ? comparisonTherapies : scenarioTherapies;
  return (
    <div
      className="cdp-table-scroll"
      tabIndex={0}
      role="region"
      aria-label="Dettaglio terapia programmata"
    >
      <table className="cdp-table">
        <thead>
          <tr>
            {['Farmaco', 'Dose', 'Via', 'Orario', 'Note'].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.name}>
              <th scope="row">{entry.name}</th>
              <td>{entry.dose}</td>
              <td>{entry.route}</td>
              <td>{entry.times}</td>
              <td>{entry.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonTherapyDetails() {
  return (
    <>
      <div>
        <h3>Al bisogno</h3>
        <p>{comparisonAsNeeded}</p>
      </div>
      <details className="cdp-source">
        <summary>Terapia domiciliare precedente · storico</summary>
        <p>{comparisonHistory}</p>
      </details>
      <div className="cdp-stack">
        <h3>Scala insulinica</h3>
        <p>{comparisonInsulin.context}</p>
        <div className="cdp-table-scroll" tabIndex={0} role="region" aria-label="Scala insulinica">
          <table className="cdp-table">
            <thead>
              <tr>
                <th scope="col">Glicemia (mg/dL)</th>
                <th scope="col">Dose o azione</th>
              </tr>
            </thead>
            <tbody>
              {comparisonInsulin.rows.map(([range, action]) => (
                <tr key={range}>
                  <th scope="row">{range}</th>
                  <td>{action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function ComparisonLetter({ children, page }: { children: string; page?: number }) {
  return (
    <a
      className="ds-btn ds-btn--secondary"
      href={page ? `${letterUrl}#page=${page}` : letterUrl}
      download={page ? undefined : 'lettera-dimissione-test.pdf'}
      target={page ? '_blank' : undefined}
      rel={page ? 'noreferrer' : undefined}
    >
      {children}
    </a>
  );
}

function ParameterHistory({ scenario }: { scenario: number }) {
  const readings = [
    ['Oggi, 08:00', 128, 76, 74, 97],
    ['Ieri, 20:00', 132, 79, 76, 96],
    ['Ieri, 08:00', 124, 75, 72, 97],
    ['Due giorni fa, 08:00', 136, 81, 78, 96],
  ] as const;
  return (
    <div className="cdp-table-scroll" tabIndex={0} role="region" aria-label="Storico parametri">
      <table className="cdp-table">
        <thead>
          <tr>
            {['Rilevazione', 'Pressione (mmHg)', 'FC (bpm)', 'SpO₂ (%)'].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {readings.map(([label, systolic, diastolic, pulse, oxygen]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>
                {systolic + scenario}/{diastolic}
              </td>
              <td>{pulse + scenario}</td>
              <td>{oxygen}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ClinicalDesignPreview() {
  const [view, setView] = useState<View>('pazienti');
  const [chartTab, setChartTab] = useState('riepilogo');
  const [query, setQuery] = useState('');
  const [reviews, setReviews] = useState<Partial<Record<string, ReviewState>>>({});
  const [drafts, setDrafts] = useState(draftCases);
  const [patient, setPatient] = useState(residents[0]);
  const [chartPatient, setChartPatient] = useState(residents[0]);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const viewHeading = useRef<HTMLDivElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewCheck = useRef<HTMLInputElement>(null);
  const insulinCheck = useRef<HTMLInputElement>(null);
  const comparison = patient.id === comparisonPatient.id;
  const comparisonChart = chartPatient.id === comparisonPatient.id;
  const { section, therapyChecked, allergyChecked, insulinChecked } =
    reviews[patient.id] ?? initialReview;
  const therapyReady = therapyChecked && (!comparison || insulinChecked);

  const sections: Record<IntakeSectionId, IntakeSectionStatus> = {
    anagrafica: { kind: 'done' },
    ingresso: { kind: 'done' },
    allergie: { kind: allergyChecked ? 'done' : 'confirm' },
    terapia: { kind: therapyReady ? 'done' : 'confirm' },
    diagnosi: { kind: 'empty' },
    parametri: { kind: 'empty' },
    moduli: { kind: 'empty' },
    riepilogo: { kind: allergyChecked && therapyReady ? 'done' : 'empty' },
  };
  const missing = [
    ...(allergyChecked ? [] : [missingAllergy]),
    ...(therapyChecked ? [] : [comparison ? missingComparisonTherapy : missingTherapy]),
    ...(comparison && !insulinChecked ? [missingInsulin] : []),
  ];
  const sectionName = INTAKE_SECTIONS.find((item) => item.id === section)?.label;
  const queryText = query.trim().toLocaleLowerCase('it-IT');
  const roster = completedIds.includes(comparisonPatient.id)
    ? [...residents, comparisonPatient]
    : residents;
  const matchingPatients = roster.filter((person) =>
    `${nameOf(person)} ${person.room} ${person.situation}`
      .toLocaleLowerCase('it-IT')
      .includes(queryText),
  );
  const pending = drafts.filter((draft) => !completedIds.includes(draft.patient.id));
  const nextDemoPatient = residents.find(
    (person) => !drafts.some((draft) => draft.patient.id === person.id),
  );

  function updateReview(patch: Partial<ReviewState>) {
    setReviews((previous) => ({
      ...previous,
      [patient.id]: { ...initialReview, ...previous[patient.id], ...patch },
    }));
  }

  function showView(nextView: View, update?: () => void) {
    flushSync(() => {
      update?.();
      setView(nextView);
    });
    viewHeading.current?.focus();
  }

  function startIntake(person: Resident, fresh = false) {
    showView('ingresso', () => {
      setPatient(person);
      if (fresh) {
        setDrafts((previous) => [
          ...previous,
          { patient: person, stage: 'Anagrafica da rivedere' },
        ]);
        setReviews((previous) => ({
          ...previous,
          [person.id]: { ...initialReview, section: 'anagrafica' },
        }));
      }
      setNotice('');
    });
  }

  const comparisonPending = pending.some((draft) => draft.patient.id === comparisonPatient.id);

  function startComparison() {
    if (comparisonPending) {
      startIntake(comparisonPatient);
      return;
    }
    showView('ingresso', () => {
      setPatient(comparisonPatient);
      setCompletedIds((ids) => ids.filter((id) => id !== comparisonPatient.id));
      setDrafts((previous) =>
        previous.some((draft) => draft.patient.id === comparisonPatient.id)
          ? previous
          : [...previous, { patient: comparisonPatient, stage: 'Revisione della lettera' }],
      );
      setReviews((previous) => ({
        ...previous,
        [comparisonPatient.id]: { ...initialReview, section: 'anagrafica' },
      }));
      setNotice('Bozza di collaudo pronta per la revisione.');
    });
  }

  function showSection(
    nextSection: IntakeSectionId,
    focus: { current: HTMLElement | null } = reviewHeading,
  ) {
    flushSync(() => updateReview({ section: nextSection }));
    focus.current?.focus();
  }

  return (
    <div className="app-shell cdp-preview">
      <header className="cdp-brand">
        <a
          href="#/new-version"
          onClick={(event) => {
            event.preventDefault();
            showView('pazienti');
          }}
          aria-label="ClinicOS, pagina Pazienti"
        >
          ClinicOS
        </a>
        <span>Anteprima · dati sintetici</span>
      </header>
      <TopNav
        variant="level2"
        items={[...views]}
        activeKey={view}
        onChange={(key) => setView(views.find((item) => item.key === key)?.key ?? 'pazienti')}
        ariaLabel="Percorso paziente"
        idPrefix="cdp-view"
        panelId="cdp-main"
      />
      <main className="cdp-main">
        <div id="cdp-main" role="tabpanel" aria-labelledby={`cdp-view-${view}`}>
          <p role="status" className={notice ? 'cdp-notice' : 'ds-sr-only'}>
            {notice}
          </p>

          {view === 'pazienti' && (
            <div className="patient-list-view cdp-stack">
              <div className="cdp-view-heading" ref={viewHeading} tabIndex={-1}>
                <PageHeader
                  title="Pazienti"
                  subtitle="Reparto A · Casa di cura dimostrativa"
                  actions={
                    <button
                      type="button"
                      className="ds-btn ds-btn--primary"
                      disabled={!nextDemoPatient}
                      onClick={() => nextDemoPatient && startIntake(nextDemoPatient, true)}
                    >
                      Nuovo ingresso
                    </button>
                  }
                />
              </div>
              <section className="cdp-card cdp-stack" aria-labelledby="cdp-comparison">
                <h2 id="cdp-comparison">Prova lo stesso ingresso</h2>
                <p>
                  Alma Collaudo · terapia di dimissione, scala insulinica e allergia documentata. La
                  nuova versione simula la bozza prodotta da questa lettera.
                </p>
                <div className="cdp-comparison-actions">
                  <button
                    type="button"
                    className="ds-btn ds-btn--primary"
                    onClick={startComparison}
                  >
                    {comparisonPending ? 'Riprendi ingresso di prova' : 'Avvia ingresso di prova'}
                  </button>
                  <ComparisonLetter>Scarica il PDF di prova</ComparisonLetter>
                  <a
                    className="ds-btn ds-btn--secondary"
                    href="https://clinicos-eosin.vercel.app/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Apri la versione attuale
                  </a>
                </div>
              </section>
              {pending.length > 0 && (
                <section className="plist-card cdp-card" aria-labelledby="cdp-drafts">
                  <h2 id="cdp-drafts">Ingressi in sospeso ({pending.length})</h2>
                  <ul className="cdp-roster">
                    {pending.map((draft) => {
                      const review = reviews[draft.patient.id];
                      const remaining = review
                        ? remainingChecks(review, draft.patient.id === comparisonPatient.id)
                        : null;
                      const status =
                        remaining === null
                          ? draft.stage
                          : remaining === 0
                            ? 'Pronto per la creazione'
                            : remaining === 1
                              ? '1 verifica da completare'
                              : `${remaining} verifiche da completare`;
                      return (
                        <li className="cdp-line" key={draft.patient.id}>
                          <div>
                            <strong>{nameOf(draft.patient)}</strong>
                            <p className="cdp-muted">{status}</p>
                          </div>
                          <button
                            type="button"
                            className="ds-btn ds-btn--secondary"
                            aria-label={`Riprendi ingresso di ${nameOf(draft.patient)}`}
                            onClick={() => startIntake(draft.patient)}
                          >
                            Riprendi ingresso
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              <section className="plist-card cdp-card" aria-labelledby="cdp-roster">
                <div className="cdp-line">
                  <h2 id="cdp-roster">Assistiti in reparto</h2>
                  <search>
                    <label className="cdp-search">
                      Cerca paziente
                      <input
                        type="search"
                        className="input-field"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Nome o camera"
                      />
                    </label>
                  </search>
                </div>
                <p className="cdp-muted" role="status">
                  {matchingPatients.length} di {roster.length} assistiti
                </p>
                {matchingPatients.length > 0 ? (
                  <ul className="cdp-roster">
                    {matchingPatients.map((person) => (
                      <li className="cdp-roster-row" key={person.id}>
                        <PatientIdentity patient={person} showLocation={false} compact />
                        <span>
                          Camera {person.room} · Letto {person.bed}
                        </span>
                        <span className="cdp-muted">{person.situation}</span>
                        <button
                          type="button"
                          className="ds-btn ds-btn--secondary"
                          aria-label={`Apri cartella di ${nameOf(person)}`}
                          onClick={() =>
                            showView('cartella', () => {
                              setChartPatient(person);
                              setChartTab('riepilogo');
                            })
                          }
                        >
                          Apri cartella
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="cdp-muted">Nessun paziente trovato.</p>
                )}
              </section>
            </div>
          )}

          {view === 'ingresso' && (
            <div className="cdp-stack">
              <div className="cdp-view-heading" ref={viewHeading} tabIndex={-1}>
                <PageHeader
                  title="Ingresso paziente"
                  subtitle={`${nameOf(patient)} · Revisione della lettera di dimissione`}
                  actions={
                    <span className="cdp-allergy-label">
                      {patient.allergy
                        ? `Allergia documentata · ${patient.allergy}`
                        : 'Allergie da verificare'}
                    </span>
                  }
                />
              </div>
              <div className="intake-page__grid cdp-intake">
                <IntakeIndex
                  sections={sections}
                  active={section}
                  missing={missing}
                  onJump={showSection}
                  onMissing={(step) =>
                    showSection(step.section, step === missingInsulin ? insulinCheck : reviewCheck)
                  }
                  busy={false}
                  saveDisabled={false}
                  ready
                  creating={false}
                  onCreate={() =>
                    showView('cartella', () => {
                      setCompletedIds((ids) => [...new Set([...ids, patient.id])]);
                      setChartPatient(patient);
                      setChartTab('riepilogo');
                      setNotice('Ingresso dimostrativo completato.');
                    })
                  }
                  saveLabel="Salva e chiudi"
                  onSave={() =>
                    showView('pazienti', () => {
                      setCompletedIds((ids) => ids.filter((id) => id !== patient.id));
                      setNotice('Ingresso salvato per questa prova.');
                    })
                  }
                  error={null}
                  compactReview
                />
                <section className="cdp-card cdp-intake-body" aria-labelledby="cdp-review-heading">
                  <h2 id="cdp-review-heading" tabIndex={-1} ref={reviewHeading}>
                    {sectionName}
                  </h2>
                  {section === 'anagrafica' && (
                    <PatientIdentity patient={patient} showLocation={false} compact />
                  )}
                  {section === 'allergie' && (
                    <>
                      <p>
                        {patient.allergy ?? 'Stato delle allergie da verificare'} · lettera, pagina
                        1.
                      </p>
                      {comparison && (
                        <ComparisonLetter page={1}>Apri la lettera · pagina 1</ComparisonLetter>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          ref={reviewCheck}
                          checked={allergyChecked}
                          onChange={(event) =>
                            updateReview({ allergyChecked: event.target.checked })
                          }
                        />{' '}
                        Ho verificato il dato nella lettera
                      </label>
                    </>
                  )}
                  {section === 'terapia' && (
                    <>
                      <TherapySummary scenario={patient.scenario} comparison={comparison} />
                      {comparison ? (
                        <ComparisonLetter page={2}>Apri la lettera · pagina 2</ComparisonLetter>
                      ) : (
                        <details className="cdp-source">
                          <summary>Fonte · lettera, pagina 2</summary>
                          <p>
                            Collirio dimostrativo. Instillare una goccia in entrambi gli occhi alle
                            21:00. Flacone da 5 mL.
                          </p>
                        </details>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          ref={reviewCheck}
                          checked={therapyChecked}
                          onChange={(event) =>
                            updateReview({ therapyChecked: event.target.checked })
                          }
                        />{' '}
                        Confermo dose, via e orario
                      </label>
                      {comparison && (
                        <>
                          <ComparisonTherapyDetails />
                          <label>
                            <input
                              type="checkbox"
                              ref={insulinCheck}
                              checked={insulinChecked}
                              onChange={(event) =>
                                updateReview({ insulinChecked: event.target.checked })
                              }
                            />{' '}
                            Confermo soglie, unità e istruzioni della scala insulinica
                          </label>
                        </>
                      )}
                    </>
                  )}
                  {section === 'ingresso' && (
                    <p>
                      Reparto A · Camera {patient.room} · Letto {patient.bed}
                    </p>
                  )}
                  {section === 'riepilogo' && (
                    <p>
                      {missing.length === 0
                        ? 'Dati verificati. L’ingresso è pronto.'
                        : 'Completa le verifiche obbligatorie prima della creazione.'}
                    </p>
                  )}
                  {(section === 'diagnosi' || section === 'parametri' || section === 'moduli') && (
                    <ul>
                      {intakeDetails[section].map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {view === 'cartella' && (
            <div className="cdp-stack patient-record-view">
              <div className="cdp-view-heading" ref={viewHeading} tabIndex={-1}>
                <PageHeader
                  title={nameOf(chartPatient)}
                  subtitle={`Camera ${chartPatient.room} · Letto ${chartPatient.bed} · Reparto A`}
                />
              </div>
              <SafetySummary
                allergy={chartPatient.allergy}
                openAllergies={() => setChartTab('allergie')}
              />
              <TopNav
                variant="level3"
                items={chartTabs}
                activeKey={chartTab}
                onChange={setChartTab}
                ariaLabel="Sezioni cliniche"
                idPrefix="cdp-chart"
                panelId="cdp-chart-panel"
              />
              <div
                className="cdp-card cdp-stack"
                id="cdp-chart-panel"
                role="tabpanel"
                aria-labelledby={`cdp-chart-${chartTab}`}
              >
                {['riepilogo', 'terapia'].includes(chartTab) && (
                  <>
                    <h2>Terapia programmata</h2>
                    <TherapySummary scenario={chartPatient.scenario} comparison={comparisonChart} />
                    {comparisonChart && <ComparisonTherapyDetails />}
                  </>
                )}
                {chartTab === 'allergie' && (
                  <>
                    <h2>Allergie</h2>
                    <p>{chartPatient.allergy ?? 'Stato da verificare'} · lettera di dimissione.</p>
                  </>
                )}
                {!comparisonChart && ['riepilogo', 'parametri'].includes(chartTab) && (
                  <>
                    <h2>Ultime rilevazioni</h2>
                    <ParameterHistory scenario={chartPatient.scenario} />
                  </>
                )}
                {!comparisonChart && ['riepilogo', 'diario'].includes(chartTab) && (
                  <>
                    <h2>Diario di turno</h2>
                    <ul>
                      <li>08:10 · Infermiere · Parametri rilevati e consegna aggiornata.</li>
                      <li>Ieri, 17:20 · Medico · Follow-up programmato.</li>
                    </ul>
                  </>
                )}
                {comparisonChart && chartTab === 'documenti' && (
                  <ComparisonLetter page={1}>Lettera di dimissione · 2 pagine</ComparisonLetter>
                )}
                {!comparisonChart && chartTab === 'documenti' && (
                  <>
                    <h2>Documenti</h2>
                    <details className="cdp-source">
                      <summary>Lettera di dimissione · 4 pagine</summary>
                      <p>
                        Documento dimostrativo. A pagina 1 sono riportate le allergie, a pagina 2 la
                        terapia.
                      </p>
                    </details>
                    <ul>
                      <li>Referto di laboratorio · 2 pagine</li>
                      <li>Piano di follow-up · 1 pagina</li>
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
