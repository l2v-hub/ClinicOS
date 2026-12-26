#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.argv.length > 2) {
  console.error('Uso: npm run quality-gate:clinical-workspace');
  process.exit(2);
}

const output = mkdtempSync(join(tmpdir(), 'clinicos-workspace-'));
const env = {
  ...process.env,
  VITE_API_URL: 'https://development-backend-development-a4a4.up.railway.app',
  VITE_CLINICAL_WORKSPACE: 'true',
  VITE_CLINICAL_DESIGN_PREVIEW: 'false',
  VITE_CLINICOS_WEB_MCP: 'false',
};

try {
  const result = spawnSync(
    'npm',
    ['run', 'build', '--workspace', 'frontend', '--', '--outDir', output, '--emptyOutDir'],
    { env, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(output, { recursive: true, force: true });
}
