# VANI Frontend Integration Handover Guide

Verified against local Cloudflare Workers (`wrangler 3.114.17`), local D1 SQLite, and local `SessionRoom` Durable Object on `http://localhost:8787`.  
All metered Google Cloud services remain disabled by default (`ENABLE_LIVE_* = false`, INR 0 zero-cost mode).

---

## 1. Exact Backend Startup Commands

```bash
# 1. Install dependencies
npm install

# 2. Create local Worker environment variables (zero-cost mock mode)
cp -n .dev.vars.example .dev.vars

# 3. Apply D1 migrations to local state (.wrangler/state)
npm run db:migrate:local

# 4. Seed PBKDF2-hashed synthetic demo doctor credentials into local D1
node scripts/seed-local.mjs > /tmp/vani-seed-auth.sql
npx wrangler d1 execute vani-db --local --persist-to .wrangler/state --file /tmp/vani-seed-auth.sql
rm -f /tmp/vani-seed-auth.sql

# 5. Start local Cloudflare Worker API + SessionRoom Durable Object
npm run dev
```

Verify the running server:
```bash
curl -s http://localhost:8787/api/v1/health
```

- **Local Backend HTTP Base URL**: `http://localhost:8787`
- **Local Backend WebSocket Base URL**: `ws://localhost:8787`
- **Default Allowed Local CORS Origins** (`.dev.vars.example`):
  - `http://localhost:5173`
  - `http://localhost:3000`
  - `http://127.0.0.1:5173`

---

## 2. Required Public Frontend Environment Variables

Only public configuration is permitted in Vite environment variables:

```env
VITE_API_BASE_URL=http://localhost:8787
```

Never place Google API keys, `TOKEN_PEPPER`, or server secrets in `VITE_*` variables.

---

## 3. `@vani/api-client` Initialization & Exports

Verified browser-safe ESM bundle (`packages/api-client/src/index.ts`, 0 Worker/Node/secret imports).

Actual exported symbols from `@vani/api-client`:
- **REST & Error Classes**: `VaniApiClient`, `VaniApiClientError`
- **Realtime Client**: `VaniSessionRealtimeClient`
- **Audio WAV Encoding & Turn-Taking**: `convertAudioBlobToPcmWav`, `encodeFloat32ToPcmWav`, `mixToMono`, `resampleMonoPcm`, `uint8ArrayToBase64`, `VoiceConversationController`
- **Endpoints & Schemas**: `API_PREFIX`, `API_ENDPOINTS`, all Zod schemas & enums (`PatientStateEnum`, `DoctorStateEnum`, `AgentStateEnum`, `VoiceTurnStateEnum`, `DraftStatusEnum`, `ValidationLevelEnum`, `WsEventSchema`, `WsEventTypeEnum`, etc.)
- **Browser-Side Prescription Parser & Safety**: `parsePrescription`, `revalidatePrescriptionDraftItems`, `validatePrescriptionItems`, `STRUCTURAL_SAFETY_DISCLAIMER`
- **Synthetic Dictionary**: `SYNTHETIC_MEDICINE_DICTIONARY`, `getDictionaryVersion`, `lookupExactMedicine`, `suggestMedicines`
- **Doctor Dictation (Wispr Flow & Manual)**: `WisprFlowTextareaSource`, `ManualDictationSource`, `detectVoiceApprovalCommand`
- **Synthetic Fixtures**: `SYNTHETIC_INTEGRATION_FIXTURES`

### Client Initialization Example

```ts
import {
  VaniApiClient,
  VaniApiClientError,
  VaniSessionRealtimeClient,
  parsePrescription,
  WisprFlowTextareaSource,
  SYNTHETIC_INTEGRATION_FIXTURES,
  type WsEvent,
} from '@vani/api-client';

let activeToken: string | null = null;

export const vaniClient = new VaniApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL,
  getToken: () => activeToken,
});

export function setActiveToken(token: string | null) {
  activeToken = token;
}
```

> You may also pass a per-call `token` argument to any `VaniApiClient` method (recommended when a single demo page holds separate doctor and patient tokens).

---

## 4. Synthetic Login Credentials & Session Setup

