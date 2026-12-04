"""FastAPI app exposing the NEUTRAL runtime API (REQ-023 §3).

No provider appears in any path. Authenticated with a shared service token
(AI_RUNTIME_SERVICE_TOKEN) — only the ClinicOS backend calls this; the frontend never
does. The runtime never touches the clinical DB: it returns proposals for the backend
to validate and persist.

Job state here is in-process (the ClinicOS backend is the system of record and persists
jobs per REQ-014/022). For multi-instance the runtime can be backed by PostgreSQL/Agno
workflow storage — see README.
"""
from __future__ import annotations

import asyncio
import base64
import hmac
import logging
import os
import json
import time
import uuid

from fastapi import FastAPI, Header, HTTPException, Request, status
from pydantic import ValidationError

from ..correlation import accept_request_id
from ..models.contract import BUDGET, ai_enabled
from ..models.cost import COSTS
from ..models.errors import ai_error_code
from ..models.validation import strict_mode, validate_ai_config
from ..agents.extraction import run_extraction
from ..agents.assistant import run_assistant_plan, run_assistant_compose
from ..agents.skill_router import run_skill_route
from ..agents.team import run_milo_team
from ..agents.skill_proposal import run_skill_proposal
from ..skills import all_skills
from ..voice.stt import SttError, stt_model, stt_realtime, stt_status, transcribe as stt_transcribe
from ..models.errors import RuntimeError_, ErrorKind
from ..models.env_config import safe_config_summary
from ..models.providers.base import Attachment
from ..models.providers.completion import completion_text
from ..models.providers.decision import choose_team_model, routing_config
from ..models.registry import ModelRegistry
from ..domain.contracts import (
    CreateJobRequest, RunRequest, RetryRequest, AssistantPlanRequest, AssistantPlanResponse,
    AssistantComposeRequest, AssistantComposeResponse, SkillRouteRequest, SkillRouteResponse,
    TeamRequest, TeamResponse, SkillProposalRequest, SkillProposalResponse,
)
from .job_control import can_retry, current_attempt, existing_job

_log = logging.getLogger("clinicos_ai.runtime")
# The runtime logs through Python logging. Disable FastAPI's native log bridge,
# whose OpenTelemetry call is incompatible with the version brought in by Agno.
app = FastAPI(title="ClinicOS AI Runtime", version="1.0.0", telemetry={"logs": False})
_REGISTRY = ModelRegistry()
_JOBS: dict[str, dict] = {}
_JOB_KEYS: dict[str, str] = {}
_TASKS: dict[str, asyncio.Task] = {}

# AC2: limita quanti job girano in _process() in parallelo. Un job in eccesso resta
# status="queued" (gia' impostato da run_job/retry_job prima di schedulare il task) finche'
# non tocca a lui — _process acquisisce il semaforo come prima cosa, prima di passare a
# status="running". Dimensionato su AI_MAX_CONCURRENCY via RuntimeConfig.
_CONCURRENCY_SEMAPHORE = asyncio.Semaphore(_REGISTRY.config.max_concurrency)

# AC1: stati terminali — mai gli unici stati rimossi dal garbage-collect di _JOBS.
_TERMINAL_STATUSES = ("review_ready", "failed", "cancelled")


def _gc_expired_jobs() -> None:
    """AC1: rimuove da _JOBS i job terminali (review_ready/failed/cancelled) la cui
    conclusione (`finished_at`) risale a piu' di AI_JOB_RETENTION_SECONDS fa. Non tocca mai
    un job non terminale (created/queued/running/validating/repairing/retryable_error).

    Invocata in modo opportunistico ad ogni create_job: per un servizio single-process senza
    scheduler esterno e' il punto piu' semplice e testabile per un self-cleaning periodico —
    non serve un background task/thread dedicato solo per limitare la crescita di un
    dizionario in RAM.
    """
    retention = _REGISTRY.config.job_retention_seconds
    now = time.time()
    expired_ids = [
        jid for jid, job in _JOBS.items()
        if job["status"] in _TERMINAL_STATUSES
        and job.get("finished_at") is not None
        and (now - job["finished_at"]) > retention
    ]
    for jid in expired_ids:
        job = _JOBS.pop(jid)
        key = job.get("external_job_id")
        if _JOB_KEYS.get(key) == jid:
            _JOB_KEYS.pop(key)


