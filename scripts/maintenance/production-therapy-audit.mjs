import { execFileSync } from 'node:child_process';
import pg from 'pg';

const productionHost = 'clinicos-backend-production-df88.up.railway.app';

function variables(service) {
  return JSON.parse(
    execFileSync('railway', ['variable', 'list', '--service', service, '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    }),
  );
}

let client;
let stage = 'backend_binding';
try {
  const backend = variables(process.env.RAILWAY_SERVICE || 'clinicos-backend');
  if (
    backend.RAILWAY_PUBLIC_DOMAIN !== productionHost ||
    backend.RAILWAY_ENVIRONMENT_NAME?.toLowerCase() !== 'production'
  )
    throw new Error();

  stage = 'database_binding';
  const internal = new URL(backend.DATABASE_URL);
  const suffix = '.railway.internal';
  if (!internal.hostname.endsWith(suffix)) throw new Error();
  const database = variables(internal.hostname.slice(0, -suffix.length));
  const external = new URL(database.DATABASE_PUBLIC_URL);
  if (
    !['postgresql:', 'postgres:'].includes(external.protocol) ||
    !external.hostname.endsWith('.proxy.rlwy.net') ||
    !external.port ||
    internal.username !== external.username ||
    internal.password !== external.password ||
    internal.pathname !== external.pathname ||
    backend.RAILWAY_ENVIRONMENT_ID !== database.RAILWAY_ENVIRONMENT_ID
  )
    throw new Error();

  stage = 'read_only_connection';
  client = new pg.Client({
    host: external.hostname,
    port: Number(external.port),
    user: decodeURIComponent(external.username),
    password: decodeURIComponent(external.password),
    database: decodeURIComponent(external.pathname.slice(1)),
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '20s'");

  stage = 'counts';
  const { rows } = await client.query(`
    WITH active AS (
      SELECT t.id, t."patientId", t."farmacoNome", t.tipo,
        CASE WHEN t.tipo = 'una_tantum'
          THEN t."orarioSomministrazione" ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
          ELSE EXISTS (
            SELECT 1 FROM "TherapySchedule" s WHERE s."therapyId" = t.id
              AND s.time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          ) OR COALESCE(t."orarioSpecifico" ~ '(^|,) *([01]?[0-9]|2[0-3]):[0-5][0-9] *(,|$)', false)
        END AS clock
      FROM "PatientTherapy" t WHERE t.stato = 'attiva'
    ), source AS (
      SELECT p.id,
        EXISTS (SELECT 1 FROM active a WHERE a."patientId" = p.id) AS active_therapy,
        EXISTS (SELECT 1 FROM active a WHERE a."patientId" = p.id
          AND a.tipo <> 'al_bisogno' AND a.clock IS NOT TRUE) AS incomplete_clock,
        EXISTS (SELECT 1 FROM "PatientDocument" d WHERE d."patientId" = p.id
          AND d."documentType" = 'piano_terapeutico') AS archived_plan,
        EXISTS (SELECT 1 FROM "PatientNarrativeSection" s WHERE s."patientId" = p.id
          AND s."sectionKey" = 'THERAPY'
          AND btrim(coalesce(s."reviewedText", s."originalText", '')) <> '') AS written_therapy,
        EXISTS (SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(c.data->'farmaci') = 'array' THEN c.data->'farmaci' ELSE '[]'::jsonb END
        ) item
          WHERE item->>'stato' = 'attivo' AND btrim(coalesce(item->>'nome', '')) <> ''
            AND NOT EXISTS (SELECT 1 FROM active a WHERE a."patientId" = p.id
              AND lower(btrim(a."farmacoNome")) = lower(btrim(item->>'nome')))
        ) AS missing_legacy_drug
      FROM "Patient" p LEFT JOIN "Cartella" c ON c."patientId" = p.id
    )
    SELECT count(*)::int AS patients,
      count(*) FILTER (WHERE active_therapy)::int AS with_active_therapy,
      count(*) FILTER (WHERE incomplete_clock)::int AS with_incomplete_clock,
      count(*) FILTER (WHERE missing_legacy_drug)::int AS with_unmatched_legacy_drug,
      count(*) FILTER (WHERE archived_plan)::int AS with_archived_plan,
      count(*) FILTER (WHERE written_therapy AND NOT active_therapy)::int AS written_without_active_therapy,
      count(*) FILTER (WHERE archived_plan AND NOT active_therapy)::int AS archived_plan_without_active_therapy
    FROM source
  `);
  await client.query('ROLLBACK');
  console.log(
    JSON.stringify({
      operation: 'production-therapy-screening',
      access: 'read-only',
      counts: rows[0],
    }),
  );
} catch {
  // Process and driver errors can contain credentials. Emit only the named stage.
  console.error(JSON.stringify({ operation: 'production-therapy-screening', failedAt: stage }));
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
}