### Synthetic Demo Doctors (Seeded Locally)

| Clinic | Doctor ID | Email | Password |
| --- | --- | --- | --- |
| `clinic_demo_pune` | `doc_demo_1` | `dr.kulkarni@vani.demo` | `VaniDemoPassword!2026` |
| `clinic_demo_nagpur` | `doc_demo_2` | `dr.deshmukh@vani.demo` | `VaniDemoPassword!2026` |

### 4.1 Doctor Login (`POST /api/v1/auth/login`)

```ts
const loginRes = await vaniClient.login(SYNTHETIC_INTEGRATION_FIXTURES.demoDoctorCredentials);
const doctorToken = loginRes.data.accessToken;
```

Verified response:
```json
{
  "success": true,
  "data": {
    "accessToken": "<DOCTOR_ACCESS_TOKEN>",
    "expiresAt": "2026-11-29T08:47:25.844Z",
    "doctor": {
      "doctorId": "doc_demo_1",
      "clinicId": "clinic_demo_pune",
      "displayName": "Dr. Sneha Kulkarni (Synthetic)",
      "email": "dr.kulkarni@vani.demo"
    }
  },
  "meta": {
    "requestId": "req_69479bfb58f2419aa52aac0c54e887c1",
    "schemaVersion": "1.0"
  }
}
```

### 4.2 Create Consultation Session (`POST /api/v1/sessions`)

```ts
const sessionRes = await vaniClient.createSession(
  { patientLabel: 'Synthetic Demo Patient', preferredLanguage: 'mr-IN' },
  doctorToken
);
const { sessionId, patientAccessToken } = sessionRes.data;
```

Verified response:
```json
{
  "success": true,
  "data": {
    "sessionId": "sess_9134b26ee74342088090993e8acaa8d3",
    "clinicId": "clinic_demo_pune",
    "doctorId": "doc_demo_1",
    "patientAccessToken": "<PATIENT_ACCESS_TOKEN>",
    "patientState": "CONSENT_PENDING",
    "doctorState": null,
    "agentState": "NOT_STARTED",
    "expiresAt": "2026-12-01T20:47:25.849Z",
    "createdAt": "2026-11-28T20:47:25.849Z"
  },
  "meta": {
    "requestId": "req_1d3ef91bc43e4f11baee67cb437081d0",
    "schemaVersion": "1.0"
  }
}
```

> Store `patientAccessToken` only in memory/session storage for the patient device; it is hashed at rest in D1 and cannot be recovered later.

---

## 5. Patient Workflow Integration (`APPROVE — MIC/LISTEN — IMPROVE`)

All patient endpoints require `patientAccessToken`. Audio/transcription calls fail with `403 CONSENT_REQUIRED` until consent is accepted.