@app.on_event("startup")
def _log_model_config() -> None:
    # Log PHI/secret-safe: solo provider+model+source per ambito. Mai chiavi/endpoint.
    for line in safe_config_summary(os.environ):
        _log.info("model-config %s", line)
    for name, rc in _REGISTRY.config.roles.items():
        _log.info("ai-role role=%s provider=%s model=%s fallback=%s", name, rc.model.provider,
                  rc.model.model_id, rc.fallback or "-")
    # Phase 9: validate provider/credentials/roles/capabilities/STT/fallback (names only).
    errors, warnings = validate_ai_config(os.environ)
    for warning in warnings:
        _log.warning("ai-config %s", warning)
    for error in errors:
        _log.error("ai-config ERRORE %s", error)
    if errors and strict_mode(os.environ):
        # New single-switch configuration (AI_PROVIDER) or AI_STRICT_CONFIG=true: fail fast.
        raise RuntimeError("Configurazione AI non valida: avvio rifiutato")


def _auth(authorization: str | None) -> None:
    token = (os.environ.get("AI_RUNTIME_SERVICE_TOKEN") or "").strip()
    if not token:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI_RUNTIME_SERVICE_TOKEN non configurato")
    expected = f"Bearer {token}".encode("utf-8")
    # Phase 9: constant-time comparison (no timing oracle on the service token).
    if not hmac.compare_digest((authorization or "").encode("utf-8"), expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token servizio non valido")


# Phase 9: correlation id from the backend (X-Request-Id), echoed on the response.
@app.middleware("http")
async def _correlation(request, call_next):
    rid = accept_request_id(request.headers.get("x-request-id"))
    response = await call_next(request)
    response.headers["X-Request-Id"] = rid
    return response


def _public(job: dict) -> dict:
    elapsed = int(time.time() - job["started_at"]) if job.get("started_at") else 0
    return {
        "job_id": job["id"],
        "external_job_id": job.get("external_job_id"),
        "input_hash": job.get("input_hash"),
        "attempt": job.get("attempt", 0),
        "finish_reason": job.get("finish_reason"),
        "truncated": job.get("truncated", False),
        "status": job["status"],
        "stage": job.get("stage"),
        "model": job.get("model"),
        "elapsed_seconds": elapsed,
        "can_retry": can_retry(job),
        "can_cancel": job["status"] in ("created", "queued", "running", "validating", "repairing"),
        "error": job.get("error"),
    }


async def _process(job_id: str, attempt: int | None = None) -> None:
    # AC2: finche' non c'e' uno slot libero il job resta status="queued" (impostato dal
    # chiamante prima di schedulare il task) — nulla qui sotto viene eseguito prima di
    # acquisire il semaforo, quindi lo stato non passa a "running" fuori turno.
    job = _JOBS.get(job_id)
    if job is None:
        return
    attempt = job.get("attempt", 0) if attempt is None else attempt
    try:
        async with _CONCURRENCY_SEMAPHORE:
            if not current_attempt(_JOBS, job, attempt):
                return
            job.update(status="running", stage="model_processing", started_at=time.time(), error=None)
            job["events"].append({"at": time.strftime("%H:%M:%S"), "stage": "running"})
            attachments = [
                Attachment(filename=f["filename"], mime_type=f["mime_type"],
                           data=base64.b64decode(f["content_base64"]))
                for f in job["files"]
            ]
            # AC3: un job che non conclude entro job_max_duration_seconds viene marcato
            # fallito invece di restare "running" a tempo indeterminato.
            deadline = time.monotonic() + _REGISTRY.config.job_max_duration_seconds
            out = await asyncio.wait_for(
                run_extraction(_REGISTRY, job["prompt"], job["schema"], attachments,
                               mode=job.get("mode") or "extraction"),
                timeout=_REGISTRY.config.job_max_duration_seconds,
            )
            if not current_attempt(_JOBS, job, attempt):
                return
            if time.monotonic() >= deadline:
                raise asyncio.TimeoutError()
            if out.truncated:
                raise RuntimeError_(ErrorKind.OUTPUT_TRUNCATED, "Output troncato.",
                                    finish_reason=out.finish_reason, truncated=True)
            completion_text("", out.finish_reason)
            job.update(status="review_ready", stage="completed", model=out.model, result=out.data,
                       warnings=out.warnings, finish_reason=out.finish_reason,
                       truncated=False, finished_at=time.time())
    except asyncio.CancelledError:
        if current_attempt(_JOBS, job, attempt):
            job.update(status="cancelled", stage="cancelled", result=None, finished_at=time.time())
        raise
    except RuntimeError_ as ex:
        if not current_attempt(_JOBS, job, attempt):
            return
        retryable = ex.kind in (ErrorKind.TIMEOUT, ErrorKind.RATE_LIMIT, ErrorKind.PROVIDER_ERROR,
                                ErrorKind.PROVIDER_UNAVAILABLE)
        job.update(status="retryable_error" if retryable else "failed", stage="error", result=None,
                   error=ex.to_dict(), finish_reason=ex.finish_reason, truncated=ex.truncated,
                   finished_at=time.time())
    except asyncio.TimeoutError:
        if not current_attempt(_JOBS, job, attempt):
            return
        job.update(status="failed", stage="error", result=None, finished_at=time.time(),
                   error={"kind": "timeout", "message": "Job superato il tempo massimo consentito"})
    except Exception:  # pragma: no cover
        if not current_attempt(_JOBS, job, attempt):
            return
        job.update(status="failed", stage="error", result=None, finished_at=time.time(),
                   error={"kind": "provider_error", "message": "Elaborazione del provider non riuscita"})
    if current_attempt(_JOBS, job, attempt):
        job["events"].append({"at": time.strftime("%H:%M:%S"), "stage": job["stage"]})


def _schedule(job: dict) -> None:
    """No await between state transition and registration: one task per attempt."""
    job.update(status="queued", stage="queued", error=None, finished_at=None, started_at=None,
               result=None, warnings=[], finish_reason=None, truncated=False,
               attempt=job.get("attempt", 0) + 1)
    task = asyncio.create_task(_process(job["id"], job["attempt"]))
    _TASKS[job["id"]] = task

    def done(completed):
        if _TASKS.get(job["id"]) is completed:
            _TASKS.pop(job["id"], None)
        if not completed.cancelled():
            completed.exception()

    task.add_done_callback(done)


@app.get("/v1/runtime/health")
def health():
    s = _REGISTRY.public_status()
    return {"available": s["available"], "errors": s["errors"], "roles": s["roles"],
            "mode": s["mode"], "provider": s["provider"]}


# Phase 9: AI capability health, separate from liveness. No provider call: configuration,
# credentials presence, capability compatibility, STT and budget only (names/booleans).
@app.get("/v1/runtime/ai-health")
def ai_health():
    errors, warnings = validate_ai_config(os.environ)
    stt = stt_model()
    s = _REGISTRY.public_status()
    return {"status": "ok" if not errors else "degraded", "mode": s["mode"], "provider": s["provider"],
            "fallbackEnabled": s["fallbackEnabled"],
            "roles": {name: {"model": r["model"], "fallback": r["fallback"],
                             "credentialsPresent": r["credentials_present"]} for name, r in s["roles"].items()},
            "aiEnabled": ai_enabled(os.environ),
            "teamRouting": {"decision": os.environ.get("AI_TEAM_DECISION_MODEL"), "models": routing_config()},
            "stt": {"provider": stt[0], "model": stt[1], "realtime": stt_realtime()} if stt else None,
            "budget": BUDGET.snapshot(os.environ), "cost": COSTS.snapshot(os.environ),
            "errors": errors, "warnings": warnings}


@app.get("/v1/runtime/capabilities")
def capabilities():
    return {**_REGISTRY.public_status(), "document_job_contract_version": 2,
            "max_upload_bytes": _REGISTRY.config.max_upload_bytes}


# issue #239 AC3: health check LLM interno, SECRET-FREE. Mostra provider/deployment selezionati
# e se endpoint/api-key sono configurati (bool), separazione OCR, stato. Nessun secret esposto,
# nessuna auth necessaria (come /v1/runtime/health): non ritorna alcun valore sensibile.
@app.get("/v1/assistant/llm-health")
def llm_health():
    # Phase 9B: provider-agnostic — the provider/model of the command-parser role, credentials
    # presence only (legacy fields kept for existing callers; no Azure assumption).
    s = _REGISTRY.public_status()
    role = s["roles"].get("command_parser") or {}
    provider, _, model = str(role.get("model") or "").partition(":")
    ocr = (s["roles"].get("ocr") or {}).get("model") or ""
    ok = bool(role) and role.get("credentials_present", False) and ai_enabled(os.environ)
    out = {"agnosProvider": provider or None, "deployment": model or None, "model": model or None,
           "mode": s["mode"], "apiKeyConfigured": bool(role.get("credentials_present")),
           "endpointConfigured": bool(role.get("credentials_present")),
           "ocrProvider": ocr.partition(":")[0] or None, "status": "ok" if ok else "error"}
    if not ok:
        out["errors"] = s["errors"] or ["AI non disponibile"]
    return out


# 016 F1: read-planner endpoint. Riceve SOLO la domanda (nessun dato clinico), ritorna un
# piano di sole letture che il backend valida ed esegue. Usa il ruolo 'agent' già configurato.
@app.post("/v1/assistant/plan", response_model=AssistantPlanResponse)
async def assistant_plan(req: AssistantPlanRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    try:
        out = await run_assistant_plan(_REGISTRY, req.question, req.toolSchema)
        return AssistantPlanResponse(plan=out["plan"], model=out["model"], confidence=1.0, ai=out.get("ai"))
    except RuntimeError_ as ex:
        _log.warning("assistant plan runtime error: %s", ex.to_dict().get("message", "planner error"))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"error": "planner error", "code": ai_error_code(ex)})
    except Exception as ex:  # pragma: no cover
        # Phase 9: solo il tipo dell'eccezione — il messaggio può riportare testo del provider.
        _log.error("assistant plan failed: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "internal error")


# 016 F2: compose endpoint. Riceve i RISULTATI (dati clinici) e compone la prosa citando le fonti.
# I dati clinici raggiungono il modello SOLO qui → attivare solo con host EU/self-hosted (gating
# nel backend). Il backend applica comunque il post-check anti-invenzione sull'output.
@app.post("/v1/assistant/compose", response_model=AssistantComposeResponse)
async def assistant_compose(req: AssistantComposeRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    try:
        out = await run_assistant_compose(_REGISTRY, req.question, req.results, req.sources)
        return AssistantComposeResponse(answerText=out["answerText"], citedSources=out["citedSources"],
                                        model=out["model"], ai=out.get("ai"))
    except RuntimeError_ as ex:
        _log.warning("assistant compose runtime error: %s", ex.to_dict().get("message", "compose error"))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"error": "compose error", "code": ai_error_code(ex)})
    except Exception as ex:  # pragma: no cover
        _log.error("assistant compose failed: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "internal error")


# Milo fase 2: team di agenti (coordinatore + specialisti) con strumenti che leggono dal backend.
def _team_model_factory(model_id: str | None = None):
    """Modello Agno del ruolo 'reasoning' (stessa configurazione del pianificatore)."""
    built = (_REGISTRY.build_override("reasoning", model_id) if model_id
             else _REGISTRY.build("reasoning"))
    builder = getattr(built.runner, "_build_agent", None)
    if builder is None:
        raise RuntimeError_(ErrorKind.CAPABILITY, "Il modello configurato non supporta il team di agenti")
    spec = built.spec
    from ..models.providers.agno_team import team_model

    return (lambda: team_model(builder().model)), f"{getattr(spec, 'provider', '')}:{getattr(spec, 'model_id', spec)}"


@app.post("/v1/assistant/team", response_model=TeamResponse)
async def assistant_team(req: TeamRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    if not ai_enabled(os.environ):
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"error": "AI disattivata"})
    try:
        started = time.monotonic()
        model_id = await choose_team_model(req.question, bool(req.history), req.timeoutSeconds)
        try:
            factory, model = _team_model_factory(model_id) if model_id else _team_model_factory()
        except RuntimeError_:
            if not model_id:
                raise
            factory, model = _team_model_factory()
        remaining = max(0.001, req.timeoutSeconds - (time.monotonic() - started))
        out = await run_milo_team(req.model_dump(), factory, timeout_seconds=remaining)
        _log.info("assistant team ok members=%s calls=%d", ",".join(out["members"]), len(out["toolCalls"]))
        return TeamResponse(**out, model=model)
    except RuntimeError_ as ex:
        _log.warning("assistant team runtime error: %s", ai_error_code(ex))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"error": "team error", "code": ai_error_code(ex)})
    except Exception as ex:  # pragma: no cover
        _log.error("assistant team failed: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "internal error")


# Milo, «skill creator»: le competenze rilasciate (file con versione) e le proposte di miglioramento.
@app.get("/v1/assistant/skills")
def assistant_skills(authorization: str | None = Header(default=None)):
    _auth(authorization)
    return {"skills": [skill.public() for skill in all_skills()]}


@app.post("/v1/assistant/skill-proposal", response_model=SkillProposalResponse)
async def assistant_skill_proposal(req: SkillProposalRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    if not ai_enabled(os.environ):
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"error": "AI disattivata"})
    try:
        out = await run_skill_proposal(_REGISTRY, req.skillId, req.feedback, req.skillOverrides)
        _log.info("skill proposal ok skill=%s instructions=%d", out["skillId"], len(out["instructions"]))
        return SkillProposalResponse(**out)
    except ValueError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"error": "skill sconosciuta"})
    except RuntimeError_ as ex:
        _log.warning("skill proposal runtime error: %s", ai_error_code(ex))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"error": "proposal error", "code": ai_error_code(ex)})
    except Exception as ex:  # pragma: no cover
        _log.error("skill proposal failed: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "internal error")


# Phase 3: Agno skill router. Riceve il messaggio e le SOLE skill che l'utente può usare (già
# filtrate dalla policy del backend); ritorna {skillId, slot}. Non esegue e non conferma nulla.
@app.post("/v1/assistant/skill-route", response_model=SkillRouteResponse)
async def assistant_skill_route(req: SkillRouteRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    try:
        out = await run_skill_route(_REGISTRY, req.message, req.skills, req.pending, req.today, req.valueKeys,
                                    forbidden=req.forbiddenSkills, role_hint=req.roleHint)
        return SkillRouteResponse(route=out["route"], model=out["model"], ai=out.get("ai"))
    except RuntimeError_ as ex:
        _log.warning("skill route runtime error: %s", ex.to_dict().get("message", "router error"))
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"error": "router error", "code": ai_error_code(ex)})
    except Exception as ex:  # pragma: no cover
        _log.error("skill route failed: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "internal error")


# Phase 5: speech-to-text. Receives ONE captured utterance (already VAD-trimmed by the client),
# returns the transcript. Audio is never stored; logs carry sizes/durations only.
MAX_STT_AUDIO_BYTES = 2_000_000


@app.get("/v1/voice/stt-status")
def voice_stt_status(authorization: str | None = Header(default=None)):
    _auth(authorization)
    from ..voice.realtime import realtime_status
    return {**stt_status(), "realtime": realtime_status()}


@app.post("/v1/voice/realtime-call")
async def voice_realtime_call(request: Request, authorization: str | None = Header(default=None)):
    _auth(authorization)
    from ..voice.realtime import MAX_SDP_BYTES, negotiate, validate_sdp
    # Bound the actual streamed body, including requests without a Content-Length header.
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_SDP_BYTES + 4096:
            raise HTTPException(413, "SDP troppo grande")
        raw.extend(chunk)
    try:
        body = json.loads(raw)
        offer = validate_sdp(body.get("sdp") if isinstance(body, dict) else None)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, {"kind": "invalid_sdp", "message": "JSON non valido"})
    except SttError as ex:
        raise HTTPException(ex.status, {"kind": ex.kind, "message": str(ex)})
    try:
        return await negotiate(offer)
    except SttError as ex:
        _log.warning("stt realtime outcome=%s", ex.kind)
        raise HTTPException(ex.status, {"kind": ex.kind, "message": str(ex)})
    except Exception:
        _log.warning("stt realtime outcome=provider_error")
        raise HTTPException(502, {"kind": "provider_error", "message": "Errore STT realtime"})


