// Patient imported-documents API (REQ-035 v2). Mounted at /patients.
// Files are served by the backend (never public URLs); document↔patient ownership is verified.
//
// #246 remediation: these routes carry clinical document bytes (photos/RX/consult scans) and
// were previously reachable by anyone who knew/guessed a patientId/documentId — gated behind the
// explicit demo-only role gate. It is falsifiable and must never be described as secure auth.

import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { operatorAuthMode, requireOperator, type AuthedRequest } from '../ai/auth.js';
import { entraConfig, requireEntraOperator } from '../lib/entra-auth.js';
import {
  listPatientDocuments,
  getPatientDocumentContent,
  getPatientDocumentMetadata,
  createPatientDocument,
  updatePatientDocumentType,
} from '../ai/upload/patient-documents.js';
import {
  documentContentDisposition,
  parsePatientDocumentType,
} from '../ai/upload/patient-document-types.js';
import {
  parsePatientDocumentListQuery,
  PatientDocumentListQueryError,
} from '../ai/upload/patient-document-list-query.js';
import { AssessmentError } from '../assessments/types.js';
import {
  confirmLabReport,
  extractLabReport,
  listLabDocuments,
} from '../ai/upload/patient-lab-reports.js';
import { ImportSessionError } from '../ai/upload/pages/model.js';
import { patientIntakeReview } from '../intake/patient-review.js';
import { extractTherapyPlanDocument } from '../intake/therapy-plan-document.js';
import { requirePatientScope } from '../patients/access.js';

const router = Router();
// #246 FIX: NON usare router.use(requireOperator). Questo router è montato su '/patients'
// (app.ts) PRIMA del patientsRouter, quindi un middleware a livello di router intercetterebbe
// l'INTERO namespace /patients — incluso il pubblico GET /patients (lista) → 401, app vuota.
// L'auth va applicata SOLO alle 3 route documenti, come middleware per-route.

// #246: photo/scan attachments for exams/RX/consultations. In-memory (bytes go to Postgres base64).
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});
export const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

// HEIC/HEIF share the ISOBMFF ('ftyp') container; either family may be declared for either brand.
const MIME_FAMILY: Record<string, string> = { 'image/heif': 'image/heic' };
export function mimeFamily(m: string): string {
  return MIME_FAMILY[m] ?? m;
}

export type DocumentAuthMode = 'demo' | 'entra' | 'disabled';

/** Fail closed: production demo additionally requires ALLOW_PRODUCTION_DEMO_AUTH=true. */
export function documentAuthMode(env: NodeJS.ProcessEnv = process.env): DocumentAuthMode {
  return operatorAuthMode(env);
}

/**
 * Document-endpoint gate.
 * - `entra` (#260): verified Entra JWT (signature/issuer/audience/expiry vs tenant JWKS) with
 *   server-side identity mapping — the ONLY production-grade mode. Phase 6: the operator must ALSO
 *   have the patient in its Resident Access Scope (out of scope → 404, scope check failure → 503).
 *   Incomplete tenant config fails closed. Self-declared X-Operator-* / X-Demo-Patient-Id headers are ignored (AC6).
 * - `demo`: explicit synthetic-QA mode. Production requires a second opt-in and only the two
 *   fixed seed identities accepted by requireOperator.
 */
export function requirePatientDocumentAccess(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('Cache-Control', 'private, no-store');
  const mode = documentAuthMode();
  if (mode === 'entra') {
    const config = entraConfig();
    if (!config) {
      res.status(503).json({
        error: 'Autenticazione Entra non configurata (ENTRA_TENANT_ID / ENTRA_AUDIENCE)',
        code: 'document_auth_unavailable',
      });
      return;
    }
    // Phase 6: the verified operator is ALSO bound to the Resident Access Scope (parity with the
    // chart, Tool Layer and Assistant). Supersedes the former «struttura» exception for documents.
    requireEntraOperator(config)(req, res, () => requirePatientScope(req, res, next));
    return;
  }
  if (mode !== 'demo') {
    res.status(503).json({
      error: 'Endpoint documenti disabilitati: configurare esplicitamente AUTH_MODE',
      code: 'document_auth_unavailable',
    });
    return;
  }
  requireOperator(req, res, () => {
    const scopedPatientId = (req.header('X-Demo-Patient-Id') || '').trim();
    if (!scopedPatientId || scopedPatientId !== String(req.params.patientId)) {
      res
        .status(403)
        .json({ error: 'Paziente fuori dallo scope demo', code: 'demo_patient_scope_denied' });
      return;
    }
    requirePatientScope(req, res, next);
  });
}

