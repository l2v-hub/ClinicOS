// Browser happy-path E2E for the AI import flow (REQ-020).
// Drives the real SPA end-to-end: Nuovo paziente -> multi-upload -> estrazione ->
// revisione -> "Crea paziente" -> IntakeWorkspace wizard (step 3..5, therapy +
// demographic validation and therapy review, explicit allergy status #265) -> conferma ->
// paziente creato -> API persistence check -> UI reload check.
// Runs at two viewports, capturing screenshots and a Playwright trace per viewport.
// Requires backend (:3001, AI_PROVIDER=mock + mock runtime) + frontend (:5173) running.
//   node e2e/import-happy-path.mjs <outDir>
import { chromium } from 'playwright';
import { FIXTURES } from './fixtures.mjs';
import { resolve } from 'node:path';
import { randomInt } from 'node:crypto';
import CodiceFiscale from 'codice-fiscale-js';

// Overridable for local runs where the default ports are taken by a dev stack;
// CI uses the defaults (frontend :5173, backend :3001).
const FRONTEND = process.env.E2E_FRONTEND_URL ?? 'http://localhost:5173';
const BACKEND = process.env.E2E_BACKEND_URL ?? 'http://localhost:3001';
const expectClinicalWorkspace = process.env.E2E_EXPECT_CLINICAL_WORKSPACE === 'true';
if (expectClinicalWorkspace) {
  for (const address of [FRONTEND, BACKEND]) {
    const url = new URL(address);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname))
      throw new Error('Il collaudo di ingresso richiede frontend e backend locali.');
  }
  const anonymous = await fetch(`${BACKEND}/patients?limit=1`);
  if (anonymous.status !== 401 && anonymous.status !== 403)
    throw new Error(`Accesso anonimo ai pazienti: atteso rifiuto, ricevuto ${anonymous.status}.`);
}

// Clinical routes require an operator identity (requireOperator middleware); this script
// calls the API directly (outside the SPA, which attaches these itself) for setup/verification.
const OPERATOR_HEADERS = { 'X-Operator-Id': 'SEED-OP-001', 'X-Operator-Role': 'operatore' };
const outDir = process.argv[2] ?? '.';
// #265: each viewport exercises a different explicit allergy status; both must persist.
const VIEWPORTS = [
  {
    name: 'desktop',
    width: 1366,
    height: 768,
    allergyStatus: 'paziente_nega',
    allergyLabel: 'Paziente nega allergie',
  },
  {
    name: 'tablet',
    width: 1024,
    height: 768,
    allergyStatus: 'assenti',
    allergyLabel: 'Allergie assenti (verificato)',
  },
].map((viewport) => {
  // New synthetic identities per run: never delete a patient to free a hardcoded CF.
  const day = randomInt(1, 29),
    month = randomInt(1, 13),
    year = randomInt(1920, 1966);
  const dateOfBirth = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    ...viewport,
    dateOfBirth,
    cf: CodiceFiscale.compute({
      name: 'E2E',
      surname: `Sintetico_${viewport.name}`,
      gender: 'M',
      day,
      month,
      year,
      birthplace: 'Roma',
      birthplaceProvincia: 'RM',
    }),
  };
});

// Search is also the independent persistence check after patient creation.
async function searchPatients(q) {
  const res = await fetch(`${BACKEND}/patients/page/search`, {
    method: 'POST',
    headers: { ...OPERATOR_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q, limit: '20' }),
  });
  if (!res.ok) throw new Error(`Patient search failed (${res.status})`);
  const page = await res.json();
  if (!Array.isArray(page.items)) throw new Error('Patient search returned an invalid page');
  return page.items;
}

