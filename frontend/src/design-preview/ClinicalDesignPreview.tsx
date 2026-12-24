import { useState } from 'react';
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
import './clinical-design-preview.css';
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
const missingTherapy: IntakeMissingStep = {
  section: 'terapia',
  label: 'Conferma la dose del collirio',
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

function TherapySummary({ scenario }: { scenario: number }) {
  const entries = scenario % 2 === 0 ? therapies : therapies.filter((_, index) => index !== 2);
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
  const [section, setSection] = useState<IntakeSectionId>('terapia');
  const [chartTab, setChartTab] = useState('riepilogo');
  const [query, setQuery] = useState('');
  const [therapyChecked, setTherapyChecked] = useState(false);
  const [allergyChecked, setAllergyChecked] = useState(false);
  const [patient, setPatient] = useState(residents[0]);
  const [chartPatient, setChartPatient] = useState(residents[0]);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState('');

  const sections: Record<IntakeSectionId, IntakeSectionStatus> = {
    anagrafica: { kind: 'done' },
    ingresso: { kind: 'done' },
    allergie: { kind: allergyChecked ? 'done' : 'confirm' },
    terapia: { kind: therapyChecked ? 'done' : 'confirm' },
    diagnosi: { kind: 'empty' },
    parametri: { kind: 'empty' },
    moduli: { kind: 'empty' },
    riepilogo: { kind: allergyChecked && therapyChecked ? 'done' : 'empty' },
  };
  const missing = [
    ...(allergyChecked ? [] : [missingAllergy]),
    ...(therapyChecked ? [] : [missingTherapy]),
  ];
  const sectionName = INTAKE_SECTIONS.find((item) => item.id === section)?.label;
  const queryText = query.trim().toLocaleLowerCase('it-IT');
  const matchingPatients = residents.filter((person) =>
    `${nameOf(person)} ${person.room} ${person.situation}`
      .toLocaleLowerCase('it-IT')
      .includes(queryText),
  );
  const pending = draftCases.filter((draft) => !completedIds.includes(draft.patient.id));

  function startIntake(person: Resident, startSection: IntakeSectionId) {
    setPatient(person);
    setSection(startSection);
    setAllergyChecked(false);
    setTherapyChecked(false);
    setNotice('');
    setView('ingresso');
  }

  return (
    <div className="app-shell cdp-preview">
      <header className="cdp-brand">
        <a
          href="#/new-version"
          onClick={() => setView('pazienti')}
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
      <main className="cdp-main" id="cdp-main" role="tabpanel" aria-labelledby={`cdp-view-${view}`}>
        <p role="status" className={notice ? 'cdp-notice' : 'ds-sr-only'}>
          {notice}
        </p>

        {view === 'pazienti' && (
          <div className="patient-list-view cdp-stack">
            <PageHeader
              title="Pazienti"
              subtitle="Reparto A · Casa di cura dimostrativa"
              actions={
                <button
                  type="button"
                  className="ds-btn ds-btn--primary"
                  onClick={() => startIntake(residents[0], 'anagrafica')}
                >
                  Nuovo ingresso
                </button>
              }
            />
            {pending.length > 0 && (
              <section className="plist-card cdp-card" aria-labelledby="cdp-drafts">
                <h2 id="cdp-drafts">Ingressi in sospeso ({pending.length})</h2>
                <ul className="cdp-roster">
                  {pending.map((draft) => (
                    <li className="cdp-line" key={draft.patient.id}>
                      <div>
                        <strong>{nameOf(draft.patient)}</strong>
                        <p className="cdp-muted">{draft.stage}</p>
                      </div>
                      <button
                        type="button"
                        className="ds-btn ds-btn--secondary"
                        onClick={() =>
                          draft.patient.id === patient.id
                            ? (setNotice(''), setView('ingresso'))
                            : startIntake(draft.patient, 'terapia')
                        }
                      >
                        Riprendi ingresso
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="plist-card cdp-card" aria-labelledby="cdp-roster">
              <div className="cdp-line">
                <h2 id="cdp-roster">Assistiti in reparto</h2>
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
              </div>
              <p className="cdp-muted">
                {matchingPatients.length} di {residents.length} assistiti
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
                        onClick={() => {
                          setChartPatient(person);
                          setChartTab('riepilogo');
                          setView('cartella');
                        }}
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
            <div className="intake-page__grid cdp-intake">
              <IntakeIndex
                sections={sections}
                active={section}
                missing={missing}
                onJump={setSection}
                onMissing={(step) => setSection(step.section)}
                busy={false}
                saveDisabled={false}
                ready
                creating={false}
                onCreate={() => {
                  setCompletedIds((ids) => [...new Set([...ids, patient.id])]);
                  setChartPatient(patient);
                  setChartTab('riepilogo');
                  setNotice('Ingresso dimostrativo completato.');
                  setView('cartella');
                }}
                saveLabel="Salva e chiudi"
                onSave={() => {
                  setCompletedIds((ids) => ids.filter((id) => id !== patient.id));
                  setNotice('Ingresso salvato per questa prova.');
                  setView('pazienti');
                }}
                error={null}
                compactReview
              />
              <section className="cdp-card cdp-intake-body" aria-label={sectionName}>
                <h2>{sectionName}</h2>
                {section === 'anagrafica' && (
                  <PatientIdentity patient={patient} showLocation={false} compact />
                )}
                {section === 'allergie' && (
                  <>
                    <p>
                      {patient.allergy ?? 'Stato delle allergie da verificare'} · lettera, pagina 1.
                    </p>
                    <label>
                      <input
                        type="checkbox"
                        checked={allergyChecked}
                        onChange={(event) => setAllergyChecked(event.target.checked)}
                      />{' '}
                      Ho verificato il dato nella lettera
                    </label>
                  </>
                )}
                {section === 'terapia' && (
                  <>
                    <TherapySummary scenario={patient.scenario} />
                    <details className="cdp-source">
                      <summary>Fonte · lettera, pagina 2</summary>
                      <p>
                        Collirio dimostrativo. Instillare una goccia in entrambi gli occhi alle
                        21:00. Flacone da 5 mL.
                      </p>
                    </details>
                    <label>
                      <input
                        type="checkbox"
                        checked={therapyChecked}
                        onChange={(event) => setTherapyChecked(event.target.checked)}
                      />{' '}
                      Confermo dose, via e orario
                    </label>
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
                      : 'Completa le verifiche di allergia e terapia.'}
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
            <PageHeader
              title={nameOf(chartPatient)}
              subtitle={`Camera ${chartPatient.room} · Letto ${chartPatient.bed} · Reparto A`}
            />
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
                  <TherapySummary scenario={chartPatient.scenario} />
                </>
              )}
              {chartTab === 'allergie' && (
                <>
                  <h2>Allergie</h2>
                  <p>{chartPatient.allergy ?? 'Stato da verificare'} · lettera di dimissione.</p>
                </>
              )}
              {['riepilogo', 'parametri'].includes(chartTab) && (
                <>
                  <h2>Ultime rilevazioni</h2>
                  <ParameterHistory scenario={chartPatient.scenario} />
                </>
              )}
              {['riepilogo', 'diario'].includes(chartTab) && (
                <>
                  <h2>Diario di turno</h2>
                  <ul>
                    <li>08:10 · Infermiere · Parametri rilevati e consegna aggiornata.</li>
                    <li>Ieri, 17:20 · Medico · Follow-up programmato.</li>
                  </ul>
                </>
              )}
              {chartTab === 'documenti' && (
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
      </main>
    </div>
  );
}
