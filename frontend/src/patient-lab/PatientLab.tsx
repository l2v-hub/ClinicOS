import { useState } from 'react';
import './patient-lab.css';

const sections = ['Ingresso', 'Cartella', 'Anagrafica', 'Documenti', 'Visite', 'Report'] as const;
type Section = (typeof sections)[number];

const checks = [
  {
    title: 'Identità del paziente',
    detail: 'Ada Verdi · nata il 14 maggio 1949',
    source: 'Pagina 1 · Anagrafica',
    note: 'Confronta nome e data di nascita con la lettera.',
  },
  {
    title: 'Allergie',
    detail: 'Allergia documentata · penicilline',
    source: 'Pagina 1 · Allergie',
    note: 'La lettera riporta un’allergia alle penicilline.',
  },
  {
    title: 'Terapia alla dimissione',
    detail: 'Collirio dimostrativo · 1 goccia alle 21:00 · entrambi gli occhi',
    source: 'Pagina 2 · Terapia consigliata',
    note: 'La dose è una goccia. I 5 mL indicano il volume del flacone. Il riscontro AIFA/RCP è simulato.',
  },
  {
    title: 'Scala insulinica',
    detail: '2 fasce glicemiche · esempio sintetico',
    source: 'Pagina 3 · Schema insulinico',
    note: 'Controlla ogni fascia e la corrispondenza tra soglia, unità e dose.',
  },
];

function InsulinExample() {
  return (
    <table>
      <caption>Scala insulinica dimostrativa</caption>
      <thead>
        <tr>
          <th scope="col">Glicemia (mg/dL)</th>
          <th scope="col">Dose riportata</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>150–199</td>
          <td>2 unità</td>
        </tr>
        <tr>
          <td>200–249</td>
          <td>4 unità</td>
        </tr>
      </tbody>
    </table>
  );
}

