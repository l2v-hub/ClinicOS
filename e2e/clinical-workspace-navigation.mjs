// Mocked navigation parity smoke for the current ClinicOS shell and the clinical workspace.
// Every API request is intercepted in the browser. Results describe UI navigation only; they do
// not verify auth, backend behavior, persistence, or provider deployments.
// Usage: node e2e/clinical-workspace-navigation.mjs

import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const frontendRoot = resolve(root, 'frontend');
const API_ORIGIN = 'http://127.0.0.1:3999';
const identity = {
  id: 'SIM-DOCTOR-1',
  name: 'Medico sintetico',
  ruolo: 'doctor',
  roleId: 'doctor',
  roleLabel: 'Medico',
  roleDescription: 'Profilo medico sintetico per smoke UI',
};

const envKeys = [
  'VITE_API_URL',
  'VITE_CLINICAL_WORKSPACE',
  'VITE_CLINICAL_DESIGN_PREVIEW',
  'VITE_CLINICOS_WEB_MCP',
  'VERCEL_ENV',
  'VERCEL_TARGET_ENV',
];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const outcomes = [];
const unexpectedRequests = [];
const pageErrors = [];

function record(variant, viewport, check, ok, detail = '') {
  const result = { variant, viewport, check, ok: Boolean(ok), ...(detail ? { detail } : {}) };
  outcomes.push(result);
  console.log(
    `${result.ok ? 'PASS' : 'FAIL'} ${variant}/${viewport}: ${check}${detail ? ` — ${detail}` : ''}`,
  );
  assert.ok(result.ok, `${variant}/${viewport}: ${check}${detail ? ` (${detail})` : ''}`);
}

async function unusedPort() {
  const server = createNetServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  await new Promise((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose())),
  );
  return address.port;
}

function json(route, body, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    },
    body: JSON.stringify(body),
  });
}

async function mockEveryRequest(page, frontendOrigin) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === frontendOrigin) return route.continue();

    // External fonts are made inert locally. Any other non-API origin fails closed.
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (url.origin !== API_ORIGIN) {
      unexpectedRequests.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort('blockedbyclient');
    }

    const pathname = url.pathname;
    const method = request.method();
    if (method === 'OPTIONS')
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (method === 'GET' && pathname === '/auth/status') {
      return json(route, {
        mode: 'demo',
        temporaryDemo: true,
        simulator: true,
        syntheticOnly: true,
        expiresAt: null,
      });
    }
    if (method === 'GET' && pathname === '/auth/simulator/identities') {
      return json(route, { identities: [identity] });
    }
    if (method === 'POST' && pathname === '/auth/simulator/session') {
      return json(route, { token: 'synthetic-ui-smoke-token' });
    }
    if (method === 'POST' && pathname === '/auth/simulator/logout')
      return json(route, { ok: true });
    if (method === 'GET' && pathname === '/auth/me') {
      return json(route, {
        id: identity.id,
        role: 'doctor',
        appRole: 'doctor',
        roleLabel: 'Medico',
        uiShell: 'operator',
        policyVersion: 1,
        authMode: 'demo',
        temporaryDemo: true,
      });
    }

    if (method === 'GET' && pathname === '/intake/drafts' && url.searchParams.has('includePending'))
      return json(route, { drafts: [], pending: [] });

    // Navigation screens can ask for read-model data on entry. Empty synthetic collections are
    // enough for this smoke. No write request is allowed to pass through to a real service.
    const body = method === 'GET' ? [] : { ok: true };
    return json(route, body);
  });
}

async function launchFrontend(clinicalWorkspace) {
  const port = await unusedPort();
  process.env.VITE_API_URL = API_ORIGIN;
  process.env.VITE_CLINICAL_WORKSPACE = clinicalWorkspace ? 'true' : 'false';
  delete process.env.VITE_CLINICAL_DESIGN_PREVIEW;
  delete process.env.VITE_CLINICOS_WEB_MCP;
  delete process.env.VERCEL_ENV;
  delete process.env.VERCEL_TARGET_ENV;

  const server = await createServer({
    configFile: resolve(frontendRoot, 'vite.config.ts'),
    root: frontendRoot,
    server: { host: '127.0.0.1', port, strictPort: true, open: false },
    clearScreen: false,
  });
  await server.listen();
  return { server, url: `http://127.0.0.1:${port}/` };
}