@app.post("/v1/voice/transcribe")
async def voice_transcribe(request: Request, authorization: str | None = Header(default=None)):
    _auth(authorization)
    try:
        declared = int(request.headers.get("content-length") or 0)
    except ValueError:
        declared = 0
    if declared > MAX_STT_AUDIO_BYTES * 4 // 3 + 4096:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Audio troppo grande")
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "JSON non valido")
    audio_b64 = body.get("audio_base64") if isinstance(body, dict) else None
    if not isinstance(audio_b64, str) or not audio_b64 or len(audio_b64) > MAX_STT_AUDIO_BYTES * 4 // 3 + 4:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Audio mancante o troppo grande")
    try:
        audio = base64.b64decode(audio_b64, validate=True)
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Audio non valido")
    mime = str(body.get("mime_type") or "audio/wav")
    locale = str(body.get("locale") or "it-IT")[:10]
    try:
        result = await stt_transcribe(audio, mime, locale)
    except SttError as ex:
        raise HTTPException(ex.status, {"kind": ex.kind, "message": str(ex)})
    except Exception as ex:  # never an unhandled 500 with provider details
        _log.warning("stt unexpected failure: %s", type(ex).__name__)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"kind": "provider_error", "message": "Errore STT"})
    return result.to_dict()


@app.post("/v1/document-jobs", status_code=201)
async def _document_jobs_route(request: Request, authorization: str | None = Header(default=None)):
    # Route HTTP reale: legge Request grezza cosi' auth e size-check avvengono PRIMA che
    # FastAPI/Pydantic deserializzino il body (che puo' contenere allegati in base64) in un
    # CreateJobRequest. create_job() sotto resta un callable sincrono plain — invariato nella
    # firma — per non rompere i test che lo esercitano direttamente con un body gia' costruito
    # (vedi tests/test_app_limits.py).
    _auth(authorization)
    max_upload_bytes = _REGISTRY.config.max_upload_bytes
    content_length = request.headers.get("content-length")
    try:
        declared_length = int(content_length) if content_length is not None else None
        if declared_length is not None and declared_length < 0:
            raise ValueError()
    except ValueError:
        raise HTTPException(400, "Content-Length non valido") from None
    if declared_length is not None and declared_length > max_upload_bytes:
        raise HTTPException(
            413,
            f"Upload troppo grande: {content_length} byte (limite {max_upload_bytes})",
        )
    raw_body = bytearray()
    async for chunk in request.stream():
        received_bytes = len(raw_body) + len(chunk)
        if received_bytes > max_upload_bytes:
            # Check before append and stop consuming immediately, including when
            # Content-Length is absent (HTTP chunked) or underdeclares the body.
            raise HTTPException(
                413,
                f"Upload troppo grande: {received_bytes} byte (limite {max_upload_bytes})",
            )
        raw_body.extend(chunk)
    try:
        body = CreateJobRequest.model_validate_json(raw_body)
    except ValidationError:
        raise HTTPException(422, "Richiesta job non valida") from None
    return create_job(body, authorization=authorization)