function receiveSingleFile(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'File troppo grande', code: 'file_too_large' });
      return;
    }
    if (error) {
      res.status(400).json({ error: 'Upload non valido', code: 'invalid_upload' });
      return;
    }
    next();
  });
}

/**
 * #246 remediation: verify the actual file BYTES match a known signature — never trust the
 * client-declared multipart Content-Type alone (a renamed/relabeled file would otherwise pass).
 * Returns the sniffed canonical mime type, or null if no supported signature is recognised.
 */
export function sniffAllowedMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
    return 'image/png';
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === '%PDF') return 'application/pdf';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase();
    if (brand.startsWith('heic') || brand === 'heix' || brand === 'hevc' || brand === 'hevx')
      return 'image/heic';
    if (brand.startsWith('mif1') || brand.startsWith('msf1') || brand === 'heif')
      return 'image/heif';
  }
  return null;
}

// POST /patients/:patientId/documents — attach a photo/scan to an existing patient chart.
router.post(
  '/:patientId/documents',
  requirePatientDocumentAccess,
  receiveSingleFile,
  async (req, res) => {
    try {
      const file = (
        req as unknown as { file?: { originalname: string; mimetype: string; buffer: Buffer } }
      ).file;
      if (!file) {
        res.status(400).json({ error: 'File mancante' });
        return;
      }
      if (!ALLOWED_MIME.has(file.mimetype)) {
        res.status(415).json({ error: 'Tipo file non supportato (solo immagini o PDF)' });
        return;
      }
      const sniffed = sniffAllowedMime(file.buffer);
      if (!sniffed || mimeFamily(sniffed) !== mimeFamily(file.mimetype)) {
        res.status(415).json({ error: 'Il contenuto del file non corrisponde al tipo dichiarato' });
        return;
      }
      const documentType = parsePatientDocumentType(req.body?.documentType, true);
      if (!documentType) {
        res
          .status(400)
          .json({ error: 'Tipologia documento non valida', code: 'invalid_document_type' });
        return;
      }
      const document = await createPatientDocument(
        String(req.params.patientId),
        file,
        documentType,
      );
      res.status(201).json({ document });
    } catch (err) {
      if (err instanceof Error && err.message === 'patient_not_found') {
        res.status(404).json({ error: 'Paziente non trovato' });
        return;
      }
      res.status(500).json({ error: 'Errore nel salvataggio del documento' });
    }
  },
);

router.patch(
  '/:patientId/documents/:documentId',
  requirePatientDocumentAccess,
  async (req, res) => {
    const body = req.body;
    const documentType = parsePatientDocumentType(body?.documentType);
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'documentType') ||
      !documentType
    ) {
      res
        .status(400)
        .json({ error: 'Tipologia documento non valida', code: 'invalid_document_type' });
      return;
    }
    try {
      const document = await updatePatientDocumentType(
        String(req.params.patientId),
        String(req.params.documentId),
        documentType,
        { actor: (req as AuthedRequest).operator! },
      );
      if (!document) {
        res.status(404).json({ error: 'Documento non trovato' });
        return;
      }
      res.status(200).json({ document });
    } catch (error) {
      if (error instanceof AssessmentError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Errore nel salvataggio della tipologia' });
    }
  },
);