async function exerciseViewport(browser, variant, frontendUrl, viewportName, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => pageErrors.push(`${variant}/${viewportName}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error')
      pageErrors.push(`${variant}/${viewportName}: console ${message.text()}`);
  });
  await mockEveryRequest(page, new URL(frontendUrl).origin);
  await page.goto(frontendUrl, { waitUntil: 'domcontentloaded' });

  await page
    .getByRole('button', { name: /Medico sintetico/ })
    .click({ timeout: 20_000, force: true });
  const navigation = page.getByRole('navigation', { name: 'Navigazione principale' });
  await navigation.waitFor({ state: 'visible' });
  await page.waitForFunction(() => location.hash === '#/operator-dashboard');
  record(variant, viewportName, 'synthetic session reached operator dashboard', true);

  const skipLink = page.getByRole('link', { name: 'Vai al contenuto' });
  if (variant === 'clinical-workspace') {
    record(variant, viewportName, 'keyboard skip link is present', (await skipLink.count()) === 1);
    await skipLink.focus();
    record(
      variant,
      viewportName,
      'skip link focus is visible',
      await skipLink.evaluate((el) => {
        const style = getComputedStyle(el);
        return el === document.activeElement && style.transform === 'matrix(1, 0, 0, 1, 0, 0)';
      }),
    );
    await page.keyboard.press('Enter');
    record(
      variant,
      viewportName,
      'skip link moves focus to main content',
      await page.locator('#clinical-content').evaluate((el) => el === document.activeElement),
    );
  } else {
    record(
      variant,
      viewportName,
      'current shell has no workspace skip link',
      (await skipLink.count()) === 0,
    );
  }

  if (viewport.width < 1024) {
    const menu = page.getByRole('button', { name: 'Apri menu' });
    await menu.click();
    record(
      variant,
      viewportName,
      'tablet menu opens the navigation drawer',
      (await page.getByRole('button', { name: 'Chiudi menu' }).getAttribute('aria-expanded')) ===
        'true',
    );
  }

  const patients = navigation.getByRole('button', { name: 'Pazienti' });
  await patients.focus();
  record(
    variant,
    viewportName,
    'navigation control receives keyboard focus',
    await patients.evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash === '#/pazienti');
  record(variant, viewportName, 'Enter navigates to Pazienti', true);

  const therapy = navigation.getByRole('button', { name: 'Terapia' });
  await therapy.focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => location.hash === '#/terapie');
  record(variant, viewportName, 'Space navigates to Terapia', true);

  if (viewport.width < 1024) await page.getByRole('button', { name: 'Apri menu' }).click();
  const parameters = navigation.getByRole('button', { name: 'Parametri' });
  await parameters.click();
  await page.waitForFunction(() => location.hash === '#/parametri-multipaziente');
  record(variant, viewportName, 'pointer click navigates to Parametri', true);

  if (viewport.width < 1024) {
    record(
      variant,
      viewportName,
      'tablet drawer closes after selecting a destination',
      (await page.locator('.topbar-hamburger').getAttribute('aria-expanded')) === 'false',
    );
  }

  await context.close();
}

let browser;
try {
  browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
    args: ['--no-sandbox'],
  });

  for (const [variant, clinicalWorkspace] of [
    ['current', false],
    ['clinical-workspace', true],
  ]) {
    const { server, url } = await launchFrontend(clinicalWorkspace);
    try {
      await exerciseViewport(browser, variant, url, 'desktop', { width: 1440, height: 900 });
      await exerciseViewport(browser, variant, url, 'tablet', { width: 820, height: 1180 });
    } finally {
      await server.close();
    }
  }
} finally {
  await browser?.close();
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

assert.deepEqual(
  unexpectedRequests,
  [],
  `unexpected external requests: ${unexpectedRequests.join(', ')}`,
);
assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join('; ')}`);
console.log(
  JSON.stringify(
    {
      status: 'passed',
      scope: 'mocked frontend navigation parity only',
      backendRequests: 'all intercepted with synthetic fixtures',
      variants: ['current', 'clinical-workspace'],
      viewports: ['desktop', 'tablet'],
      checks: outcomes.length,
      unexpectedRequests,
      pageErrors,
    },
    null,
    2,
  ),
);
