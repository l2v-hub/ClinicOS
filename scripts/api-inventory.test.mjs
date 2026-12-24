import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractTypeScript } from './nhw/lib/typescript-extractor.mjs';
import { buildApiInventory, staticMounts } from './api-inventory.mjs';

test('backend API inventory is deterministic and includes registered app routes', () => {
  const first = buildApiInventory();
  const second = buildApiInventory();
  assert.deepEqual(first, second);
  assert.ok(first.count > 100, `expected broad backend coverage, got ${first.count}`);
  for (const expected of [
    ['GET', '/health'],
    ['GET', '/auth/status'],
    ['GET', '/patients/page'],
    ['POST', '/appointments'],
  ]) {
    assert.ok(
      first.routes.some((route) => route.method === expected[0] && route.path === expected[1]),
      `missing ${expected.join(' ')}`,
    );
  }
  assert.ok(first.routes.every((route) => route.module && route.source && route.line > 0));
});

test('route entries expose explicit coverage and auth limits', () => {
  const inventory = buildApiInventory();
  assert.ok(inventory.caveats.length > 0);
  assert.ok(inventory.routes.every((route) => typeof route.auth === 'string'));
  assert.ok(
    inventory.unmatchedSourceRoutes.some((route) => route.module.endsWith('/routes/health.ts')),
    'unmounted source route must be reported separately',
  );
  assert.ok(
    inventory.routes.every((route) => route.mountResolved),
    'published inventory should only contain statically reachable routes',
  );
  assert.ok(inventory.routes.some((route) => route.path === '/patients/:id/parameter-readings'));
  assert.ok(inventory.routes.some((route) => route.path === '/ai/extraction/jobs/:id/files'));
  assert.ok(inventory.routes.some((route) => route.path === '/skills/proactive/inbox'));
});

test('resolves nested imported router mounts from a small source fixture', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'clinicos-api-inventory-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'backend/src/routes'), { recursive: true });
  writeFileSync(
    path.join(root, 'backend/src/app.ts'),
    "import parent from './routes/parent.js'; const app = express(); app.use('/api', parent);\n",
  );
  writeFileSync(
    path.join(root, 'backend/src/routes/parent.ts'),
    "import { Router } from 'express'; import { child } from './child.js'; const router = Router(); router.use('/nested', child); router.get('/own', handler); export default router;\n",
  );
  writeFileSync(
    path.join(root, 'backend/src/routes/child.ts'),
    "import { Router } from 'express'; export const child = Router(); child.get('/item', handler);\n",
  );
  const files = [
    'backend/src/app.ts',
    'backend/src/routes/parent.ts',
    'backend/src/routes/child.ts',
  ];
  const extracted = extractTypeScript(root, files);
  const { bases } = staticMounts(root, extracted, files);
  assert.ok(bases.get('backend/src/routes/child.ts::child')?.has('/api/nested'));
});
