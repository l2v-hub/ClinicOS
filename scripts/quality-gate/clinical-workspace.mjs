#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const ISOLATED_API = 'https://development-backend-development-a4a4.up.railway.app';
const args = process.argv.slice(2);
const value = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const target = value('target') ?? 'local';
const evidencePath = value('evidence');
const allowedTargets = new Set(['local', 'preview']);

function fail(message) {
  console.error(`Clinical workspace gate: ${message}`);
  process.exit(1);
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(
    'Usage: npm run quality-gate:clinical-workspace -- [--target=local|preview] [--evidence=PATH]',
  );
  process.exit(0);
}
if (!allowedTargets.has(target)) fail(`unknown target "${target}" (use local or preview)`);
if (process.env.VITE_CLINICAL_DESIGN_PREVIEW === 'true') {
  fail('VITE_CLINICAL_DESIGN_PREVIEW=true is unsafe for the clinical workspace build.');
}
if (process.env.VITE_CLINICOS_WEB_MCP === 'true') {
  fail('VITE_CLINICOS_WEB_MCP=true is forbidden for hosted builds.');
}
if (process.env.VERCEL_ENV === 'production' || process.env.VERCEL_TARGET_ENV === 'production') {
  fail('refusing to build inside a production Vercel deployment context.');
}

