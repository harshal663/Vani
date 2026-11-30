// purpose: Contract tests validating all /v1 endpoints, problem+json error codes, WebSocket events, and openapi.yaml against @vani/schema.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  buildOpenApiDocument,
  ClinicLoginResponseSchema,
  ConsentResponseSchema,
  CreateSessionResponseSchema,
  DashboardResponseSchema,
  DeleteSessionResponseSchema,
  DictionaryResponseSchema,
  ERROR_HTTP_STATUS,
  ErrorCodeSchema,
  EXAMPLE_RESPONSES,
  GetIntakeResponseSchema,
  HealthResponseSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineResponseSchema,
  IntakeResponseSchema,
  PrescriptionVersionSchema,
  ProblemDetailsSchema,
  SessionSnapshotSchema,
  SttResponseSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
  WsEventNameSchema,
  WsEventSchema,
  type ErrorCode,
} from '@vani/schema';
import { ApiError } from '../../backend/workers/api/src/middleware/error.js';
import { createApp } from '../../backend/workers/api/src/routes/index.js';
import {
  attachWsCollector,
  createSession,
  createWorkerHarness,
  loginDoctor,
  makeWavPayload,
  REPO_ROOT,
} from '../helpers/worker-harness.js';
import utterances from '../fixtures/utterances.json';

function parseErrorsMarkdown(): Array<{ code: ErrorCode; status: number }> {
  const raw = readFileSync(resolve(REPO_ROOT, 'docs/CONTRACTS/errors.md'), 'utf8');
  const rows: Array<{ code: ErrorCode; status: number }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = /^\|\s*`([A-Z0-9_]+)`\s*\|\s*(\d{3})\s*\|/.exec(line.trim());
    if (match?.[1] && match[2]) {
      rows.push({
        code: ErrorCodeSchema.parse(match[1]),
        status: Number(match[2]),
      });
    }
  }
  return rows;
}

async function expectProblem(
  res: Response,
  expectedCode: ErrorCode,
  expectedStatus: number = ERROR_HTTP_STATUS[expectedCode],
  testedCodes?: Set<ErrorCode>
) {
  expect(res.status).toBe(expectedStatus);
  expect(res.headers.get('content-type')).toContain('application/problem+json');
  const body = ProblemDetailsSchema.parse(await res.json());
  expect(body.code).toBe(expectedCode);
  expect(body.status).toBe(expectedStatus);
  expect(body.type).toBe(`https://vani.health/errors/${expectedCode}`);
  testedCodes?.add(expectedCode);
  return body;
}