```ts
// 1. Record explicit consent
await vaniClient.submitConsent(
  sessionId,
  { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
  patientAccessToken
);

// 2. Convert browser MediaRecorder Blob to genuine 24 kHz mono 16-bit PCM WAV (for Meta Muse STT)
//    and transcribe (mock provider active by default until ENABLE_LIVE_STT=true)
const wav = await convertAudioBlobToPcmWav(recordedBlob, { targetSampleRate: 24000, maxDurationSeconds: 55 });
const tr = await vaniClient.patientTranscribe(
  sessionId,
  {
    audioBase64: wav.audioBase64,
    encoding: 'WAV',
    sampleRateHertz: wav.sampleRateHertz,
    durationSeconds: wav.durationSeconds,
    languageCode: 'mr-IN',
    // Optional in local zero-cost mock mode:
    mockTranscript: SYNTHETIC_INTEGRATION_FIXTURES.patientMarathiTranscripts.feverAndHeadache,
  },
  patientAccessToken
);
// tr.data includes: { transcript, provider, model: "muse-voice-transcribe-1.0",
//   confidence: null, confidenceAvailable: false, audioDurationSeconds, latencyMs, providerMode }

// 3. Deterministically interpret transcript into structured patient draft
const draftRes = await vaniClient.patientInterpret(
  sessionId,
  { transcript: tr.data.transcript },
  patientAccessToken
);
let currentRevision = draftRes.data.draftRevision;
// Render primary buttons strictly from draftRes.data.allowedActions:
// { approve: true, listen: true, improve: true }

// 4. MIC/LISTEN — non-mutating Marathi readback (does NOT record, modify, or submit)
const listenRes = await vaniClient.patientListen(sessionId, patientAccessToken);

// 5. IMPROVE — creates a new revision and invalidates outdated audio cache
const improvedRes = await vaniClient.patientImprove(
  sessionId,
  {
    expectedDraftRevision: currentRevision,
    operation: 'APPEND', // or 'REPLACE_ALL' | 'CORRECT_DURATION' | 'ADD_ALLERGY' | 'ADD_MEDICINE' | 'REMOVE_SYMPTOM' | 'CLARIFY'
    correctionText: 'मला थोडा घसादुखी पण आहे.',
  },
  patientAccessToken
);
currentRevision = improvedRes.data.draft.draftRevision;
// If improvedRes.data.needsClarification === true, show improvedRes.data.clarificationPromptMarathi
// and prompt the patient to clarify or submit operation: 'REPLACE_ALL'.

// 6. APPROVE — locks latest revision, generates labeled English brief, notifies doctor
const approveRes = await vaniClient.patientApprove(
  sessionId,
  { expectedDraftRevision: currentRevision, idempotencyKey: `pat-approve-${sessionId}-r${currentRevision}` },
  patientAccessToken
);
```

### Verified Patient Draft Response (`POST /api/v1/sessions/:sessionId/patient/interpret`)

```json
{
  "success": true,
  "data": {
    "sessionId": "sess_9134b26ee74342088090993e8acaa8d3",
    "draftId": "pdrf_8ae553fb9ace4aa6ad8e26956946dae5",
    "draftRevision": 1,
    "status": "AWAITING_PATIENT_APPROVAL",
    "draftStatus": "READY_FOR_APPROVAL",
    "originalMarathiTranscript": "मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही. पेनिसिलिनची अ‍ॅलर्जी आहे.",
    "interpretedMarathiNote": "रुग्णाने सांगितलेली लक्षणे: ताप, डोकेदुखी. नसलेली लक्षणे (रुग्णानुसार): उलटी / मळमळ. कालावधी: दोन दिवसांपासून. अ‍ॅलर्जी: पेनिसिलिन.",
    "chiefComplaint": "ताप, डोकेदुखी",
    "explicitlyReportedSymptoms": [
      { "text": "ताप", "normalizedKey": "fever", "negated": false, "uncertain": false },
      { "text": "डोकेदुखी", "normalizedKey": "headache", "negated": false, "uncertain": false },
      { "text": "उलटी / मळमळ", "normalizedKey": "nausea_vomiting", "negated": true, "uncertain": false }
    ],
    "explicitlyReportedDuration": "दोन दिवसांपासून",
    "patientReportedAllergies": ["पेनिसिलिन"],
    "patientReportedCurrentMedicines": [],
    "unknownFields": ["patientReportedCurrentMedicines"],
    "interpretationWarnings": [],
    "allowedActions": { "approve": true, "listen": true, "improve": true },
    "createdAt": "2026-11-28T20:47:25.877Z",
    "updatedAt": "2026-11-28T20:47:25.877Z"
  },
  "meta": { "requestId": "req_b97477a1f9ce461d8a96bdc55ae1b5ce", "schemaVersion": "1.0" }
}
```

### Verified Patient Approve Response (`POST /api/v1/sessions/:sessionId/patient/approve`)