function run(label, command, commandArgs, env) {
  console.log(`\n[clinical-workspace] ${label}`);
  const result = spawnSync(command, commandArgs, { cwd: process.cwd(), env, stdio: 'inherit' });
  if (result.error) fail(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${label} failed (exit ${result.status ?? 'unknown'}).`);
}

function gitHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (result.status !== 0) fail('cannot read source SHA from git HEAD.');
  return result.stdout.trim();
}

const required = [];
const add = (key, persona, route, expectedOutcome = 'allowed', extra = {}) =>
  required.push({
    key,
    persona,
    route,
    expectedOutcome,
    authenticated: persona !== 'unauthenticated',
    ...extra,
  });
const roleRoutes = {
  doctor: [
    'operator-dashboard',
    'pazienti',
    'dettaglio-paziente',
    'nuovo-ingresso',
    'consegne',
    'note',
    'agenda-operatore',
    'terapie',
    'parametri-multipaziente',
    'anagrafica-farmaci',
  ],
  nurse: [
    'operator-dashboard',
    'pazienti',
    'dettaglio-paziente',
    'consegne',
    'note',
    'agenda-operatore',
    'terapie',
    'parametri-multipaziente',
    'anagrafica-farmaci',
  ],
  oss: [
    'operator-dashboard',
    'pazienti',
    'dettaglio-paziente',
    'consegne',
    'note',
    'agenda-operatore',
  ],
  supervisor: [
    'operator-dashboard',
    'pazienti',
    'dettaglio-paziente',
    'consegne',
    'note',
    'agenda-operatore',
    'terapie',
    'parametri-multipaziente',
  ],
};
for (const [persona, routes] of Object.entries(roleRoutes)) {
  for (const route of routes) add(`${persona}:${route}`, persona, route);
}
for (const route of [
  'admin-dashboard',
  'gestione-operatori',
  'agenda-admin',
  'posti-letto',
  'orari-operatori',
  'ruoli-permessi',
]) {
  add(`admin:${route}`, 'admin', route);
}
for (const [key, route] of [
  ['new-intake', 'nuovo-ingresso'],
  ['patient-draft-save', 'dettaglio-paziente'],
  ['therapy-administration', 'terapie'],
  ['insulin-administration', 'terapie'],
  ['allergy-review', 'dettaglio-paziente'],
  ['document-access', 'dettaglio-paziente'],
  ['appointment-create', 'agenda-operatore'],
  ['patient-import', 'nuovo-ingresso'],
])
  add(`workflow:${key}`, 'nurse', route, 'allowed', { workflow: key });
for (const viewport of ['desktop', 'tablet']) {
  for (const persona of ['doctor', 'nurse', 'oss', 'supervisor']) {
    add(`ux:${viewport}:${persona}`, persona, 'operator-dashboard', 'allowed', { viewport });
  }
}
add('admin:ux:desktop', 'admin', 'admin-dashboard', 'allowed', { viewport: 'desktop' });
add('admin:ux:tablet', 'admin', 'admin-dashboard', 'allowed', { viewport: 'tablet' });
add('deny:unauthenticated:patients', 'unauthenticated', 'pazienti', 'denied');
add('deny:unauthenticated:admin', 'unauthenticated', 'admin-dashboard', 'denied');
for (const route of ['gestione-operatori', 'posti-letto', 'ruoli-permessi']) {
  add(`deny:operator:${route}`, 'nurse', route, 'denied');
}

let evidence;
let sourceSha;
if (target === 'preview') {
  if (!evidencePath) fail('preview requires --evidence=<authenticated-matrix.json>.');
  try {
    evidence = JSON.parse(readFileSync(path.resolve(evidencePath), 'utf8'));
  } catch (error) {
    fail(`cannot read evidence JSON: ${error.message}`);
  }
  sourceSha = gitHead();
  if (evidence.sourceSha !== sourceSha)
    fail(`evidence sourceSha must match current HEAD (${sourceSha}).`);
  if (
    evidence.appMode !== 'clinical-workspace' ||
    evidence.authenticated !== true ||
    evidence.webMcpEnabled !== false
  ) {
    fail(
      'preview evidence must identify clinical-workspace, authenticated: true, and webMcpEnabled: false.',
    );
  }
  let candidate;
  try {
    candidate = new URL(evidence.candidateOrigin);
  } catch {
    fail('candidateOrigin must be a valid HTTPS origin.');
  }
  if (
    candidate.protocol !== 'https:' ||
    candidate.origin !== evidence.candidateOrigin.replace(/\/$/, '') ||
    !/^clinicos-development-isolated-[a-z0-9-]+\.vercel\.app$/.test(candidate.hostname)
  ) {
    fail('candidateOrigin must match https://clinicos-development-isolated-*.vercel.app.');
  }
  if (!Array.isArray(evidence.runs)) fail('evidence.runs must be an array.');
  const byKey = new Map();
  for (const run of evidence.runs) {
    if (!run || typeof run.key !== 'string' || byKey.has(run.key))
      fail('every evidence key must be present at most once.');
    byKey.set(run.key, run);
  }
  for (const { key, persona, route, authenticated: expectedAuth, expectedOutcome } of required) {
    const run = byKey.get(key);
    if (!run) fail(`missing required matrix key: ${key}.`);
    if (
      run.persona !== persona ||
      run.route !== route ||
      run.authenticated !== expectedAuth ||
      run.expectedOutcome !== expectedOutcome ||
      run.result !== 'pass' ||
      typeof run.runId !== 'string' ||
      !run.runId.trim()
    ) {
      fail(
        `matrix key ${key} needs persona=${persona}, route=${route}, authenticated=${expectedAuth}, expectedOutcome=${expectedOutcome}, result=pass, and a runId.`,
      );
    }
    if (
      required.find((item) => item.key === key).viewport &&
      run.viewport !== required.find((item) => item.key === key).viewport
    )
      fail(`matrix key ${key} has the wrong viewport.`);
    if (
      required.find((item) => item.key === key).workflow &&
      run.workflow !== required.find((item) => item.key === key).workflow
    )
      fail(`matrix key ${key} has the wrong workflow.`);
  }
  const runIds = required.map(({ key }) => byKey.get(key).runId.trim());
  if (new Set(runIds).size !== runIds.length)
    fail('each required matrix entry must reference a distinct runId.');
}

const tempOutput = mkdtempSync(path.join(os.tmpdir(), 'clinicos-workspace-'));
const env = {
  ...process.env,
  VITE_CLINICAL_WORKSPACE: 'true',
  VITE_CLINICAL_DESIGN_PREVIEW: 'false',
  VITE_CLINICOS_WEB_MCP: 'false',
  VITE_API_URL: ISOLATED_API,
};
try {
  run(
    'TypeScript project build',
    'npm',
    ['exec', '--workspace', 'frontend', '--', 'tsc', '-b', 'tsconfig.json'],
    env,
  );
  run(
    'isolated true clinical workspace build',
    'npm',
    [
      'exec',
      '--workspace',
      'frontend',
      '--',
      'vite',
      'build',
      '.',
      '--config',
      'vite.config.ts',
      '--outDir',
      tempOutput,
      '--emptyOutDir',
    ],
    env,
  );
  run('frontend local test suite', 'npm', ['test', '-w', 'frontend'], env);
} finally {
  rmSync(tempOutput, { recursive: true, force: true });
}
console.log(
  `\n[clinical-workspace] ${target} checks passed${sourceSha ? ` for ${sourceSha}` : ''}.`,
);