/** Navigate from the SPA root to the operator patient list. */
async function gotoPatientList(page) {
  await page.goto(FRONTEND, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(900);
  await page.getByText('Operatore', { exact: true }).click();
  if (expectClinicalWorkspace) {
    await page.locator('.app-shell--clinical-workspace').waitFor({ state: 'visible' });
  }
  await page.waitForTimeout(1300);
  await page.getByText('Pazienti').first().click();
  await page.waitForTimeout(900);
}

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}) });
let failures = 0;
try {
  for (const [index, vp] of VIEWPORTS.entries()) {
    // Each complete login/reload verifies the seeded medication catalogue. Keep two
    // independent journeys outside the same public-search rate-limit window.
    if (index > 0) await new Promise((done) => setTimeout(done, 61_000));
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await context.newPage();
    // Optional local cloud run: use the existing CSS fallback when Google Fonts is
    // unavailable. CI keeps its normal font requests and all console/HTTP assertions.
    if (process.env.QA_LOCAL_OFFLINE_FONTS === 'true') {
      if (!['localhost', '127.0.0.1'].includes(new URL(FRONTEND).hostname))
        throw new Error('Offline font substitution is restricted to local test stacks');
      await page.route('https://fonts.googleapis.com/**', (route) =>
        route.fulfill({ contentType: 'text/css', body: '' }),
      );
    }
    page.on('dialog', (d) => d.accept());
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    // AC: no relevant backend 4xx/5xx. A 409 on confirm is the *explicit* duplicate branch —
    // recorded separately and only tolerated when the UI then handles it via "Crea comunque".
    const httpFailures = [];
    let duplicate409 = 0;
    page.on('response', (r) => {
      if (r.status() < 400 || !r.url().startsWith(BACKEND)) return;
      if (r.status() === 409 && r.url().includes('/confirm')) {
        duplicate409++;
        return;
      }
      httpFailures.push(`${r.status()} ${r.url()}`);
    });
    const tag = `req020-${vp.name}`;
    const pdfName = `dimissione-sintetica-${vp.name}.pdf`;
    const lastName = `Sintetico_${vp.name}`;
    try {
      await gotoPatientList(page);
      await page.getByText('Importa dimissione').first().click();
      await page.waitForTimeout(700);

      // Multi-file upload (pdf + jpg).
      await page.setInputFiles('input[type=file][multiple]', [
        { name: pdfName, mimeType: 'application/pdf', buffer: FIXTURES.pdf },
        { name: 'foto-documento.jpg', mimeType: 'image/jpeg', buffer: FIXTURES.jpg },
      ]);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: resolve(outDir, `${tag}-1-upload.png`) });

      // Leaving an uploaded session keeps it visible without making it the next import.
      const closeImport = page.getByRole('button', { name: 'Chiudi importazione', exact: true });
      await closeImport.click();
      await page.getByRole('button', { name: 'Salva e chiudi', exact: true }).click();
      const pending = page.getByRole('button', {
        name: `Riprendi importazione · ${pdfName}`,
        exact: true,
      });
      await pending.waitFor({ state: 'visible' });
      await page.getByText('Importa dimissione').first().click();
      await page.locator('input[type=file][multiple]').waitFor({ state: 'attached' });
      const processImport = page.getByRole('button', { name: /Avvia elaborazione/i });
      if ((await processImport.count()) && (await processImport.isEnabled()))
        throw new Error('Un nuovo ingresso ha riaperto i documenti dell’importazione sospesa');
      await closeImport.click();
      await pending.click();

      // Extraction -> narrative sections review (ImportSectionsReview).
      await page.getByRole('button', { name: /Avvia elaborazione/i }).click();
      const demo = page.locator('[data-testid="srev-PATIENT_DEMOGRAPHICS"]');
      // On narrow viewports the review is single-pane tabbed (Documento | Dati ClinicOS) and
      // defaults to the document; the anagrafica form lives under "Dati ClinicOS". On wide
      // viewports both panes show. Wait for the review, then activate the data pane if tabbed.
      const dataTab = page.getByRole('tab', { name: /Dati ClinicOS/i });
      await Promise.race([
        demo.waitFor({ state: 'visible', timeout: 30000 }).catch(() => null),
        dataTab.waitFor({ state: 'visible', timeout: 30000 }).catch(() => null),
      ]);
      if (
        !(await demo.isVisible().catch(() => false)) &&
        (await dataTab.isVisible().catch(() => false))
      ) {
        await dataTab.click().catch(() => {});
      }
      await demo.waitFor({ state: 'visible', timeout: 30000 });
      await page.screenshot({ path: resolve(outDir, `${tag}-2-review.png`) });

      // Modifica: fill the required anagrafica fields (synthetic; the mock extraction is empty).
      // Field order (ANAG_PREFILL): Nome, Cognome, Data di nascita(type=date), Sesso,
      // Codice fiscale, Indirizzo, Telefono, Email — text inputs: 0=Nome 1=Cognome 2=Sesso 3=CF.
      await demo.locator('input[type=text]').nth(0).fill('E2E'); // Nome
      await demo.locator('input[type=text]').nth(1).fill(lastName); // Cognome (unique per viewport)
      await demo.locator('input[type=date]').first().fill(vp.dateOfBirth); // Data di nascita
      await demo.locator('input[type=text]').nth(3).fill(vp.cf); // #294: CF (chiave univoca)
      await page.waitForTimeout(300);
      await page.screenshot({ path: resolve(outDir, `${tag}-3-prefilled.png`) });

      // "Crea paziente" hands off to the IntakeWorkspace, now a single page with a section index
      // (HMI 1): every section is on the same page.
      await page.getByRole('button', { name: /Crea paziente/i }).click();
      await page
        .locator('[data-testid="intake-section-terapia"]')
        .waitFor({ state: 'visible', timeout: 15000 });
      if (vp.name === 'tablet') {
        await page
          .locator('[data-testid="intake-document-panel"][data-layout="overlay"]')
          .waitFor({ state: 'hidden' });
      }

      // #265: the allergy selection must actually update the draft. Before the fix the button
      // rendered but aria-checked never flipped and the "non documentato" hint never cleared.
      const statusBtn = page.locator(`[data-testid="allergy-status-${vp.allergyStatus}"]`);
      await statusBtn.click();
      await page.waitForFunction(
        (s) =>
          document
            .querySelector(`[data-testid="allergy-status-${s}"]`)
            ?.getAttribute('aria-checked') === 'true',
        vp.allergyStatus,
        { timeout: 5000 },
      );
      const undocumented = await page
        .locator('[data-testid="allergy-undocumented"]')
        .isVisible()
        .catch(() => false);
      if (undocumented)
        throw new Error(
          'allergy status selected but "non documentato" hint still shown — draft not updated',
        );

      // #235 gate: explicit therapy acceptance (empty therapy in the mock fixture).
      // Conferma = interruttore nella testata della sezione Terapia (aria-pressed).
      await page.locator('[data-testid="accept-therapy"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="accept-therapy"]')?.getAttribute('aria-pressed') ===
          'true',
        null,
        { timeout: 5000 },
      );
      await page.waitForTimeout(700); // allow the debounced autosave to flush
      await page.screenshot({ path: resolve(outDir, `${tag}-4-step3-clinica.png`) });

      // The current intake validates demographics directly and exposes pending document
      // proposals separately. Verify the handoff retained all identity fields instead of
      // waiting for the removed demographic-acceptance toggle.
      const anagrafica = page.getByTestId('intake-section-anagrafica');
      const showDemographics = anagrafica.getByRole('button', { name: 'Mostra dati anagrafici' });
      if (await showDemographics.isVisible()) await showDemographics.click();
      await anagrafica.locator('input').first().waitFor({ state: 'visible' });
      for (const value of ['E2E', lastName, vp.dateOfBirth, vp.cf]) {
        if (
          !(await anagrafica
            .locator('input')
            .evaluateAll(
              (inputs, expected) => inputs.some((input) => input.value === expected),
              value,
            ))
        )
          throw new Error(`Intake demographic handoff lost ${value}`);
      }
      await page
        .locator('[data-testid="intake-missing"]', { hasText: 'Pronto per la creazione' })
        .waitFor({ state: 'visible', timeout: 10000 });
      await page.screenshot({ path: resolve(outDir, `${tag}-5-riepilogo.png`) });
      await page
        .locator('.intake-index__actions')
        .getByRole('button', { name: /Crea paziente/i })
        .click();

      // Outcome: wizard closes on success, or the explicit duplicate branch appears (AC4).
      const wizardHeader = page.locator('[data-testid="patient-intake-header"]');
      const dupBtn = page.getByRole('button', { name: /Crea comunque/i });
      await Promise.race([
        wizardHeader.waitFor({ state: 'hidden', timeout: 20000 }).catch(() => null),
        dupBtn.waitFor({ state: 'visible', timeout: 20000 }).catch(() => null),
      ]);
      let dupHandled = false;
      if (await dupBtn.isVisible().catch(() => false)) {
        console.log(`${tag}: duplicate detected — confirming explicitly via "Crea comunque"`);
        await page.screenshot({ path: resolve(outDir, `${tag}-6-duplicate.png`) });
        await dupBtn.click();
        await wizardHeader.waitFor({ state: 'hidden', timeout: 20000 });
        dupHandled = true;
      } else if (duplicate409 > 0) {
        throw new Error('confirm returned 409 but the duplicate branch UI never appeared');
      }
      await wizardHeader.waitFor({ state: 'hidden', timeout: 5000 });
      await page.waitForTimeout(1200); // list refresh
      await page.screenshot({ path: resolve(outDir, `${tag}-7-created.png`) });

      // ── API persistence (AC2/AC5): the patient exists and the cartella carries the status ──
      const patients = await searchPatients(vp.cf);
      const created = patients.find((p) => p.firstName === 'E2E' && p.lastName === lastName);
      if (!created)
        throw new Error(`API check failed: patient E2E ${lastName} not found in /patients`);
      const cartellaRes = await fetch(`${BACKEND}/patients/${created.id}/cartella`, {
        headers: OPERATOR_HEADERS,
      });
      if (!cartellaRes.ok)
        throw new Error(
          `API check failed: GET /patients/${created.id}/cartella -> ${cartellaRes.status}`,
        );
      const cartella = await cartellaRes.json();
      const persisted = cartella?.data?.allergieStatus;
      if (persisted !== vp.allergyStatus) {
        throw new Error(
          `API check failed: cartella.allergieStatus=${JSON.stringify(persisted)} — expected '${vp.allergyStatus}'`,
        );
      }
      // AC3: the explicit-absent statuses must not co-exist with a recorded allergy list.
      const allergie = Array.isArray(cartella?.data?.allergie) ? cartella.data.allergie : [];
      if (vp.allergyStatus !== 'presenti' && allergie.length > 0) {
        throw new Error(
          `API check failed: status '${vp.allergyStatus}' with ${allergie.length} allergie recorded — ambiguous clinical state`,
        );
      }
      console.log(
        `${tag}: API persistence OK — patient ${created.id} allergieStatus='${persisted}'`,
      );

      // ── UI after reload (AC2/AC5): list shows the patient; detail shows the status ──
      await gotoPatientList(page);
      await page.getByText(lastName).first().waitFor({ state: 'visible', timeout: 15000 });
      await page.getByText(lastName).first().click();
      await page.getByRole('tab', { name: /^Clinica/ }).click();
      const allergySummary = page.locator('[data-chart-anchor="allergie"]');
      await allergySummary.waitFor({ state: 'visible', timeout: 15000 });
      const savedSummary = allergySummary.getByText(vp.allergyLabel, { exact: true });
      await savedSummary.waitFor({ state: 'visible', timeout: 15000 });
      await page.screenshot({ path: resolve(outDir, `${tag}-8-reload-detail.png`) });
      // The saved radio and status hint live in the actual allergy editor dialog, opened from
      // the rendered empty-list summary. Keep this real user action scoped to that summary.
      await allergySummary.getByRole('button', { name: 'Verifica', exact: true }).click();
      const allergyDialog = page.getByRole('dialog', { name: 'Allergie e Intolleranze' });
      await allergyDialog.waitFor({ state: 'visible', timeout: 15000 });
      const savedStatus = allergyDialog.locator(
        `[data-testid="allergy-status-${vp.allergyStatus}"]`,
      );
      await savedStatus.waitFor({ state: 'visible', timeout: 15000 });
      if ((await savedStatus.getAttribute('aria-checked')) !== 'true')
        throw new Error('Saved allergy status is not selected in the editor after reload');
      const savedHintId = vp.allergyStatus === 'assenti' ? 'allergy-none' : 'allergy-denied';
      const savedHint = allergyDialog.locator(`[data-testid="${savedHintId}"]`);
      await savedHint.waitFor({ state: 'visible', timeout: 15000 });
      const expectedHint =
        vp.allergyStatus === 'assenti'
          ? 'Allergie assenti — verificato dall’operatore.'
          : 'Paziente nega allergie';
      const actualHint = (await savedHint.textContent())?.replace(/\s+/g, ' ').trim();
      if (actualHint !== expectedHint)
        throw new Error(
          `Saved allergy hint after reload was '${actualHint}', expected '${expectedHint}'`,
        );
      await page.screenshot({ path: resolve(outDir, `${tag}-9-reload-allergies-dialog.png`) });
      console.log(
        `${tag}: UI-after-reload OK — summary '${vp.allergyLabel}', editor aria-checked=true, hint='${expectedHint}'`,
      );

      // The handled duplicate branch legitimately produces ONE browser console entry for the
      // expected 409 confirm response ("Failed to load resource ... 409"); every other console
      // error still fails the run.
      const relevantErrors = errors.filter((t) => !(dupHandled && /\b409\b/.test(t)));
      if (relevantErrors.length) {
        throw new Error(`console errors detected (${relevantErrors.length}): ${relevantErrors[0]}`);
      }
      if (httpFailures.length) {
        throw new Error(`relevant backend HTTP failures: ${httpFailures.join(' | ')}`);
      }
      console.log(`${tag}: created=true consoleErrors=0 httpFailures=0`);
    } catch (err) {
      failures++;
      const message = `${tag} FAILED: ${err.message}`;
      console.error(message);
      if (process.env.GITHUB_ACTIONS === 'true') {
        const escaped = message
          .replaceAll('%', '%25')
          .replaceAll('\r', '%0D')
          .replaceAll('\n', '%0A');
        console.error(`::error::${escaped}`);
      }
      await page.screenshot({ path: resolve(outDir, `${tag}-FAIL.png`) }).catch(() => {});
    } finally {
      await context.tracing.stop({ path: resolve(outDir, `${tag}-trace.zip`) }).catch(() => {});
      await context.close();
    }
  }
} finally {
  await browser.close();
}
// AC5: missing persistence (or any failed gate above) terminates non-zero.
process.exit(failures ? 1 : 0);
