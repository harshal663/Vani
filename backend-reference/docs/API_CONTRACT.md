# VANI Backend API Contract (`/api/v1`)

Schema Version: `1.0`  
Base URL (frontend public env): `VITE_API_BASE_URL` (e.g. `http://127.0.0.1:8787` in local development; HTTPS required in production).  
Only public configuration is permitted in `VITE_*` variables. Never expose Google API keys or server secrets to Vite.

## 1. Standard JSON Envelopes

### Success Response
```json
{
  "success": true,
  "data": {},
  "meta": {
    "requestId": "req_01abc...",
    "schemaVersion": "1.0"
  }
}
```

### Error Response
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "retryable": false,
    "details": []
  },
  "meta": {
    "requestId": "req_01abc..."
  }
}
```

### Standard Error Codes & HTTP Statuses
| Code | HTTP | Meaning |
| --- | --- | --- |
| `UNAUTHORIZED` | 401 | Missing, invalid, revoked, or expired token |
| `FORBIDDEN` | 403 | Role mismatch, cross-clinic/cross-session isolation violation, or disallowed CORS origin |
| `CONSENT_REQUIRED` | 403 | Patient attempted audio/interpretation before granting consent |
| `VOICE_APPROVAL_PROHIBITED` | 403 | Attempted voice-command approval of a prescription |
| `INVALID_SESSION` / `NOT_FOUND` | 404 | Session or resource does not exist |
| `EXPIRED_SESSION` | 410 | Consultation session TTL elapsed |
| `INVALID_INPUT` | 400 | Zod schema validation failure or out-of-bounds parameter |
| `INVALID_STATE_TRANSITION` | 409 | Action forbidden in current FSM state (e.g., doctor requesting unapproved patient brief) |
| `DRAFT_REVISION_CONFLICT` | 409 | `expectedDraftRevision` does not match latest revision |
| `PRESCRIPTION_VERSION_CONFLICT` | 409 | Teach-back session invalidated by a newer approved prescription version |
| `HUMAN_ASSISTANCE_REQUIRED` | 409 | Question escalated after 2 unsuccessful attempts (pass `voluntaryRetry: true` to retry) |
| `PAYLOAD_TOO_LARGE` | 413 | Request body exceeded size limit |
| `BLOCKING_VALIDATION_ISSUES` | 422 | Unresolved `BLOCKING` issues or unacknowledged `REVIEW_REQUIRED` warnings |
| `FREE_QUOTA_EXHAUSTED` | 429 | Monthly free-tier internal cap reached; switch to browser/touch/text fallback |
| `RATE_LIMIT_EXCEEDED` | 429 | Sliding-window rate limit exceeded |
| `SPEECH_SERVICE_UNAVAILABLE` | 503 | External speech/TTS provider failed or timed out |

### Binary Audio Retrieval Contract
Audio metadata endpoints (`POST /patient/listen`, `GET /prescription/audio`, `POST /agent/replay`) return the standard JSON envelope including `authorizedAudioUrl` and `audioDataUrl`.  
Appending `?format=binary` (or requesting the returned `authorizedAudioUrl` with the caller's `Authorization: Bearer <token>` header) streams raw `audio/mpeg` bytes with `Cache-Control: private, no-store` instead of the JSON envelope.

## 2. Authentication & Role Matrix
Present tokens via `Authorization: Bearer <token>` (or `X-Patient-Token` / `X-Share-Token`; WebSocket clients may pass `?token=<token>`).
- **Doctor token**: returned by `POST /api/v1/auth/login` (revoked on `POST /api/v1/auth/logout`). Scoped to `clinicId`.
- **Patient token**: returned once by `POST /api/v1/sessions`. Scoped strictly to one `sessionId`.
- **Caregiver share token**: returned once by `POST /api/v1/sessions/:sessionId/share`. Strictly read-only (`prescription`, `prescription/audio`, `prescription/history`, `sessions/:id`, `agent/progress`). Cannot mutate prescriptions or submit patient quiz answers.

## 3. Endpoints

### Authentication & Sessions
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Public | Health check & zero-cost provider mode status |
| `POST` | `/api/v1/auth/login` | Public | Doctor login (PBKDF2-SHA256 verified) |
| `POST` | `/api/v1/auth/logout` | Doctor | Revoke current doctor token |
| `POST` | `/api/v1/sessions` | Doctor | Create consultation session & patient token |
| `GET` | `/api/v1/sessions/:sessionId` | Doctor, Patient, Caregiver | Retrieve authoritative session summary (also polling fallback) |
| `POST` | `/api/v1/sessions/:sessionId/consent` | Patient | Record explicit patient consent (`v1.0-mr-en`) |
| `GET` | `/api/v1/sessions/:sessionId/ws` | Doctor, Patient, Caregiver | WebSocket upgrade to isolated `SessionRoom` DO (or recent event snapshot if non-upgrade GET) |

### Patient Workflow (`APPROVE — MIC/LISTEN — IMPROVE`)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/v1/sessions/:sessionId/patient/transcribe` | Patient | Marathi STT (`latest_long`, `mr-IN`, <= 55s, no raw audio stored) |
| `POST` | `/api/v1/sessions/:sessionId/patient/interpret` | Patient | Deterministic Marathi transcript structuring into draft |
| `GET` | `/api/v1/sessions/:sessionId/patient/draft` | Patient | Fetch current draft & `allowedActions: { approve, listen, improve }` |
| `POST` | `/api/v1/sessions/:sessionId/patient/listen` | Patient | Non-mutating playback of current interpreted Marathi note (`mutatedDraft: false`) |
| `POST` | `/api/v1/sessions/:sessionId/patient/improve` | Patient | Revise draft via speech/text; detects contradictions; invalidates stale audio |
| `POST` | `/api/v1/sessions/:sessionId/patient/approve` | Patient | Lock intake, generate labeled English brief (or `UNAVAILABLE`), emit `PATIENT_NOTE_APPROVED` |