```json
{
  "success": true,
  "data": {
    "sessionId": "sess_9134b26ee74342088090993e8acaa8d3",
    "status": "WAITING_FOR_DOCTOR",
    "intake": {
      "intakeId": "intk_fee52128a9224c9a9268d5d786f07835",
      "sessionId": "sess_9134b26ee74342088090993e8acaa8d3",
      "approvedDraftRevision": 2,
      "approvedMarathiNote": "रुग्णाने सांगितलेली लक्षणे: ताप, डोकेदुखी, घसादुखी. नसलेली लक्षणे (रुग्णानुसार): उलटी / मळमळ. कालावधी: दोन दिवसांपासून. अ‍ॅलर्जी: पेनिसिलिन.",
      "englishClinicalBrief": "[SIMULATED MACHINE TRANSLATION — PATIENT-REPORTED, NOT A DIAGNOSIS] Reported symptoms: fever, headache, sore throat. Explicitly denied symptoms: nausea / vomiting. Reported duration: दोन दिवसांपासून. Patient-reported allergies: पेनिसिलिन.",
      "translationStatus": "MOCK_TRANSLATED",
      "translationProviderMode": "mock",
      "labels": {
        "machineTranslated": true,
        "patientReported": true,
        "disclaimer": "Machine-translated and patient-reported information only. Verify clinically with the patient; not a medical diagnosis."
      },
      "approvedAt": "2026-11-28T20:47:25.900Z"
    }
  },
  "meta": { "requestId": "req_54ceccde24324bda8ac12f0c4681b323", "schemaVersion": "1.0" }
}
```

---

## 6. Doctor Workflow Integration (`APPROVE — IMPROVE`, No `Change` Action)

All doctor endpoints require `doctorToken`. Use `parsePrescription()` locally in the browser for instant keystroke/Wispr Flow feedback, and call `doctorParse` when saving the draft to the backend.

```ts
// 1. Retrieve patient-approved Marathi note + labeled English clinical brief
// Returns 409 INVALID_STATE_TRANSITION if the patient has not approved yet.
const briefRes = await vaniClient.doctorGetPatientBrief(sessionId, doctorToken);

// 2. Attach Wispr Flow to the doctor's focused <textarea> and parse locally for instant UI feedback
const source = new WisprFlowTextareaSource(textareaElement);
source.subscribe((evt) => {
  const livePreview = parsePrescription(evt.text);
  // Show livePreview.items, livePreview.validationIssues, and livePreview.structuralSafetyDisclaimer
});
source.start();

// 3. Persist parsed draft on the backend
const parseRes = await vaniClient.doctorParse(
  sessionId,
  { text: source.getCurrentText(), source: 'wispr_flow', saveDraft: true },
  doctorToken
);
let rxDraftRevision = parseRes.data.draft!.draftRevision;

// 4. IMPROVE — supports ADD_ENTRY, REMOVE_ENTRY, CORRECT_FIELD, REPLACE_ENTRY, REPLACE_DRAFT, UNDO_LAST
const improvedRx = await vaniClient.doctorImprove(
  sessionId,
  {
    expectedDraftRevision: rxDraftRevision,
    operation: {
      type: 'CORRECT_FIELD',
      itemIndex: 0,
      field: 'timing',
      value: ['morning', 'night'],
    },
  },
  doctorToken
);
rxDraftRevision = improvedRx.data.draft.draftRevision;

// 5. APPROVE (Manual Safety Lock — NEVER pass triggerSource: 'voice_command')
const acknowledgedWarningIds = improvedRx.data.draft.validationIssues
  .filter((i) => i.severity === 'REVIEW_REQUIRED' && i.requiresAcknowledgment)
  .map((i) => i.id);

const approvedRx = await vaniClient.doctorApprove(
  sessionId,
  {
    expectedDraftRevision: rxDraftRevision,
    acknowledgedWarningIds,
    triggerSource: 'explicit_ui_click',
    idempotencyKey: `rx-approve-${sessionId}-r${rxDraftRevision}`,
  },
  doctorToken
);
```

### Verified Blocking Draft vs. Approved Prescription Responses

**Blocking draft (`POST /api/v1/sessions/:sessionId/doctor/parse` with missing timing):**
```json
{
  "success": true,
  "data": {
    "draft": {
      "draftId": "rxdrf_627170a732064461a17a6b3691c4c333",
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
    }
  },
  "meta": { "requestId": "req_e600302aacc348849f46595edf8511c8", "schemaVersion": "1.0" }
}
```

