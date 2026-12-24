import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const legacy = resolve('comparison-legacy');
const output = resolve('dist');
const api = 'https://clinicos-backend-production-df88.up.railway.app';

if (!existsSync(resolve(legacy, 'vite.config.ts'))) {
  throw new Error('La release richiede il sorgente della versione attuale.');
}
if (process.env.VITE_API_URL?.trim().replace(/\/$/, '') !== api) {
  throw new Error('Entrambe le versioni devono usare il backend attuale.');
}

const flags = {
  ...process.env,
  VITE_API_URL: api,
  VITE_CLINICOS_WEB_MCP: 'false',
  VITE_CLINICAL_DESIGN_PREVIEW: 'false',
};

function build(cwd, args, env) {
  const result = spawnSync('npm', args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build fallita in ${cwd}`);
}

build(legacy, ['run', 'build', '--', '--outDir', output, '--emptyOutDir'], {
  ...flags,
  VITE_CLINICAL_WORKSPACE: 'false',
  CLINICOS_NEW_UI_BUILD: 'false',
});

build(
  process.cwd(),
  ['run', 'build', '--', '--outDir', resolve(output, 'NewUI'), '--emptyOutDir'],
  {
    ...flags,
    VITE_CLINICAL_WORKSPACE: 'true',
    CLINICOS_NEW_UI_BUILD: 'true',
  },
);