#### Example: `GET /api/v1/sessions/:sessionId/patient/draft`
```json
{
  "success": true,
  "data": {
    "sessionId": "sess_...",
    "draftId": "pdrf_...",
    "draftRevision": 1,
    "status": "AWAITING_PATIENT_APPROVAL",
    "draftStatus": "READY_FOR_APPROVAL",
    "originalMarathiTranscript": "मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही.",
    "interpretedMarathiNote": "रुग्णाने सांगितलेली लक्षणे: ताप, डोकेदुखी. नसलेली लक्षणे (रुग्णानुसार): उलटी / मळमळ. कालावधी: दोन दिवसांपासून.",
    "chiefComplaint": "ताप, डोकेदुखी",
    "explicitlyReportedSymptoms": [
      { "text": "ताप", "normalizedKey": "fever", "negated": false, "uncertain": false },
      { "text": "डोकेदुखी", "normalizedKey": "headache", "negated": false, "uncertain": false },
      { "text": "उलटी / मळमळ", "normalizedKey": "nausea_vomiting", "negated": true, "uncertain": false }
    ],
    "explicitlyReportedDuration": "दोन दिवसांपासून",
    "patientReportedAllergies": [],
    "patientReportedCurrentMedicines": [],
    "unknownFields": ["patientReportedAllergies", "patientReportedCurrentMedicines"],
    "interpretationWarnings": [],
    "allowedActions": { "approve": true, "listen": true, "improve": true }
  },
  "meta": { "requestId": "req_...", "schemaVersion": "1.0" }
}
```