**Immutable approved version (`POST /api/v1/sessions/:sessionId/doctor/approve` — HTTP 201):**
```json
{
  "success": true,
  "data": {
    "rxVersionId": "rxv_933ed69a80814c96bc1044de88c0c557",
    "sessionId": "sess_9134b26ee74342088090993e8acaa8d3",
    "versionNumber": 1,
    "approvedByDoctorId": "doc_demo_1",
    "approvedFromDraftRevision": 2,
    "templateVersion": "1.0.0-mr-synthetic",
    "dictionaryVersion": "1.0.0-synthetic",
    "parserVersion": "1.0.0",
    "items": [
      {
        "itemId": "rxi_bda9a441d2e34028993cf09057df7548",
        "medicineId": "SYN_MED_001",
        "displayName": "Paracetamol",
        "strength": "500mg",
        "medicineForm": "tablet",
        "prescribedQuantity": 1,
        "quantityUnit": "tablet",
        "frequency": "BD",
        "timing": ["morning", "night"],
        "foodRelation": "after_food",
        "duration": { "value": 5, "unit": "days" },
        "specialInstructions": null
      }
    ],
    "marathiInstructions": [
      {
        "itemId": "item_1",
        "medicineName": "Paracetamol",
        "marathiText": "पॅरासिटामॉल (500mg) गोळी: 1 गोळी दिवसातून दोनदा (सकाळी आणि रात्री), जेवणानंतर, 5 दिवस घ्या.",
        "templateId": "RX_ITEM_INSTRUCTION_V1",
        "templateVersion": "1.0.0-mr-synthetic"
      }
    ],
    "isLatest": true
  },
  "meta": { "requestId": "req_33d1701d77f746e5bbd5a35cd1e26e6f", "schemaVersion": "1.0" }
}
```

---

## 7. Teach-Back Agent Integration

Patient endpoints (`agentStart`, `agentGetQuestion`, `agentAnswer`, `agentReplay`) require `patientAccessToken` (caregiver tokens are rejected with `403 FORBIDDEN`). Read-only progress (`agentGetProgress`) is accessible to `doctor`, `patient`, and `caregiver`.

```ts
// 1. Start or resume quiz for latest approved Rx version
const tbRes = await vaniClient.agentStart(sessionId, {}, patientAccessToken);
// Render tbRes.data.explanationTextMarathi and tbRes.data.currentQuestion.questionTextMarathi
// plus touch fallback buttons from tbRes.data.currentQuestion.touchOptions

// 2a. Submit spoken answer (uses Google STT latest_short or mock)
const voiceAns = await vaniClient.agentAnswer(
  sessionId,
  {
    questionId: tbRes.data.currentQuestion!.questionId,
    inputMode: 'voice',
    mockTranscript: 'एक गोळी',
    mockConfidence: 0.95,
    durationSeconds: 3,
    idempotencyKey: `ans-${tbRes.data.currentQuestion!.questionId}-1`,
  },
  patientAccessToken
);

// 2b. Or submit structured touch option (recommended fallback on uncertain STT or quota exhaustion)
const touchAns = await vaniClient.agentAnswer(
  sessionId,
  {
    questionId: voiceAns.data.currentQuestion!.questionId,
    inputMode: 'touch',
    touchValue: voiceAns.data.currentQuestion!.touchOptions[0]!.value,
  },
  patientAccessToken
);

// 3. Replay exact approved Marathi instruction without changing quiz state
const replayRes = await vaniClient.agentReplay(
  sessionId,
  { questionId: touchAns.data.currentQuestion?.questionId },
  patientAccessToken
);

// 4. Fetch progress (patient, doctor, or read-only caregiver)
const progressRes = await vaniClient.agentGetProgress(sessionId, doctorToken);
```

### Verified Human-Assistance Escalation Payload (`POST /api/v1/sessions/:sessionId/agent/answer`)

After 2 unsuccessful attempts on a question, the agent escalates to human assistance (`contactClinicianOffer: true`), notifies the doctor via `HUMAN_ASSISTANCE_REQUIRED`, and advances to the remaining open question without trapping the patient:

```json
{
  "success": true,
  "data": {
    "quizSessionId": "tbs_6c7bc6dad58543688c11130fe0cd0b85",
    "rxVersionNumber": 1,
    "agentState": "AWAITING_ANSWER",
    "progress": {
      "totalQuestions": 4,
      "verifiedFirstAttempt": 1,
      "verifiedAfterExplanation": 1,
      "unverified": 0,
      "humanAssistanceRequired": 1,
      "pending": 1,
      "fullyUnderstood": false,
      "percentVerified": 50
    },
    "feedback": {
      "outcome": "HUMAN_ASSISTANCE_REQUIRED",
      "feedbackTextMarathi": "काळजी करू नका, आपण पुन्हा एकदा डॉक्टरांची मंजूर सूचना ऐकूया: पॅरासिटामॉल (500mg) गोळी: 1 गोळी दिवसातून दोनदा (सकाळी आणि रात्री), जेवणानंतर, 5 दिवस घ्या. या औषधाबद्दल डॉक्टर किंवा फार्मासिस्ट यांच्याशी बोलून खात्री करून घ्या. तुम्ही इतर प्रश्नांची उत्तरे पुढे देऊ शकता किंवा नंतर पुन्हा प्रयत्न करू शकता.",
      "approvedInstructionReplayMarathi": "पॅरासिटामॉल (500mg) गोळी: 1 गोळी दिवसातून दोनदा (सकाळी आणि रात्री), जेवणानंतर, 5 दिवस घ्या.",
      "audioProviderMode": "mock",
      "contactClinicianOffer": true
    }
  },
  "meta": { "requestId": "req_b6844d09566044c08a0ed9656287597d", "schemaVersion": "1.0" }
}
```

> If a doctor amends an approved prescription (creating `versionNumber: 2`), `agentGetQuestion` and `agentAnswer` return `409 PRESCRIPTION_VERSION_CONFLICT`. Call `agentStart(sessionId, {}, patientAccessToken)` to start verification for the new version (`versionInvalidated: true`).

---

## 8. WebSocket Connection & Polling Recovery

Use `VaniSessionRealtimeClient`, which connects to `ws://localhost:8787/api/v1/sessions/:sessionId/ws?token=<token>` (auto-upgraded to `wss://` when `baseUrl` is `https://`), automatically recovers authoritative state from D1 via `GET /api/v1/sessions/:sessionId` on connect/reconnect, and falls back to polling if WebSockets disconnect.

```ts
const realtime = new VaniSessionRealtimeClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL,
  sessionId,
  token: doctorToken, // or patientAccessToken / caregiverShareToken
  apiClient: vaniClient,
  pollIntervalMs: 5000,
  onEvent: (event: WsEvent) => {
    switch (event.type) {
      case 'CONSENT_COMPLETED':
      case 'PATIENT_NOTE_APPROVED':
      case 'PRESCRIPTION_APPROVED':
      case 'PRESCRIPTION_AMENDED':
      case 'TEACHBACK_STARTED':
      case 'TEACHBACK_PROGRESS_UPDATED':
      case 'HUMAN_ASSISTANCE_REQUIRED':
      case 'TEACHBACK_COMPLETED':
        // Refresh relevant screen state from API
        break;
    }
  },
  onSessionRecovered: (summary) => {
    // Sync authoritative D1 state (patientState, doctorState, agentState, latestRxVersionNumber)
  },
});

realtime.connect();
// On unmount:
realtime.disconnect();
```

---

## 9. Audio Playback Integration (JSON Data URL & Binary MP3)

Every audio-producing endpoint (`patientListen`, `getPrescriptionAudio`, `agentStart`, `agentGetQuestion`, `agentAnswer`, `agentReplay`) provides two playback options:

1. **Immediate inline playback (`audioDataUrl`)**:
   ```ts
   if (listenRes.data.audioAvailable && listenRes.data.audioDataUrl) {
     const audio = new Audio(listenRes.data.audioDataUrl);
     await audio.play();
   } else {
     // Explicit text-only fallback when audioAvailable === false
   }
   ```