// GET /patients/:patientId/documents — metadata of the patient's imported documents.
router.get('/:patientId/documents', requirePatientDocumentAccess, async (req, res) => {
  try {
    const patientId = String(req.params.patientId);
    // Bounds + cursor: ai/upload/patient-document-list-query.ts (shared with the Tool Layer).
    const query = parsePatientDocumentListQuery(req.query as Record<string, unknown>, patientId);
    const page = await listPatientDocuments(patientId, query, {
      actor: (req as AuthedRequest).operator!,
    });
    res.status(200).json(page);
  } catch (error) {
    if (error instanceof PatientDocumentListQueryError) {
      res.status(400).json({ error: error.message, code: error.code });
      return;
    }
    res.status(500).json({ error: 'Errore nel recupero dei documenti' });
  }
});

router.get('/:patientId/documents/:documentId', requirePatientDocumentAccess, async (req, res) => {
  try {
    const document = await getPatientDocumentMetadata(
      String(req.params.patientId),
      String(req.params.documentId),
      { actor: (req as AuthedRequest).operator! },
    );
    if (!document) {
      res.status(404).json({ error: 'Documento non trovato' });
      return;
    }
    res.json({ document });
  } catch {
    res.status(500).json({ error: 'Errore nel recupero del documento' });
  }
});

// GET /patients/:patientId/documents/:documentId/content — the file bytes (ownership-checked).
router.get(
  '/:patientId/documents/:documentId/content',
  requirePatientDocumentAccess,
  async (req, res) => {
    try {
      const doc = await getPatientDocumentContent(
        String(req.params.patientId),
        String(req.params.documentId),
        { actor: (req as AuthedRequest).operator! },
      );
      if (!doc) {
        res.status(404).json({ error: 'Documento non trovato' });
        return;
      }
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', documentContentDisposition(doc.originalName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(doc.buffer);
    } catch {
      res.status(500).json({ error: 'Errore nel recupero del documento' });
    }
  },
);

const sendLabError = (error: unknown, res: Response) => {
  if (error instanceof ImportSessionError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: 'Impossibile elaborare il referto. Riprova.' });
};

router.get('/:patientId/lab-reports', requirePatientDocumentAccess, async (req, res) => {
  const cursor = req.query.cursor;
  if (
    cursor !== undefined &&
    (typeof cursor !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(cursor))
  ) {
    res.status(400).json({ error: 'Paginazione non valida.' });
    return;
  }
  try {
    res.json(await listLabDocuments(String(req.params.patientId), cursor));
  } catch (error) {
    sendLabError(error, res);
  }
});

router.post(
  '/:patientId/documents/:documentId/lab-report/extract',
  requirePatientDocumentAccess,
  async (req, res) => {
    try {
      const report = await extractLabReport(
        String(req.params.patientId),
        String(req.params.documentId),
      );
      res.json({ report });
    } catch (error) {
      sendLabError(error, res);
    }
  },
);

router.post(
  '/:patientId/documents/:documentId/lab-report/confirm',
  requirePatientDocumentAccess,
  async (request, res) => {
    const req = request as AuthedRequest;
    try {
      const report = await confirmLabReport(
        String(req.params.patientId),
        String(req.params.documentId),
        req.operator!.id,
        req.body,
      );
      res.json({ report });
    } catch (error) {
      sendLabError(error, res);
    }
  },
);

router.post(
  '/:patientId/documents/:documentId/therapy-plan/extract',
  requirePatientDocumentAccess,
  async (req: AuthedRequest, res) => {
    try {
      const patientId = String(req.params.patientId);
      const plan = await extractTherapyPlanDocument(patientId, String(req.params.documentId));
      const review = await patientIntakeReview(patientId, req.operator!, plan);
      res.json({ deferredTherapies: review.deferredTherapies });
    } catch (error) {
      if (error instanceof ImportSessionError || error instanceof AssessmentError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Impossibile leggere il piano terapeutico. Riprova.' });
    }
  },
);

export default router;