### Doctor Workflow (`APPROVE — IMPROVE`, no `Change` action)
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/sessions/:sessionId/doctor/patient-brief` | Doctor | Retrieve patient-approved Marathi note + labeled English clinical brief (409 if unapproved) |
| `POST` | `/api/v1/sessions/:sessionId/doctor/parse` | Doctor | Parse English/Hinglish dictation via deterministic parser & optionally save draft |
| `GET` | `/api/v1/sessions/:sessionId/doctor/draft` | Doctor | Fetch current prescription draft, validation issues & `allowedActions: { approve, improve }` |
| `POST` | `/api/v1/sessions/:sessionId/doctor/improve` | Doctor | Apply `ADD_ENTRY`, `REMOVE_ENTRY`, `CORRECT_FIELD`, `REPLACE_ENTRY`, `REPLACE_DRAFT`, or `UNDO_LAST` |
| `POST` | `/api/v1/sessions/:sessionId/doctor/approve` | Doctor | Safety Lock: manual-only approval, backend revalidation, idempotent immutable `rx_version` creation |

#### Example: `GET /api/v1/sessions/:sessionId/doctor/draft`
```json
{
  "success": true,
  "data": {
    "sessionId": "sess_...",
    "draftId": "rxdrf_...",
    "draftRevision": 1,
    "status": "AWAITING_DOCTOR_APPROVAL",
    "draftStatus": "NEEDS_CLARIFICATION",
    "validationLevel": "BLOCKING",
    "validationIssues": [
      {
        "id": "issue_0_missing_timing",
        "code": "MISSING_TIMING",
        "severity": "BLOCKING",
        "field": "timing",
        "itemIndex": 0,
        "message": "Explicit timing slots (e.g. morning, night) are required for frequency BD.",
        "ruleVersion": "1.0.0-structural",
        "requiresAcknowledgment": false
      }
    ],
    "allowedActions": { "approve": false, "improve": true },
    "canUndo": false
  },
  "meta": { "requestId": "req_...", "schemaVersion": "1.0" }
}
```

### Approved Prescription
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/sessions/:sessionId/prescription` | Doctor, Patient, Caregiver | Fetch latest immutable approved prescription version |
| `GET` | `/api/v1/sessions/:sessionId/prescription/audio` | Doctor, Patient, Caregiver | Fetch/synthesize approved Marathi prescription audio (JSON metadata or `?format=binary` MP3) |
| `GET` | `/api/v1/sessions/:sessionId/prescription/history` | Doctor, Patient, Caregiver | List all immutable approved prescription versions |

### Teach-Back Agent
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/v1/sessions/:sessionId/agent/start` | Patient | Start or resume teach-back quiz for latest approved `rx_version` |
| `GET` | `/api/v1/sessions/:sessionId/agent/question` | Patient | Retrieve current question (NEVER exposes expected answer) |
| `POST` | `/api/v1/sessions/:sessionId/agent/answer` | Patient | Submit voice (`latest_short`, `mr-IN`), touch, or text answer with idempotency |
| `POST` | `/api/v1/sessions/:sessionId/agent/replay` | Patient | Replay exact approved Marathi instruction audio |
| `GET` | `/api/v1/sessions/:sessionId/agent/progress` | Doctor, Patient, Caregiver | Read-only quiz progress summary |

### Supporting Services
| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/dashboard` | Doctor | Clinic-scoped operational session overview |
| `GET` | `/api/v1/dashboard/export` | Doctor | Clinic operational export (`?format=json` or `?format=csv`) |
| `GET` | `/api/v1/usage` | Doctor | Monthly free-tier quota utilization across STT, TTS, Translation |
| `POST` | `/api/v1/sessions/:sessionId/share` | Doctor | Create time-limited read-only caregiver share token |
| `DELETE` | `/api/v1/share/:shareId` | Doctor | Revoke caregiver share token immediately |
| `DELETE` | `/api/v1/sessions/:sessionId` | Doctor | Hard-delete session and cascade all associated records |

## 4. Typed WebSocket Events (`SessionRoom`)
All events conform to `WsEventSchema`:
```json
{
  "eventId": "evt_...",
  "type": "PRESCRIPTION_APPROVED",
  "sessionId": "sess_...",
  "occurredAt": "2026-11-29T00:00:00.000Z",
  "actorRole": "doctor",
  "payload": { "rxVersionId": "rxv_...", "versionNumber": 1, "isAmendment": false }
}
```
Supported event types:
`SESSION_CREATED`, `CONSENT_COMPLETED`, `PATIENT_NOTE_APPROVED`, `PRESCRIPTION_APPROVED`, `PRESCRIPTION_AMENDED`, `TEACHBACK_STARTED`, `TEACHBACK_PROGRESS_UPDATED`, `HUMAN_ASSISTANCE_REQUIRED`, `TEACHBACK_COMPLETED`, `SESSION_EXPIRED`.

## 5. Frontend Integration (`@vani/api-client`)
```ts
import {
  VaniApiClient,
  VaniSessionRealtimeClient,
  parsePrescription,
  WisprFlowTextareaSource,
  SYNTHETIC_INTEGRATION_FIXTURES,
} from '@vani/api-client';

const api = new VaniApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL,
});

// Immediate browser-side feedback while doctor dictates via Wispr Flow
const liveParse = parsePrescription(dictationText);
```