2. **Authorized binary `audio/mpeg` fetch (`fetchAuthorizedAudioBuffer`)** — sends `Authorization: Bearer <token>` and works cross-origin with CORS (`Access-Control-Allow-Origin` verified on `http://localhost:5173`):
   ```ts
   const rxAudio = await vaniClient.getPrescriptionAudio(sessionId, { token: patientAccessToken });
   if (rxAudio.data.audioAvailable && rxAudio.data.authorizedAudioUrl) {
     const { buffer, contentType } = await vaniClient.fetchAuthorizedAudioBuffer(
       rxAudio.data.authorizedAudioUrl,
       patientAccessToken
     );
     const blobUrl = URL.createObjectURL(new Blob([buffer], { type: contentType }));
     const audio = new Audio(blobUrl);
     audio.onended = () => URL.revokeObjectURL(blobUrl);
     await audio.play();
   }
   ```

> Do NOT pass `authorizedAudioUrl` directly to `<audio src=...>` without fetching via `fetchAuthorizedAudioBuffer`, because HTML `<audio>` elements cannot attach `Authorization` headers.

---

## 10. Error Handling Contract

All non-2xx responses throw `VaniApiClientError` with `{ status, code, message, retryable, requestId, details }`:

```ts
try {
  await vaniClient.patientTranscribe(sessionId, payload, patientAccessToken);
} catch (err) {
  if (err instanceof VaniApiClientError) {
    if (err.code === 'CONSENT_REQUIRED') {
      // Redirect to consent screen
    } else if (err.code === 'FREE_QUOTA_EXHAUSTED' || err.code === 'SPEECH_SERVICE_UNAVAILABLE') {
      // Activate browser speech / touch / text fallback
    } else if (err.code === 'DRAFT_REVISION_CONFLICT') {
      // Re-fetch latest draft revision via patientGetDraft / doctorGetDraft
    }
  }
}
```

---

## 11. Current Mock vs. Live Provider Limitations

- **Meta Muse STT (`muse-voice-transcribe-1.0`, `ENABLE_LIVE_STT=false`)**: Metered API with `QUOTA_MUSE_MONTHLY_SECONDS=0` by default. In mock mode returns `providerMode: "mock"`, `confidenceAvailable: false` (unless `mockConfidence` is passed). In live mode requires validated mono 16-bit PCM WAV (24 kHz preferred or 16 kHz, ≤55s) and returns `confidence: null`, `confidenceAvailable: false`. Use `browserFallbackTranscript` for zero-quota browser fallback.
- **Google Chirp 3 HD TTS (`mr-IN-Chirp3-HD-Kore`, `ENABLE_LIVE_TTS=false`)**: Uses server-side OAuth 2.0 Service Account auth when enabled. In mock mode returns `providerMode: "mock"` (or `"static"` for fixed prompts) with a valid silent MP3 frame stub (96 bytes).
- **Turn-Taking Guard (`VoiceConversationController`)**: Use `VoiceConversationController` from `@vani/api-client` to coordinate `IDLE → RECORDING → TRANSCRIBING → PROCESSING → READY_FOR_REVIEW → SYNTHESIZING → PLAYING_AUDIO → AWAITING_RESPONSE → EVALUATING → COMPLETED | ERROR`, block mic capture during TTS playback, and ignore stale audio responses across draft revisions.
- **Translation (`ENABLE_LIVE_TRANSLATION=false`)**: Returns `translationStatus: "MOCK_TRANSLATED"` and `translationProviderMode: "mock"`, explicitly prefixed with `[SIMULATED MACHINE TRANSLATION — PATIENT-REPORTED, NOT A DIAGNOSIS]`. When quota is exhausted or live translation fails, `translationStatus` is `"UNAVAILABLE"` and `englishClinicalBrief` is `null` while the approved Marathi note is preserved.
- **See also**: [docs/VOICE_INTEGRATION.md](file:///Users/nafisdevtale/Documents/GitHub/Vani/docs/VOICE_INTEGRATION.md) for credential setup, quota caps, and live smoke-test commands.
- **Synthetic Data Only**: Medicine IDs (`SYN_MED_001`–`SYN_MED_025`), clinic/doctor accounts, and Marathi templates are synthetic demonstration records and require professional pharmacist, native Marathi linguistic, and clinical/legal review prior to real patient use.
