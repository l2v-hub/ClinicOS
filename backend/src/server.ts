import { startNightlyAifaRefresh } from './services/farmaci/refresh.js';
import app from './app.js';
import { publicStatus } from './ai/config.js';
import { validateDeploymentConfig } from './lib/deployment.js';
import { markShuttingDown } from './lib/readiness.js';
import { sweepExpiredJobs } from './ai/upload/job-service.js';
import { startWorker } from './ai/upload/worker.js';

const DEFAULT_PORT = 3001;

const parsePort = (value: string | undefined): number => {
  if (!value) {
    return DEFAULT_PORT;
  }

  const parsed = Number.parseInt(value, 10);

  if (Number.isNaN(parsed) || parsed <= 0) {
    return DEFAULT_PORT;
  }

  return parsed;
};

const port = process.env.PORT || 3001;

// Phase 6 (availability): a stray rejected promise must not take the whole service down for every
// operator. It is logged (no payloads) — request handlers answer their own errors.
process.on('unhandledRejection', (reason) => {
  console.error(
    `[unhandledRejection] ${reason instanceof Error ? `${reason.name}: ${reason.message.slice(0, 200)}` : typeof reason}`,
  );
});

// Phase 9: fail fast on dangerous configuration. Errors stop a NODE_ENV=production (or tier
// production) process before it
// accepts traffic (the platform keeps the previous deployment); warnings are logged. Names only —
// never values.
const config = validateDeploymentConfig();
for (const warning of config.warnings) console.warn(`[config] ${config.tier}: ${warning}`);
if (config.errors.length > 0) {
  for (const error of config.errors) console.error(`[config] ${config.tier}: ERRORE ${error}`);
  if (process.env.NODE_ENV === 'production' || config.tier === 'production') {
    console.error('[config] configurazione di produzione non sicura: avvio rifiutato');
    process.exit(1);
  }
}

const server = app.listen(port, () => {
  console.log(`ClinicOS backend listening on port ${port}`);
  // Controlled AI config validation at startup (secret-free).
  const ai = publicStatus();
  if (ai.available) {
    console.log(`[ai] extraction ready: provider=${ai.provider} model=${ai.model}`);
  } else {
    console.warn(`[ai] extraction NOT available: ${ai.errors.join('; ')}`);
  }
  if (process.env.AI_AIFA_NIGHTLY_REFRESH === 'true') startNightlyAifaRefresh();
  // Periodic retention sweep for expired import jobs (REQ-014/019). Best-effort.
  const SWEEP_MS = 15 * 60_000;
  setInterval(() => {
    sweepExpiredJobs().catch(() => {
      /* DB may be unavailable; ignore */
    });
  }, SWEEP_MS).unref();
  // Async import worker (REQ-022): processes queued jobs in the background.
  // Disable in-process with AI_WORKER_INLINE=false when running a separate worker service.
  if ((process.env.AI_WORKER_INLINE ?? 'true').toLowerCase() !== 'false') {
    startWorker();
  }
});

// Phase 9: graceful shutdown. Readiness flips to 503, in-flight requests finish (bounded), then the
// DB pool is closed. A second signal or the 10 s budget forces the exit.
const SHUTDOWN_BUDGET_MS = 10_000;
let stopping = false;
function shutdown(signal: string): void {
  if (stopping) process.exit(1);
  stopping = true;
  markShuttingDown();
  console.log(`[shutdown] ${signal}: stop accepting connections`);
  setTimeout(() => {
    console.error('[shutdown] budget exceeded: forcing exit');
    process.exit(1);
  }, SHUTDOWN_BUDGET_MS).unref();
  server.close(() => {
    import('./lib/prisma.js')
      .then(({ prisma }) => prisma.$disconnect())
      .catch(() => undefined)
      .finally(() => {
        console.log('[shutdown] done');
        process.exit(0);
      });
  });
  server.closeIdleConnections?.();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.on('error', (error) => {
  console.error('Failed to start ClinicOS backend:', error);
  process.exit(1);
});
