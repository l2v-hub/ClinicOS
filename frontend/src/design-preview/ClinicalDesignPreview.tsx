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
];

const sample = { id: 'DEMO-01', firstName: 'Ada', lastName: 'Verdi', dateOfBirth: '1949-05-14' };
const missingTherapy: IntakeMissingStep = {
  section: 'terapia',
  label: 'Conferma la dose del collirio',
};
const missingAllergy: IntakeMissingStep = {
  section: 'allergie',
  label: 'Verifica l’allergia riportata',
};

function SafetySummary({ openAllergies }: { openAllergies: () => void }) {
  return (
    <section className="cdp-safety" aria-label="Allergie documentate">
      <div>
        <strong>Allergia documentata</strong>
        <span>Penicilline</span>
      </div>
      <button type="button" className="ds-btn ds-btn--secondary" onClick={openAllergies}>
        Vedi allergie
      </button>
    </section>
  );
}

function TherapySummary() {
  return (
    <dl className="cdp-data">
      <div>
        <dt>Farmaco</dt>
        <dd>Collirio dimostrativo</dd>
      </div>
      <div>
        <dt>Dose</dt>
        <dd>1 goccia</dd>
      </div>
      <div>
        <dt>Via</dt>
        <dd>Entrambi gli occhi</dd>
      </div>
      <div>
        <dt>Orario</dt>
        <dd>
          <time dateTime="21:00">21:00</time>
        </dd>
      </div>
    </dl>
  );
}

export default function ClinicalDesignPreview() {
  const [view, setView] = useState<View>('pazienti');
  const [section, setSection] = useState<IntakeSectionId>('terapia');
  const [chartTab, setChartTab] = useState('riepilogo');
  const [query, setQuery] = useState('');
  const [therapyChecked, setTherapyChecked] = useState(false);
  const [allergyChecked, setAllergyChecked] = useState(false);
  const [hasDraft, setHasDraft] = useState(true);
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
  const matchingPatient = 'ada verdi 204'.includes(query.trim().toLocaleLowerCase('it-IT'));

  function startIntake() {
    setSection('anagrafica');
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
                <button type="button" className="ds-btn ds-btn--primary" onClick={startIntake}>
                  Nuovo ingresso
                </button>
              }
            />
            {hasDraft && (
              <section className="plist-card cdp-card" aria-labelledby="cdp-drafts">
                <h2 id="cdp-drafts">Ingressi in sospeso (1)</h2>
                <div className="cdp-line">
                  <div>
                    <strong>Lettera di dimissione · Ada Verdi</strong>
                    <p className="cdp-muted">Revisione clinica</p>
                  </div>
                  <button
                    type="button"
                    className="ds-btn ds-btn--secondary"
                    onClick={() => {
                      setNotice('');
                      setView('ingresso');
                    }}
                  >
                    Riprendi ingresso
                  </button>
                </div>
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
              {matchingPatient ? (
                <ul className="cdp-roster">
                  <li className="cdp-line">
                    <PatientIdentity patient={sample} showLocation={false} compact />
                    <span>Camera 204 · Letto A</span>
                    <span className="cdp-allergy-label">Allergia · penicilline</span>
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary"
                      onClick={() => {
                        setChartTab('riepilogo');
                        setView('cartella');
                      }}
                    >
                      Apri cartella
                    </button>
                  </li>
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
              subtitle="Ada Verdi · Revisione della lettera di dimissione"
              actions={
                <span className="cdp-allergy-label">Allergia documentata · penicilline</span>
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
                  setHasDraft(false);
                  setChartTab('riepilogo');
                  setNotice('Ingresso dimostrativo completato.');
                  setView('cartella');
                }}
                saveLabel="Salva e chiudi"
                onSave={() => {
                  setHasDraft(true);
                  setNotice('Ingresso salvato per questa prova.');
                  setView('pazienti');
                }}
                error={null}
                compactReview
              />
              <section className="cdp-card cdp-intake-body" aria-label={sectionName}>
                <h2>{sectionName}</h2>
                {section === 'anagrafica' && (
                  <PatientIdentity patient={sample} showLocation={false} compact />
                )}
                {section === 'allergie' && (
                  <>
                    <p>Penicilline · allergia documentata a pagina 1.</p>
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
                    <TherapySummary />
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
                {section === 'ingresso' && <p>Reparto A · Camera 204 · Letto A</p>}
                {section === 'riepilogo' && (
                  <p>
                    {missing.length === 0
                      ? 'Dati verificati. L’ingresso è pronto.'
                      : 'Completa le verifiche di allergia e terapia.'}
                  </p>
                )}
                {['diagnosi', 'parametri', 'moduli'].includes(section) && (
                  <p className="cdp-muted">Nessun dato richiesto per questo scenario.</p>
                )}
              </section>
            </div>
          </div>
        )}

        {view === 'cartella' && (
          <div className="cdp-stack patient-record-view">
            <PageHeader title="Ada Verdi" subtitle="Camera 204 · Letto A · Reparto A" />
            <SafetySummary openAllergies={() => setChartTab('allergie')} />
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
                  <TherapySummary />
                </>
              )}
              {chartTab === 'allergie' && (
                <>
                  <h2>Allergie</h2>
                  <p>Penicilline · documentata nella lettera di dimissione.</p>
                </>
              )}
              {chartTab === 'documenti' && (
                <>
                  <h2>Documenti</h2>
                  <details className="cdp-source">
                    <summary>Lettera di dimissione · 2 pagine</summary>
                    <p>
                      Documento dimostrativo. A pagina 1 sono riportate le allergie, a pagina 2 la
                      terapia.
                    </p>
                  </details>
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
