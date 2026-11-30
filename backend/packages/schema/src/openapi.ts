// purpose: OpenAPI 3.1 contract specification and canonical examples derived from @vani/schema.
export const EXAMPLE_RESPONSES = {
  clinicLogin: {
    token: 'vani_doc_demo_token_abc123',
    clinicId: 'clinic_demo_pune',
    doctorId: 'doc_demo_1',
    displayName: 'Dr. Sneha Kulkarni',
    expiresAt: 1796000000,
  },
  createSession: {
    sessionId: 'sess_demo_001',
    clinicId: 'clinic_demo_pune',
    doctorId: 'doc_demo_1',
    patientToken: 'pat_tok_demo_001',
    patientUrl: 'http://localhost:5173/s/pat_tok_demo_001',
    qrPayload: 'http://localhost:5173/s/pat_tok_demo_001',
    expiresAt: 1796259200,
    dictionaryVersion: '1.0.0-synthetic',
    templateVersion: '1.0.0-mr',
  },
  sessionSnapshot: {
    sessionId: 'sess_demo_001',
    clinicId: 'clinic_demo_pune',
    doctorId: 'doc_demo_1',
    patientLabel: 'Sunanda',
    lang: 'mr-IN' as const,
    status: 'open' as const,
    consentVersion: 'v1.0-mr',
    consentAt: 1796000010,
    dictionaryVersion: '1.0.0-synthetic',
    templateVersion: '1.0.0-mr',
    createdAt: 1796000000,
    expiresAt: 1796259200,
    brief: null,
    latestRx: null,
    teachbackResults: [],
  },
  consent: {
    sessionId: 'sess_demo_001',
    consentVersion: 'v1.0-mr',
    consentAt: 1796000010,
  },
  stt: {
    text: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    normalizedText: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    detectedLanguage: 'Marathi',
    turns: [{ startMs: 0, endMs: 1850, text: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.', speaker: null }],
    durationSec: 1.85,
    budgetRemainingSec: 238.15,
    provider: 'mock',
    ms: 12,
    purpose: 'intake' as const,
    qid: null,
  },
  intakeRefine: {
    sessionId: 'sess_demo_001',
    state: 'awaiting_confirm' as const,
    rev: 1,
    retries: 0,
    fields: {
      complaint: 'ताप आणि डोकेदुखी',
      duration_text: '२ दिवस',
      duration_days: 2,
      severity: null,
      associated: [] as string[],
      negatives: [] as string[],
      allergies: [] as string[],
      current_meds: [] as string[],
      other: null,
    },
    cleanMr: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    chips: [
      { id: 'c_1', kind: 'complaint' as const, label_mr: 'तक्रार: ताप आणि डोकेदुखी', icon: 'thermometer', value: 'ताप आणि डोकेदुखी', editable: true },
      { id: 'c_2', kind: 'duration' as const, label_mr: 'कालावधी: २ दिवस', icon: 'clock', value: '२ दिवस', editable: true },
    ],
    urgentFlagCount: 0,
    source: 'rules-short' as const,
    checks: { pass: true, failures: [] as string[] },
  },
  intakeConfirm: {
    sessionId: 'sess_demo_001',
    state: 'delivered' as const,
    rev: 2,
    retries: 0,
    cleanMr: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    translateStatus: 'pending' as const,
    brief: {
      sessionId: 'sess_demo_001',
      chiefComplaint: 'ताप आणि डोकेदुखी',
      duration: '2 दिवसांपासून',
      fever: 'yes' as const,
      allergy: null,
      currentMeds: null,
      transcriptMr: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      briefText: 'Marathi (translation pending): दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      translated: false,
      translationLabel: 'English translation pending',
      patientReportedDisclaimer: 'Patient-reported, unverified. Machine brief — not a diagnosis.',
      createdAt: 1796000025,
      state: 'delivered' as const,
      rev: 2,
      retries: 0,
      badge: 'confirmed' as const,
      confirmDecision: 'approve' as const,
      confirmedAt: 1796000025,
      langDetected: 'Marathi',
      cleanMr: 'दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      cleanSource: 'rules-short' as const,
      briefEn: null,
      translateStatus: 'pending' as const,
      translateProvider: 'pending',
      urgentFlags: [],
    },
  },
  intakeOriginal: {
    sessionId: 'sess_demo_001',
    transcriptRaw: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    transcriptNorm: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    langDetected: 'Marathi',
    auditedAt: 1796000040,
  },
  intake: {
    sessionId: 'sess_demo_001',
    brief: {
      sessionId: 'sess_demo_001',
      chiefComplaint: 'ताप आणि डोकेदुखी',
      duration: '2 दिवसांपासून',
      fever: 'yes' as const,
      allergy: null,
      currentMeds: null,
      transcriptMr: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      briefText:
        'Marathi (untranslated): मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे. | Duration: 2 दिवसांपासून | Fever: yes | Allergies/Meds (patient-reported, unverified): none reported',
      translated: false,
      translationLabel: 'Marathi (untranslated)',
      patientReportedDisclaimer: 'Patient-reported, unverified. Machine brief — not a diagnosis.',
      createdAt: 1796000020,
    },
  },
  rxLatest: {
    sessionId: 'sess_demo_001',
    version: 1,
    lockedAt: 1796000100,
    lockedBy: 'doc_demo_1',
    dictionaryVersion: '1.0.0-synthetic',
    templateVersion: '1.0.0-mr',
    acknowledgedWarnings: [],
    amendmentReason: null,
    items: [
      {
        idx: 0,
        drugId: 'SYN_MED_001',
        drugName: 'Paracetamol',
        strength: '500mg',
        form: 'tablet' as const,
        dosePerIntake: 1,
        slots: ['M' as const, 'N' as const],
        food: 'after' as const,
        days: 5,
        prn: false,
        note: null,
      },
    ],
    summary400: 'Paracetamol 500mg tablet: M-N, after food, 5d',
    summarySource: 'deterministic' as const,
    dictationRaw: 'Tab Paracetamol 500mg 1-0-1 after food 5 days',
    marathiLines: [
      {
        idx: 0,
        drugName: 'Paracetamol',
        marathiText: 'Paracetamol ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या. 5 दिवस घ्यायची आहे.',
      },
    ],
  },
  teachback: {
    sessionId: 'sess_demo_001',
    version: 1,
    itemIdx: 0,
    drugName: 'Paracetamol',
    attempt: 1,
    answerSlots: ['M' as const, 'N' as const],
    answerFood: 'after' as const,
    pass: true,
    wrongFields: [] as Array<'slots' | 'food'>,
    confidence: 1,
    outcome: 'pass' as const,
    feedbackMr: 'शाब्बास! अगदी बरोबर सांगितले.',
    needsHuman: false,
    at: 1796000200,
  },
  dictionary: {
    version: '1.0.0-synthetic',
    drugs: [
      {
        drugId: 'SYN_MED_001',
        genericName: 'Paracetamol',
        brandAliases: ['Crocin', 'Dolo', 'Calpol'],
        form: 'tablet' as const,
        allowedForms: ['tablet' as const, 'syrup' as const],
        allowedStrengths: ['500mg', '650mg'],
        maxDailyMg: 4000,
        maxDailyMgSource: 'NLEM India / standard adult OTC cap (NEEDS_CLINICAL_REVIEW)',
        marathiHint: 'पॅरासिटामॉल',
        reviewStatus: 'NEEDS_CLINICAL_REVIEW' as const,
      },
    ],
  },
  templates: {
    lang: 'mr-IN' as const,
    version: '1.0.0-mr',
    reviewStatus: 'NEEDS_NATIVE_REVIEW' as const,
    consentText: 'मी संमती देतो/देते की माझा आवाज फक्त मजकूर तयार करण्यासाठी वापरला जाईल.',
    followupQuestions: [
      { id: 'q_duration', marathi: 'हा त्रास किती दिवसांपासून आहे?', english: 'Duration of problem?' },
      { id: 'q_fever', marathi: 'ताप आहे का?', english: 'Fever yes/no?' },
    ],
    slots: { M: 'सकाळी', A: 'दुपारी', N: 'रात्री' },
    food: { before: 'जेवणापूर्वी', after: 'जेवणानंतर', with: 'जेवणासोबत', empty: 'रिकाम्या पोटी' },
    forms: {
      tablet: 'गोळी',
      capsule: 'कॅप्सूल',
      syrup: 'सिरप',
      suspension: 'सस्पेंशन',
      drops: 'थेंब',
      inhaler: 'इनहेलर',
      ointment: 'मलम',
      cream: 'क्रीम',
      gel: 'जेल',
      injection: 'इंजेक्शन',
      sachet: 'पुडी',
      spray: 'स्प्रे',
    },
    ifNeeded: 'गरज असल्यास',
    durationFrame: '{n} दिवस',
    sentenceFrame: '{drug} ही {form} {timing} {food} घ्या. {n} दिवस घ्यायची आहे.',
    teachbackFrame: 'ही {form} तुम्ही कधी घ्याल?',
    affirmations: {
      pass: 'शाब्बास! अगदी बरोबर सांगितले.',
      retryOnce: 'काही हरकत नाही, आपण पुन्हा एकदा ऐकूया.',
      needsHuman: 'कृपया ही गोळी घेण्यापूर्वी डॉक्टर किंवा फार्मासिस्टना विचारा.',
    },
  },
  ttsNotIntegrated: {
    type: 'https://vani.health/errors/NOT_INTEGRATED',
    title: 'TTS Not Integrated',
    status: 501,
    detail: 'TTS is deferred in vani-backend-v1 (TTS_ENABLED=false).',
    code: 'NOT_INTEGRATED' as const,
    audioUrl: null,
    cached: false,
    voice: 'mr-IN-Chirp3-HD-Kore',
  },
  dashboard: {
    clinicId: 'clinic_demo_pune',
    visits: 1,
    lockedPrescriptions: 1,
    teachback: {
      totalItems: 1,
      passFirstTry: 1,
      passAfterReplay: 0,
      flagged: 0,
      passRate: 1,
    },
    sessions: [
      {
        sessionId: 'sess_demo_001',
        patientLabel: 'Sunanda',
        status: 'locked',
        rxVersion: 1,
        flaggedCount: 0,
        createdAt: 1796000000,
      },
    ],
  },
  deleteSession: {
    sessionId: 'sess_demo_001',
    deleted: true as const,
  },
  health: {
    ok: true as const,
    sttProvider: 'mock',
    refineProvider: 'rules',
    ttsEnabled: false,
    translateProvider: 'pending',
    sttLanguages: ['Marathi', 'Hindi', 'English'],
    ts: 1796000000,
  },
} as const;

export function buildOpenApiDocument() {
  const errRef = { $ref: '#/components/schemas/ProblemDetails' };
  const errResp = (desc: string) => ({
    description: desc,
    content: { 'application/problem+json': { schema: errRef } },
  });

  return {
    openapi: '3.1.0',
    info: {
      title: 'Vani OPD Voice Backend API',
      version: '1.0.0',
      description: 'Deterministic Marathi-first OPD intake, prescription safety lock, and teach-back API.',
    },
    servers: [{ url: 'http://127.0.0.1:8787' }],
    paths: {
      '/v1/health': {
        get: {
          summary: 'Liveness check',
          responses: {
            '200': {
              description: 'Healthy',
              content: {
                'application/json': {
                  schema: { type: 'object' },
                  example: EXAMPLE_RESPONSES.health,
                },
              },
            },
          },
        },
      },
      '/v1/clinics/login': {
        post: {
          summary: 'Clinic passcode login for doctors',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['passcode'] },
                example: { clinicId: 'clinic_demo_pune', passcode: 'vani-demo-2026' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Doctor bearer token',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.clinicLogin } },
            },
            '401': errResp('Invalid passcode'),
          },
        },
      },
      '/v1/sessions': {
        post: {
          summary: 'Create consultation session',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object' },
                example: { patientLabel: 'Sunanda', lang: 'mr-IN' },
              },
            },
          },
          responses: {
            '201': {
              description: 'Session created',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.createSession } },
            },
            '401': errResp('Unauthorized'),
          },
        },
      },
      '/v1/sessions/{id}': {
        get: {
          summary: 'Get scoped session snapshot',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Session snapshot',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.sessionSnapshot } },
            },
            '404': errResp('Not found'),
          },
        },
        delete: {
          summary: 'Delete session data (patient or doctor)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Deleted',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.deleteSession } },
            },
            '401': errResp('Unauthorized'),
          },
        },
      },
      '/v1/sessions/{id}/ws': {
        get: {
          summary: 'WebSocket upgrade to SessionRoom Durable Object',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '101': { description: 'WebSocket upgraded', content: { 'application/json': { schema: { type: 'object' }, example: { upgraded: true } } } },
            '401': errResp('Unauthorized'),
          },
        },
      },
      '/v1/sessions/{id}/consent': {
        post: {
          summary: 'Record patient consent',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['accepted'] },
                example: { accepted: true, consentVersion: 'v1.0-mr' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Consent recorded',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.consent } },
            },
            '403': errResp('Consent declined'),
          },
        },
      },
      '/v1/sessions/{id}/stt': {
        post: {
          summary: 'Stream mono PCM16 WAV to SttPort',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'purpose', in: 'query', required: true, schema: { type: 'string', enum: ['intake', 'followup', 'teachback'] } },
            { name: 'qid', in: 'query', required: false, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: { 'audio/wav': { schema: { type: 'string', format: 'binary' }, example: 'RIFF....WAVE' } },
          },
          responses: {
            '200': {
              description: 'Transcript',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.stt } },
            },
            '403': errResp('Consent required'),
            '502': errResp('Upstream STT error'),
          },
        },
      },
      '/v1/sessions/{id}/intake/refine': {
        post: {
          summary: 'Clean and structure patient transcript via Rules/Gemini + fidelity checks',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['transcript'] },
                example: { transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.', followupAnswers: {}, usedTapFallback: false },
              },
            },
          },
          responses: {
            '200': {
              description: 'Refined intake and patient confirmation chips',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.intakeRefine } },
            },
            '403': errResp('Consent required'),
            '422': errResp('Refine blocked'),
          },
        },
      },
      '/v1/sessions/{id}/intake/confirm': {
        post: {
          summary: 'Approve, edit chips, or reject (re-record) refined intake',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['rev', 'decision'] },
                example: { rev: 1, decision: 'approve', edits: [] },
              },
            },
          },
          responses: {
            '200': {
              description: 'Confirmation transition applied',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.intakeConfirm } },
            },
            '409': errResp('Stale intake revision or invalid state'),
          },
        },
      },
      '/v1/sessions/{id}/intake': {
        get: {
          summary: 'Get scoped intake state (doctor sees delivered briefs only; patient sees own state)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Intake state / brief',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.intakeConfirm } },
            },
            '404': errResp('Not found'),
          },
        },
        post: {
          summary: 'Legacy intake alias (submits & delivers brief directly)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['transcript'] },
                example: {
                  transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
                  answers: { duration: '2 दिवसांपासून', fever: 'yes', allergy: null, currentMeds: null },
                  usedTapFallback: false,
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Brief created',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.intake } },
            },
            '403': errResp('Consent required'),
          },
        },
      },
      '/v1/sessions/{id}/intake/original': {
        get: {
          summary: 'Doctor-only audited access to raw transcript',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Raw transcript with audit timestamp',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.intakeOriginal } },
            },
            '403': errResp('Doctor role required'),
            '404': errResp('No transcript found'),
          },
        },
      },
      '/v1/sessions/{id}/rx/lock': {
        post: {
          summary: 'Server-validate and lock immutable prescription version N',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['items'] },
                example: {
                  items: EXAMPLE_RESPONSES.rxLatest.items,
                  acknowledgedWarnings: [],
                  triggerSource: 'tap',
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Prescription locked',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.rxLatest } },
            },
            '422': errResp('Safety validation rejected'),
          },
        },
      },
      '/v1/sessions/{id}/rx/latest': {
        get: {
          summary: 'Get latest locked prescription version',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              description: 'Latest locked Rx',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.rxLatest } },
            },
            '404': errResp('No locked prescription'),
          },
        },
      },
      '/v1/sessions/{id}/teachback': {
        post: {
          summary: 'Score patient teach-back answer deterministically',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['version', 'itemIdx'] },
                example: { version: 1, itemIdx: 0, answerSlots: ['M', 'N'], answerFood: 'after' },
              },
            },
          },
          responses: {
            '200': {
              description: 'Teach-back result',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.teachback } },
            },
            '422': errResp('Validation error'),
          },
        },
      },
      '/v1/dictionary': {
        get: {
          summary: 'KV-cached drug dictionary with ETag',
          responses: {
            '200': {
              description: 'Drug dictionary',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.dictionary } },
            },
          },
        },
      },
      '/v1/templates/{lang}': {
        get: {
          summary: 'KV-cached template and keyword library (mr-IN, hi-IN, en-IN) with ETag',
          parameters: [{ name: 'lang', in: 'path', required: true, schema: { type: 'string', enum: ['mr-IN', 'hi-IN', 'en-IN'] } }],
          responses: {
            '200': {
              description: 'Template library',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.templates } },
            },
          },
        },
      },
      '/v1/tts': {
        post: {
          summary: 'Abuse-guarded TTS synthesis for locked Rx items or whitelisted prompts (501 when TTS_ENABLED=false)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  oneOf: [
                    { type: 'object', required: ['kind', 'sessionId', 'itemIndex'] },
                    { type: 'object', required: ['kind', 'promptId'] },
                  ],
                },
                example: {
                  kind: 'rx_item',
                  sessionId: 'sess_demo_001',
                  itemIndex: 0,
                  lang: 'mr-IN',
                  purpose: 'instruction',
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Cached or synthesized Chirp 3 HD TTS audio URL (sets X-Cache HIT|MISS)',
              content: {
                'application/json': {
                  schema: { type: 'object' },
                  example: {
                    audioUrl: '/v1/tts/audio/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.mp3',
                    cached: true,
                    voice: 'mr-IN-Chirp3-HD-Kore',
                  },
                },
              },
            },
            '422': errResp('Arbitrary text prohibited (TTS_TEXT_NOT_ALLOWED)'),
            '429': errResp('TTS rate limit or upstream quota exceeded (TTS_QUOTA)'),
            '501': {
              description: 'TTS disabled (TTS_ENABLED=false)',
              content: { 'application/problem+json': { schema: errRef, example: EXAMPLE_RESPONSES.ttsNotIntegrated } },
            },
            '502': errResp('Upstream Google TTS error (TTS_UPSTREAM_ERROR)'),
            '503': errResp('Google TTS API key not configured (TTS_NOT_CONFIGURED)'),
          },
        },
      },
      '/v1/tts/audio/{key}': {
        get: {
          summary: 'Serve immutable R2-cached Chirp 3 HD audio asset by SHA-256 cache key',
          parameters: [
            { name: 'key', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{64}\\.(mp3|ogg|wav)$' } },
          ],
          responses: {
            '200': {
              description: 'Cached audio stream with Cache-Control immutable and X-Cache: HIT',
              content: {
                'audio/mpeg': {
                  schema: { type: 'string', format: 'binary' },
                  example: 'base64-or-binary-mp3-audio-stream',
                },
              },
            },
            '404': errResp('Cached audio not found'),
            '501': errResp('TTS disabled'),
          },
        },
      },
      '/v1/dashboard': {
        get: {
          summary: 'Clinic counts and teach-back pass rates (CSV via ?format=csv)',
          parameters: [{ name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'csv'] } }],
          responses: {
            '200': {
              description: 'Clinic dashboard metrics',
              content: { 'application/json': { schema: { type: 'object' }, example: EXAMPLE_RESPONSES.dashboard } },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        ProblemDetails: {
          type: 'object',
          required: ['type', 'title', 'status', 'detail', 'code'],
          properties: {
            type: { type: 'string' },
            title: { type: 'string' },
            status: { type: 'integer' },
            detail: { type: 'string' },
            code: { type: 'string' },
          },
        },
      },
    },
  };
}
