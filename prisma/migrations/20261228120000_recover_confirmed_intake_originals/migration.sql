-- Restore only retained originals with a confirmed relational link to the patient.
-- Existing archive records and same-patient byte-identical files take precedence.
WITH legacy AS MATERIALIZED (
  SELECT source.id, source."patientId", source."fileName", source."fileType",
    source."createdAt",
    CASE WHEN length(clean.base64) BETWEEN 4 AND 6990508
      AND length(clean.base64) % 4 = 0 AND clean.base64 ~ '^[A-Za-z0-9+/]+={0,2}$'
      THEN decode(clean.base64, 'base64') END AS bytes
  FROM "PatientIntakeDocument" source
  JOIN "Patient" patient ON patient.id = source."patientId"
  CROSS JOIN LATERAL (SELECT regexp_replace(source."fileData", '[[:space:]]', '', 'g') AS base64) clean
  WHERE source.status = 'applied'
    AND source."fileType" IN ('application/pdf', 'image/jpeg', 'image/png')
    AND NOT EXISTS (SELECT 1 FROM "PatientDocument" archived WHERE archived.id = 'legacy-intake-' || source.id)
), modern AS MATERIALIZED (
  SELECT source.id, job."createdPatientId" AS "patientId", job.id AS "jobId",
    source.filename, source."mimeType", source."createdAt", source."sortOrder",
    job."createdById", source."sizeBytes", source.sha256,
    CASE WHEN length(source."dataBase64") % 4 = 0
      AND source."dataBase64" ~ '^[A-Za-z0-9+/]+={0,2}$'
      THEN decode(source."dataBase64", 'base64') END AS bytes
  FROM "ImportDocument" source
  JOIN "ImportJob" job ON job.id = source."jobId" AND job.status = 'confirmed'
  JOIN "Patient" patient ON patient.id = job."createdPatientId"
  WHERE source.status = 'uploaded' AND source."sizeBytes" > 0
    AND source."mimeType" IN ('application/pdf', 'image/jpeg', 'image/png')
    AND NOT EXISTS (SELECT 1 FROM "PatientDocument" archived
      WHERE archived."patientId" = patient.id AND archived.sha256 = source.sha256)
), candidates AS (
  SELECT 'import-' || id AS id, "patientId", "jobId", filename AS name, "mimeType",
    "createdAt", "sortOrder", "createdById", sha256, bytes, 'discharge_import' AS type
  FROM modern
  WHERE octet_length(bytes) = "sizeBytes" AND encode(sha256(bytes), 'hex') = sha256
  UNION ALL
  SELECT 'legacy-intake-' || id, "patientId", NULL, "fileName", "fileType",
    "createdAt", 0, NULL, encode(sha256(bytes), 'hex'), bytes, 'lettera_dimissione'
  FROM legacy
  WHERE octet_length(bytes) BETWEEN 1 AND 5242880
    AND CASE "fileType"
      WHEN 'application/pdf' THEN substring(bytes FOR 5) = decode('255044462d', 'hex')
      WHEN 'image/jpeg' THEN substring(bytes FOR 3) = decode('ffd8ff', 'hex')
      WHEN 'image/png' THEN substring(bytes FOR 8) = decode('89504e470d0a1a0a', 'hex')
      ELSE false END
)
INSERT INTO "PatientDocument" (id, "patientId", "importJobId", "originalName", "mimeType",
  "sizeBytes", sha256, "dataBase64", "documentType", "sortOrder", "createdById", "createdAt")
SELECT DISTINCT ON (candidate."patientId", candidate.sha256)
  candidate.id, candidate."patientId", candidate."jobId",
  left(coalesce(nullif(candidate.name, ''), 'documento'), 200),
  candidate."mimeType", octet_length(candidate.bytes), candidate.sha256,
  replace(encode(candidate.bytes, 'base64'), E'\n', ''), candidate.type,
  candidate."sortOrder", candidate."createdById", candidate."createdAt"
FROM candidates candidate
WHERE NOT EXISTS (SELECT 1 FROM "PatientDocument" archived
  WHERE archived."patientId" = candidate."patientId" AND archived.sha256 = candidate.sha256)
ORDER BY candidate."patientId", candidate.sha256, candidate."createdAt", candidate.id
ON CONFLICT (id) DO NOTHING;