describe('Contract suite: openapi.yaml, /v1 responses, problem+json errors, and WS events', () => {
  it('keeps docs/CONTRACTS/openapi.yaml synchronized with @vani/schema and covers all 19 paths', () => {
    const yamlRaw = readFileSync(resolve(REPO_ROOT, 'docs/CONTRACTS/openapi.yaml'), 'utf8');
    const parsedYaml = parseYaml(yamlRaw) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };
    const generated = buildOpenApiDocument();

    expect(parsedYaml.openapi).toBe('3.1.0');
    expect(Object.keys(parsedYaml.paths).sort()).toEqual(Object.keys(generated.paths).sort());
    expect(Object.keys(parsedYaml.paths)).toHaveLength(19);

    for (const [pathKey, ops] of Object.entries(generated.paths)) {
      expect(Object.keys(parsedYaml.paths[pathKey] ?? {}).sort()).toEqual(Object.keys(ops).sort());
    }
  });

  it('validates all 19 /v1 endpoint paths and all 7 WS events against @vani/schema', async () => {
    const h = createWorkerHarness({
      REFINE_PROVIDER: 'mock',
      TRANSLATE_PROVIDER: 'fixture',
    });

    // 1. GET /v1/health
    const healthRes = await h.req('/v1/health');
    expect(healthRes.status).toBe(200);
    const health = HealthResponseSchema.parse(await healthRes.json());
    expect(health.sttProvider).toBe('mock');
    expect(health.refineProvider).toBe('mock');
    expect(health.translateProvider).toBe('fixture');
    expect(health.ttsEnabled).toBe(false);

    // 2. GET /v1/dictionary + 304
    const dictRes = await h.req('/v1/dictionary');
    expect(dictRes.status).toBe(200);
    DictionaryResponseSchema.parse(await dictRes.json());
    const dict304 = await h.req('/v1/dictionary', {
      headers: { 'If-None-Match': dictRes.headers.get('etag')! },
    });
    expect(dict304.status).toBe(304);

    // 3. GET /v1/templates/{lang} (mr-IN, hi-IN, en-IN) + 304
    for (const lang of ['mr-IN', 'hi-IN', 'en-IN'] as const) {
      const tplRes = await h.req(`/v1/templates/${lang}`);
      expect(tplRes.status).toBe(200);
      expect(TemplateLibrarySchema.parse(await tplRes.json()).lang).toBe(lang);
      const tpl304 = await h.req(`/v1/templates/${lang}`, {
        headers: { 'If-None-Match': tplRes.headers.get('etag')! },
      });
      expect(tpl304.status).toBe(304);
    }

    // 4. POST /v1/clinics/login
    const loginRes = await h.req('/v1/clinics/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: 'vani-demo-2026' }),
    });
    expect(loginRes.status).toBe(200);
    const login = ClinicLoginResponseSchema.parse(await loginRes.json());

    const docHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${login.token}`,
    };

    // 5. POST /v1/sessions
    const createRes = await h.req('/v1/sessions', {
      method: 'POST',
      headers: docHeaders,
      body: JSON.stringify({ patientLabel: 'Sunanda', lang: 'mr-IN' }),
    });
    expect(createRes.status).toBe(201);
    const created = CreateSessionResponseSchema.parse(await createRes.json());

    const patHeaders = {
      'Content-Type': 'application/json',
      'X-Session-Token': created.patientToken,
    };

    // 6. GET /v1/sessions/{id}/ws (101)
    const docWsRes = await h.req(`/v1/sessions/${created.sessionId}/ws`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${login.token}` },
    });
    expect(docWsRes.status).toBe(101);
    const docWs = attachWsCollector(docWsRes);

    // 7. POST /v1/sessions/{id}/consent
    const consentRes = await h.req(`/v1/sessions/${created.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        accepted: true,
        consentVersion: 'v2.0-mr',
        disclosedProviders: ['Meta Muse STT'],
      }),
    });
    expect(consentRes.status).toBe(200);
    ConsentResponseSchema.parse(await consentRes.json());

    // 8. POST /v1/sessions/{id}/stt across mr, hi, en, and mixed utterances
    for (const item of utterances.intake) {
      const q = new URLSearchParams({ purpose: item.purpose });
      if ('qid' in item && item.qid) q.set('qid', item.qid);
      const wav = makeWavPayload(0.25);
      const sttRes = await h.req(`/v1/sessions/${created.sessionId}/stt?${q.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(wav.contentLength),
          'X-Session-Token': created.patientToken,
          'X-Mock-Utterance': item.mockKey,
        },
        body: wav.stream,
        duplex: 'half',
      } as RequestInit);
      expect(sttRes.status).toBe(200);
      const stt = SttResponseSchema.parse(await sttRes.json());
      expect(stt.text).toBe(item.transcript);
      if ('expectedNormalizedText' in item && item.expectedNormalizedText) {
        expect(stt.normalizedText).toBe(item.expectedNormalizedText);
      }
      if ('detectedLanguage' in item && item.detectedLanguage) {
        expect(stt.detectedLanguage).toBe(item.detectedLanguage);
      }
    }

    // 9. POST /v1/sessions/{id}/intake/refine (emits intake.state)
    const intakeFixture = utterances.intake[0]!;
    const refineRes = await h.req(`/v1/sessions/${created.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: intakeFixture.transcript,
        languageHint: 'mr',
        fixtureId: 'valid_mr',
      }),
    });
    expect(refineRes.status).toBe(200);
    const refined = IntakeRefineResponseSchema.parse(await refineRes.json());
    expect(refined.state).toBe('awaiting_confirm');

    // 10. POST /v1/sessions/{id}/intake/confirm (emits intake.brief + intake.translation_ready)
    const confirmRes = await h.req(`/v1/sessions/${created.sessionId}/intake/confirm`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        rev: refined.rev,
        decision: 'approve',
        edits: [],
      }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmed = IntakeConfirmResponseSchema.parse(await confirmRes.json());
    expect(confirmed.state).toBe('delivered');
    expect(confirmed.translateStatus).toBe('ready');

    // 11. GET /v1/sessions/{id}/intake
    const getIntakeRes = await h.req(`/v1/sessions/${created.sessionId}/intake`, {
      headers: docHeaders,
    });
    expect(getIntakeRes.status).toBe(200);
    GetIntakeResponseSchema.parse(await getIntakeRes.json());

    // 12. GET /v1/sessions/{id}/intake/original (doctor-only audited access)
    const origRes = await h.req(`/v1/sessions/${created.sessionId}/intake/original`, {
      headers: docHeaders,
    });
    expect(origRes.status).toBe(200);
    const orig = IntakeOriginalResponseSchema.parse(await origRes.json());
    expect(orig.transcriptRaw).toBe(intakeFixture.transcript);

    // 13. POST /v1/sessions/{id}/intake (legacy alias on a second session)
    const legacySess = await createSession(h, login.token, 'Legacy Patient');
    await h.req(`/v1/sessions/${legacySess.sessionId}/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': legacySess.patientToken },
      body: JSON.stringify({ accepted: true, consentVersion: 'v1.0-mr' }),
    });
    const intakeRes = await h.req(`/v1/sessions/${legacySess.sessionId}/intake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': legacySess.patientToken },
      body: JSON.stringify({
        transcript: intakeFixture.transcript,
        answers: { fever: 'yes', duration: null, allergy: null, currentMeds: null },
        usedTapFallback: false,
      }),
    });
    expect(intakeRes.status).toBe(200);
    IntakeResponseSchema.parse(await intakeRes.json());

    // 14. POST /v1/sessions/{id}/rx/lock (201 + 200 idempotent replay, emits rx.locked)
    const lockBody = {
      items: [EXAMPLE_RESPONSES.rxLatest.items[0]!],
      acknowledgedWarnings: [],
      triggerSource: 'tap',
    };
    const lockRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'contract-idem-1' },
      body: JSON.stringify(lockBody),
    });
    expect(lockRes.status).toBe(201);
    const locked = PrescriptionVersionSchema.parse(await lockRes.json());

    const replayRes = await h.req(`/v1/sessions/${created.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'contract-idem-1' },
      body: JSON.stringify(lockBody),
    });
    expect(replayRes.status).toBe(200);
    PrescriptionVersionSchema.parse(await replayRes.json());

    // 15. GET /v1/sessions/{id}/rx/latest
    const latestRes = await h.req(`/v1/sessions/${created.sessionId}/rx/latest`, {
      headers: patHeaders,
    });
    expect(latestRes.status).toBe(200);
    PrescriptionVersionSchema.parse(await latestRes.json());

    // 16. POST /v1/sessions/{id}/teachback (emits teachback.result)
    const tbPassFixture = utterances.teachback[0]!;
    const tbRes = await h.req(`/v1/sessions/${created.sessionId}/teachback`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        version: locked.version,
        itemIdx: 0,
        transcript: tbPassFixture.transcript,
      }),
    });
    expect(tbRes.status).toBe(200);
    const tb = TeachbackResultSchema.parse(await tbRes.json());
    expect(tb.pass).toBe(tbPassFixture.expectedPass);

    // 17. GET /v1/sessions/{id}
    const snapRes = await h.req(`/v1/sessions/${created.sessionId}`, { headers: docHeaders });
    expect(snapRes.status).toBe(200);
    SessionSnapshotSchema.parse(await snapRes.json());

    // 18. GET /v1/dashboard (json & csv)
    const dashRes = await h.req('/v1/dashboard', { headers: docHeaders });
    expect(dashRes.status).toBe(200);
    DashboardResponseSchema.parse(await dashRes.json());

    const csvRes = await h.req('/v1/dashboard?format=csv', { headers: docHeaders });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');

    // 19. POST /v1/tts + GET /v1/tts/audio/{key} -> 501 application/problem+json when TTS_ENABLED=false
    const ttsRes = await h.req('/v1/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'rx_item',
        sessionId: created.sessionId,
        itemIndex: 0,
        lang: 'mr-IN',
      }),
    });
    await expectProblem(ttsRes, 'NOT_INTEGRATED', 501);
    const ttsAudioRes = await h.req(`/v1/tts/audio/${'0'.repeat(64)}.mp3`);
    await expectProblem(ttsAudioRes, 'NOT_INTEGRATED', 501);

    // 20. DELETE /v1/sessions/{id} (emits session.closed)
    const delRes = await h.req(`/v1/sessions/${created.sessionId}`, {
      method: 'DELETE',
      headers: docHeaders,
    });
    expect(delRes.status).toBe(200);
    DeleteSessionResponseSchema.parse(await delRes.json());

    // Verify all 7 WS event types emitted and validate every single WS event against WsEventSchema
    const seenEventNames = new Set(docWs.events.map((evt) => WsEventSchema.parse(evt).event));
    expect(seenEventNames).toEqual(new Set(WsEventNameSchema.options));
  });

  it('produces valid application/problem+json for all 29 error codes in docs/CONTRACTS/errors.md', async () => {
    const errorSpec = parseErrorsMarkdown();
    expect(errorSpec).toHaveLength(29);
    expect(errorSpec.map((e) => e.code).sort()).toEqual([...ErrorCodeSchema.options].sort());

    const testedCodes = new Set<ErrorCode>();
    const h = createWorkerHarness({
      MAX_STT_SECONDS_PER_SESSION: '0.4',
      REFINE_PROVIDER: 'mock',
    });
    const doc = await loginDoctor(h);
    const sess = await createSession(h, doc.token);
    const docHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${doc.token}` };
    const patHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken };
    const validItem = EXAMPLE_RESPONSES.rxLatest.items[0]!;

    // 1. UNAUTHORIZED (401)
    await expectProblem(await h.req('/v1/dashboard'), 'UNAUTHORIZED', 401, testedCodes);

    // 2. FORBIDDEN (403)
    await expectProblem(
      await h.req('/v1/dashboard', { headers: patHeaders }),
      'FORBIDDEN',
      403,
      testedCodes
    );

    // 3. CONSENT_REQUIRED (403)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ transcript: 'मला ताप आहे.' }),
      }),
      'CONSENT_REQUIRED',
      403,
      testedCodes
    );

    // Record consent
    await h.req(`/v1/sessions/${sess.sessionId}/consent`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ accepted: true }),
    });

    // 4. STT_BAD_AUDIO (400)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': '12',
          'X-Session-Token': sess.patientToken,
        },
        body: new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
            c.close();
          },
        }),
        duplex: 'half',
      } as RequestInit),
      'STT_BAD_AUDIO',
      400,
      testedCodes
    );

    // 5. STT_TOO_LONG (413) — teachback > 20s cap
    const longWav = makeWavPayload(25);
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=teachback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(longWav.contentLength),
          'X-Session-Token': sess.patientToken,
        },
        body: longWav.stream,
        duplex: 'half',
      } as RequestInit),
      'STT_TOO_LONG',
      413,
      testedCodes
    );

    // 6. STT_BUDGET_EXCEEDED (429) — 0.25s + 0.25s > 0.4s budget
    const w1 = makeWavPayload(0.25);
    const sttOk = await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': String(w1.contentLength),
        'X-Session-Token': sess.patientToken,
      },
      body: w1.stream,
      duplex: 'half',
    } as RequestInit);
    expect(sttOk.status).toBe(200);

    const w2 = makeWavPayload(0.25);
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/stt?purpose=intake`, {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(w2.contentLength),
          'X-Session-Token': sess.patientToken,
        },
        body: w2.stream,
        duplex: 'half',
      } as RequestInit),
      'STT_BUDGET_EXCEEDED',
      429,
      testedCodes
    );

    // 7. STT_NOT_CONFIGURED (503) when STT_PROVIDER='meta-muse' and META_API_KEY=''
    const wNotConf = makeWavPayload(0.1);
    await expectProblem(
      await h.req(
        `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'audio/wav',
            'Content-Length': String(wNotConf.contentLength),
            'X-Session-Token': sess.patientToken,
          },
          body: wNotConf.stream,
          duplex: 'half',
        } as RequestInit,
        { STT_PROVIDER: 'meta-muse', META_API_KEY: '', MAX_STT_SECONDS_PER_SESSION: '60' }
      ),
      'STT_NOT_CONFIGURED',
      503,
      testedCodes
    );

    // 8, 9, 10. Mocked Meta Muse upstream 429 (STT_RATE_LIMITED), 401 (STT_UNAUTHORIZED), 502 (STT_UPSTREAM_ERROR)
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '7' },
        })) as typeof fetch;
      const wRate = makeWavPayload(0.1);
      const rateRes = await h.req(
        `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'audio/wav',
            'Content-Length': String(wRate.contentLength),
            'X-Session-Token': sess.patientToken,
          },
          body: wRate.stream,
          duplex: 'half',
        } as RequestInit,
        { STT_PROVIDER: 'meta-muse', META_API_KEY: 'mock-key', MAX_STT_SECONDS_PER_SESSION: '60' }
      );
      expect(rateRes.headers.get('Retry-After')).toBe('7');
      await expectProblem(rateRes, 'STT_RATE_LIMITED', 429, testedCodes);

      globalThis.fetch = (async () => new Response('unauthorized', { status: 401 })) as typeof fetch;
      const wUnauth = makeWavPayload(0.1);
      await expectProblem(
        await h.req(
          `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'audio/wav',
              'Content-Length': String(wUnauth.contentLength),
              'X-Session-Token': sess.patientToken,
            },
            body: wUnauth.stream,
            duplex: 'half',
          } as RequestInit,
          { STT_PROVIDER: 'meta-muse', META_API_KEY: 'bad-key', MAX_STT_SECONDS_PER_SESSION: '60' }
        ),
        'STT_UNAUTHORIZED',
        502,
        testedCodes
      );

      globalThis.fetch = (async () => new Response('bad gateway', { status: 502 })) as typeof fetch;
      const wUp = makeWavPayload(0.1);
      await expectProblem(
        await h.req(
          `/v1/sessions/${sess.sessionId}/stt?purpose=intake`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'audio/wav',
              'Content-Length': String(wUp.contentLength),
              'X-Session-Token': sess.patientToken,
            },
            body: wUp.stream,
            duplex: 'half',
          } as RequestInit,
          { STT_PROVIDER: 'meta-muse', META_API_KEY: 'mock-key', MAX_STT_SECONDS_PER_SESSION: '60' }
        ),
        'STT_UPSTREAM_ERROR',
        502,
        testedCodes
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    // 11. INTAKE_STALE (409): refine twice (rev=1 -> rev=2), then confirm with stale rev=1
    const ref1 = IntakeRefineResponseSchema.parse(
      await (
        await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
          method: 'POST',
          headers: patHeaders,
          body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आहे.' }),
        })
      ).json()
    );
    await h.req(`/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({ transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.' }),
    });
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/intake/confirm`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ rev: ref1.rev, decision: 'approve', edits: [] }),
      }),
      'INTAKE_STALE',
      409,
      testedCodes
    );

    // 12. REFINE_BLOCKED (422) problem+json contract via Hono error middleware
    const errTestApp = createApp();
    errTestApp.get('/v1/contract-refine-blocked', () => {
      throw new ApiError({
        code: 'REFINE_BLOCKED',
        title: 'Refine Blocked',
        detail: 'Upstream Gemini refine blocked (SAFETY/MAX_TOKENS).',
      });
    });
    await expectProblem(
      await errTestApp.request('http://localhost/v1/contract-refine-blocked', {}, h.env),
      'REFINE_BLOCKED',
      422,
      testedCodes
    );

    // Legacy allergy intake for Rx validation checks
    await h.req(`/v1/sessions/${sess.sessionId}/intake`, {
      method: 'POST',
      headers: patHeaders,
      body: JSON.stringify({
        transcript: 'मला Amoxicillin ची ॲलर्जी आहे.',
        answers: { duration: null, fever: 'no', allergy: 'Amoxicillin', currentMeds: null },
      }),
    });

    // 13. VOICE_LOCK_PROHIBITED (403)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-voice' },
        body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'voice' }),
      }),
      'VOICE_LOCK_PROHIBITED',
      403,
      testedCodes
    );

    // 14. NOT_FOUND (404)
    await expectProblem(
      await h.req('/v1/sessions/sess_does_not_exist', { headers: docHeaders }),
      'NOT_FOUND',
      404,
      testedCodes
    );

    // 15. VALIDATION_ERROR (400)
    await expectProblem(
      await h.req('/v1/clinics/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: '1' }),
      }),
      'VALIDATION_ERROR',
      400,
      testedCodes
    );

    // 16. IDEMPOTENCY_CONFLICT (409)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: docHeaders,
        body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
      }),
      'IDEMPOTENCY_CONFLICT',
      409,
      testedCodes
    );

    // 17. RX_MISSING_FIELD (422)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-missing' },
        body: JSON.stringify({
          items: [{ ...validItem, slots: [], prn: false }],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      }),
      'RX_MISSING_FIELD',
      422,
      testedCodes
    );

    // 18. RX_UNKNOWN_DRUG (422)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-unknown' },
        body: JSON.stringify({
          items: [{ ...validItem, drugId: 'SYN_UNKNOWN_999' }],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      }),
      'RX_UNKNOWN_DRUG',
      422,
      testedCodes
    );

    // 19. RX_INVALID_STRENGTH (422)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-strength' },
        body: JSON.stringify({
          items: [{ ...validItem, strength: '999mg' }],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      }),
      'RX_INVALID_STRENGTH',
      422,
      testedCodes
    );

    // 20. RX_DOSE_EXCEEDS_LIMIT (422)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-dose' },
        body: JSON.stringify({
          items: [
            {
              idx: 0,
              drugId: 'SYN_MED_003',
              drugName: 'Azithromycin',
              strength: '500mg',
              form: 'tablet',
              dosePerIntake: 1,
              slots: ['M', 'N'],
              food: 'after',
              days: 3,
              prn: false,
              note: null,
            },
          ],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      }),
      'RX_DOSE_EXCEEDS_LIMIT',
      422,
      testedCodes
    );

    // 21. RX_WARNING_UNACKNOWLEDGED (422)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
        method: 'POST',
        headers: { ...docHeaders, 'Idempotency-Key': 'err-warn' },
        body: JSON.stringify({
          items: [validItem, { ...validItem, idx: 1 }],
          acknowledgedWarnings: [],
          triggerSource: 'tap',
        }),
      }),
      'RX_WARNING_UNACKNOWLEDGED',
      422,
      testedCodes
    );

    // Lock v1 and v2 to trigger INVALID_STATE (409) on stale teach-back version
    await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'lock-v1' },
      body: JSON.stringify({ items: [validItem], acknowledgedWarnings: [], triggerSource: 'tap' }),
    });
    await h.req(`/v1/sessions/${sess.sessionId}/rx/lock`, {
      method: 'POST',
      headers: { ...docHeaders, 'Idempotency-Key': 'lock-v2' },
      body: JSON.stringify({
        items: [{ ...validItem, days: 3 }],
        acknowledgedWarnings: [],
        triggerSource: 'tap',
      }),
    });

    // 22. INVALID_STATE (409)
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}/teachback`, {
        method: 'POST',
        headers: patHeaders,
        body: JSON.stringify({ version: 1, itemIdx: 0, answerSlots: ['M', 'N'], answerFood: 'after' }),
      }),
      'INVALID_STATE',
      409,
      testedCodes
    );

    // 23. NOT_INTEGRATED (501) + TTS_* (422, 429, 502, 503)
    await expectProblem(
      await h.req('/v1/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'mr-IN' }),
      }),
      'NOT_INTEGRATED',
      501,
      testedCodes
    );

    await expectProblem(
      await h.req(
        '/v1/tts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'arbitrary free text' }),
        },
        { TTS_ENABLED: 'true' }
      ),
      'TTS_TEXT_NOT_ALLOWED',
      422,
      testedCodes
    );

    await expectProblem(
      await h.req(
        '/v1/tts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'mr-IN' }),
        },
        { TTS_ENABLED: 'true', GOOGLE_TTS_API_KEY: '' }
      ),
      'TTS_NOT_CONFIGURED',
      503,
      testedCodes
    );

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('bad upstream', { status: 400 }));
    try {
      await expectProblem(
        await h.req(
          '/v1/tts',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'CF-Connecting-IP': '198.51.100.42',
            },
            body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'mr-IN' }),
          },
          { TTS_ENABLED: 'true', GOOGLE_TTS_API_KEY: 'dummy-test-key', TTS_RATE_LIMIT_MAX: '1' }
        ),
        'TTS_UPSTREAM_ERROR',
        502,
        testedCodes
      );
    } finally {
      fetchSpy.mockRestore();
    }

    await expectProblem(
      await h.req(
        '/v1/tts',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.42',
          },
          body: JSON.stringify({ kind: 'prompt', promptId: 'consent', lang: 'mr-IN' }),
        },
        { TTS_ENABLED: 'true', GOOGLE_TTS_API_KEY: 'dummy-test-key', TTS_RATE_LIMIT_MAX: '1' }
      ),
      'TTS_QUOTA',
      429,
      testedCodes
    );

    // 24. INTERNAL_ERROR (500)
    await expectProblem(
      await h.req(
        '/v1/clinics/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clinicId: 'clinic_demo_pune', passcode: 'vani-demo-2026' }),
        },
        { SESSION_SECRET: '' }
      ),
      'INTERNAL_ERROR',
      500,
      testedCodes
    );

    // 25. SESSION_EXPIRED (410)
    await h.d1
      .prepare('UPDATE session SET expires_at = ? WHERE id = ?')
      .bind(Math.floor(Date.now() / 1000) - 10, sess.sessionId)
      .run();
    await expectProblem(
      await h.req(`/v1/sessions/${sess.sessionId}`, { headers: docHeaders }),
      'SESSION_EXPIRED',
      410,
      testedCodes
    );

    expect([...testedCodes].sort()).toEqual([...ErrorCodeSchema.options].sort());
  });
});