export default function PatientLab() {
  const [section, setSection] = useState<Section>('Ingresso');
  const [selected, setSelected] = useState<number | null>(0);
  const [verified, setVerified] = useState<number[]>([]);
  const [document, setDocument] = useState(false);
  const [report, setReport] = useState(false);
  const [created, setCreated] = useState(false);

  function verify(index: number) {
    const next = [...verified, index];
    setVerified(next);
    const remaining = checks.findIndex((_, i) => !next.includes(i));
    setSelected(remaining === -1 ? null : remaining);
  }

  return (
    <div className="patient-lab">
      <a
        className="pl-skip"
        href="#pl-content"
        onClick={(event) => {
          event.preventDefault();
          window.document.getElementById('pl-content')?.focus();
        }}
      >
        Vai al contenuto
      </a>
      <header className="pl-top">
        <strong>ClinicOS</strong>
        <span>Prototipo con dati sintetici</span>
      </header>
      <div className="pl-layout">
        <aside className="pl-sidebar">
          <div className="pl-identity">
            <span className="pl-monogram" aria-hidden="true">
              AV
            </span>
            <div>
              <h1>Ada Verdi</h1>
              <p>14 maggio 1949</p>
            </div>
          </div>
          <div className="pl-alert">
            <strong>Allergia</strong>
            <span>Penicilline</span>
          </div>
          <nav aria-label="Scheda paziente">
            {sections.map((entry) => (
              <button
                key={entry}
                type="button"
                aria-current={section === entry ? 'page' : undefined}
                onClick={() => setSection(entry)}
              >
                {entry}
              </button>
            ))}
          </nav>
        </aside>
        <main id="pl-content" tabIndex={-1} className="pl-main">
          {section === 'Ingresso' ? (
            <>
              <div className="pl-heading">
                <div>
                  <h2>Revisione dell’ingresso</h2>
                  <p>Lettera di dimissione · 3 pagine</p>
                </div>
                <button type="button" onClick={() => setDocument(true)}>
                  Apri lettera
                </button>
              </div>
              <div className="pl-progress" aria-live="polite">
                <strong>
                  {verified.length} di {checks.length} verifiche
                </strong>
                <progress
                  aria-label="Verifiche completate"
                  value={verified.length}
                  max={checks.length}
                />
              </div>
              {checks.map((check, index) => (
                <article key={check.title} className="pl-card">
                  <button
                    type="button"
                    className="pl-row"
                    aria-expanded={selected === index}
                    aria-controls={`pl-check-${index}`}
                    onClick={() => setSelected(selected === index ? null : index)}
                  >
                    <span>
                      <strong>{check.title}</strong>
                      <small>{check.detail}</small>
                    </span>
                    <span className={verified.includes(index) ? 'pl-done' : 'pl-pending'}>
                      {verified.includes(index) ? 'Verificato' : 'Da verificare'}
                    </span>
                  </button>
                  <div id={`pl-check-${index}`} hidden={selected !== index} className="pl-check">
                    <p>{check.note}</p>
                    {index === 3 && <InsulinExample />}
                    <div className="pl-actions">
                      <button type="button" onClick={() => setDocument(true)}>
                        {check.source}
                      </button>
                      {!verified.includes(index) && (
                        <button type="button" className="pl-primary" onClick={() => verify(index)}>
                          Conferma verifica
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
              <footer className="pl-actions">
                <span>
                  {created
                    ? 'Cartella dimostrativa creata'
                    : 'Conferma i dati prima di aprire la cartella.'}
                </span>
                <button
                  type="button"
                  className="pl-primary"
                  disabled={verified.length !== checks.length}
                  onClick={() => {
                    setCreated(true);
                    setSection('Cartella');
                  }}
                >
                  Apri cartella
                </button>
              </footer>
            </>
          ) : (
            <>
              <div className="pl-heading">
                <h2>{section === 'Cartella' ? 'Riepilogo clinico' : section}</h2>
              </div>
              {section === 'Cartella' && (
                <>
                  <article className="pl-card pl-content">
                    <h3>Terapia programmata</h3>
                    <p>{checks[2].detail}</p>
                    <InsulinExample />
                  </article>
                  <article className="pl-card pl-content">
                    <h3>Al bisogno</h3>
                    <p>Analgesico dimostrativo · se dolore · indicazione sintetica</p>
                  </article>
                  <article className="pl-card pl-content">
                    <h3>Terapia domiciliare</h3>
                    <p>Disponibile nella lettera di dimissione, nello storico.</p>
                  </article>
                </>
              )}
              {section === 'Anagrafica' && (
                <article className="pl-card pl-content">
                  <dl>
                    <dt>Nome e cognome</dt>
                    <dd>Ada Verdi</dd>
                    <dt>Data di nascita</dt>
                    <dd>14 maggio 1949</dd>
                    <dt>Allergie documentate</dt>
                    <dd>Penicilline</dd>
                  </dl>
                </article>
              )}
              {section === 'Documenti' && (
                <article className="pl-card pl-content">
                  <h3>Lettera di dimissione</h3>
                  <p>3 pagine · documento di prova</p>
                  <button type="button" onClick={() => setDocument(true)}>
                    Apri lettera
                  </button>
                </article>
              )}
              {section === 'Visite' && (
                <article className="pl-card pl-content">
                  <h3>Prossima visita</h3>
                  <p>Controllo programmato · 14 dicembre, ore 10:30</p>
                  <h3>Storico</h3>
                  <p>Colloquio d’ingresso · 7 dicembre</p>
                </article>
              )}
              {section === 'Report' && (
                <article className="pl-card pl-content">
                  <h3>Report di ingresso</h3>
                  <p>
                    {verified.length} verifiche completate su {checks.length}
                  </p>
                  <button type="button" onClick={() => setReport(!report)} aria-expanded={report}>
                    Riepilogo verifiche
                  </button>
                  {report && (
                    <ul>
                      {checks.map((item, index) => (
                        <li key={item.title}>
                          {item.title} · {verified.includes(index) ? 'Verificato' : 'Da verificare'}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              )}
            </>
          )}
        </main>
      </div>
      {document && (
        <dialog
          ref={(dialog) => {
            if (dialog && !dialog.open) dialog.showModal();
          }}
          className="pl-document"
          aria-labelledby="pl-document-title"
          onClose={() => setDocument(false)}
        >
          <div className="pl-heading">
            <h2 id="pl-document-title">Lettera di dimissione</h2>
            <button
              type="button"
              onClick={(event) => event.currentTarget.closest('dialog')?.close()}
            >
              Chiudi
            </button>
          </div>
          {checks.map((check) => (
            <section key={check.title}>
              <h3>{check.source}</h3>
              <p>{check.detail}</p>
            </section>
          ))}
          <InsulinExample />
        </dialog>
      )}
    </div>
  );
}