def create_job(body: CreateJobRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    # AC1: self-cleaning opportunistico — ogni create_job e' anche l'occasione per liberare
    # i job terminali scaduti, senza bisogno di uno scheduler/background task dedicato.
    _gc_expired_jobs()
    # AC4: dimensione totale stimata PRIMA di qualunque decodifica/allocazione. len() sul
    # base64 grezzo e' un limite superiore ragionevole (il payload decodificato e' piu'
    # piccolo), evita di dover decodificare solo per misurare. Il boundary HTTP reale
    # (_document_jobs_route) ha gia' fatto un check equivalente sul body grezzo prima del
    # parsing; questo resta come verifica semantica finale e come garanzia per chi chiama
    # create_job() direttamente (es. i test).
    total_upload_bytes = sum(len(f.content_base64) for f in body.files)
    max_upload_bytes = _REGISTRY.config.max_upload_bytes
    if total_upload_bytes > max_upload_bytes:
        raise HTTPException(
            413,
            f"Upload troppo grande: {total_upload_bytes} byte (limite {max_upload_bytes})",
        )
    existing, payload_hash = existing_job(body, _JOBS, _JOB_KEYS)
    if existing is not None:
        return _public(existing)
    job_id = str(uuid.uuid4())
    _JOBS[job_id] = {
        "id": job_id, "external_job_id": body.external_job_id, "status": "created", "stage": None,
        "files": [f.model_dump() if hasattr(f, "model_dump") else dict(f) for f in body.files],
        "schema": body.schema, "prompt": body.prompt, "events": [], "started_at": None,
        "finished_at": None,
        "input_hash": body.input_hash, "payload_hash": payload_hash, "attempt": 0,
    }
    if body.input_hash is not None:
        _JOB_KEYS[body.external_job_id] = job_id
    return _public(_JOBS[job_id])


@app.post("/v1/document-jobs/{job_id}/run", status_code=202)
async def run_job(job_id: str, _body: RunRequest | None = None, authorization: str | None = Header(default=None)):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    # Il mode arriva col run, non con la create: decide QUALE ruolo esegue il job
    # ('ocr' -> motore di layout, 'extraction' -> modello di estrazione).
    mode = _body.mode if _body else "extraction"
    if job.get("mode") is not None and job["mode"] != mode:
        raise HTTPException(409, "Il mode del job non puo' cambiare")
    if job["status"] == "created":
        job["mode"] = mode
        _schedule(job)
    return _public(job)


@app.get("/v1/document-jobs/{job_id}")
def get_job(job_id: str, authorization: str | None = Header(default=None)):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    return _public(job)


@app.get("/v1/document-jobs/{job_id}/events")
def get_events(job_id: str, authorization: str | None = Header(default=None)):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    return {"job_id": job_id, "events": job["events"]}


@app.get("/v1/document-jobs/{job_id}/result")
def get_result(job_id: str, authorization: str | None = Header(default=None)):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    return {"job_id": job_id, "status": job["status"], "model": job.get("model"),
            "data": job.get("result") if job["status"] == "review_ready" else None,
            "warnings": job.get("warnings", []), "input_hash": job.get("input_hash"),
            "attempt": job.get("attempt", 0), "finish_reason": job.get("finish_reason"),
            "truncated": job.get("truncated", False)}


@app.post("/v1/document-jobs/{job_id}/retry", status_code=202)
async def retry_job(job_id: str, authorization: str | None = Header(default=None),
                    _body: RetryRequest | None = None):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    expected = _body.expected_attempt if _body else None
    if expected is not None:
        if expected > job.get("attempt", 0):
            raise HTTPException(409, "Tentativo atteso non valido")
        if expected < job.get("attempt", 0):
            return _public(job)
    if job["status"] in ("queued", "running", "validating", "repairing"):
        return _public(job)
    if not can_retry(job):
        raise HTTPException(400, f"Job non ritentabile nello stato {job['status']}")
    _schedule(job)
    return _public(job)


@app.post("/v1/document-jobs/{job_id}/cancel")
async def cancel_job(job_id: str, authorization: str | None = Header(default=None)):
    _auth(authorization)
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job non trovato")
    if job["status"] in _TERMINAL_STATUSES:
        return _public(job)
    job.update(status="cancelled", stage="cancelled", result=None, finished_at=time.time())
    job["events"].append({"at": time.strftime("%H:%M:%S"), "stage": "cancelled"})
    task = _TASKS.get(job_id)
    if task is not None and not task.done():
        task.cancel()
    return _public(job)
