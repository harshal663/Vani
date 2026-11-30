// purpose: Unit tests for VaniApiClient, VaniApiError, ETag caching, VaniSessionSocket, and 16 kHz PCM16 WAV capture/encoder.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DictionaryResponseSchema, EXAMPLE_RESPONSES } from '@vani/schema';
import {
  NoMicrophoneError,
  PermissionDeniedAudioError,
  VaniApiClient,
  VaniApiError,
  VaniSessionSocket,
  encodeFloat32SamplesToWav16k,
  encodePcm16WavBuffer,
  isVaniApiError,
  mixToMono,
  resampleTo16kOffline,
  startWavCapture,
  trimSilence,
  type WebSocketLike,
} from '../index.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function problemResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
}

function makeSineWave(freqHz: number, sampleRate: number, durationSec: number, amplitude = 0.5): Float32Array {
  const length = Math.round(sampleRate * durationSec);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return samples;
}

function countPositiveZeroCrossings(samples: Float32Array): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if ((samples[i - 1] ?? 0) <= 0 && (samples[i] ?? 0) > 0) {
      crossings += 1;
    }
  }
  return crossings;
}

describe('VaniApiClient', () => {
  it('calls all 18+ v2 /v1 endpoints with proper auth headers, idempotency key, and schema validation', async () => {
    const calls: Array<{ method: string; url: string; headers: Headers; body?: string }> = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      let bodyText: string | undefined;
      if (typeof init?.body === 'string') {
        bodyText = init.body;
      }
      calls.push({ method, url, headers, body: bodyText });

      const parsedUrl = new URL(url);
      const path = parsedUrl.pathname;

      if (method === 'GET' && path === '/v1/health') {
        return jsonResponse(EXAMPLE_RESPONSES.health);
      }
      if (method === 'POST' && path === '/v1/clinics/login') {
        return jsonResponse(EXAMPLE_RESPONSES.clinicLogin);
      }
      if (method === 'POST' && path === '/v1/sessions') {
        return jsonResponse(EXAMPLE_RESPONSES.createSession, 201);
      }
      if (method === 'GET' && path === '/v1/sessions/sess_demo_001') {
        return jsonResponse(EXAMPLE_RESPONSES.sessionSnapshot);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/consent') {
        return jsonResponse(EXAMPLE_RESPONSES.consent);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/stt') {
        return jsonResponse(EXAMPLE_RESPONSES.stt);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/intake/refine') {
        return jsonResponse(EXAMPLE_RESPONSES.intakeRefine);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/intake/confirm') {
        return jsonResponse(EXAMPLE_RESPONSES.intakeConfirm);
      }
      if (method === 'GET' && path === '/v1/sessions/sess_demo_001/intake') {
        return jsonResponse(EXAMPLE_RESPONSES.intakeConfirm);
      }
      if (method === 'GET' && path === '/v1/sessions/sess_demo_001/intake/original') {
        return jsonResponse(EXAMPLE_RESPONSES.intakeOriginal);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/intake') {
        return jsonResponse(EXAMPLE_RESPONSES.intake);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/rx/lock') {
        return jsonResponse(EXAMPLE_RESPONSES.rxLatest, 201);
      }
      if (method === 'GET' && path === '/v1/sessions/sess_demo_001/rx/latest') {
        return jsonResponse(EXAMPLE_RESPONSES.rxLatest);
      }
      if (method === 'POST' && path === '/v1/sessions/sess_demo_001/teachback') {
        return jsonResponse(EXAMPLE_RESPONSES.teachback);
      }
      if (method === 'GET' && path === '/v1/dictionary') {
        return jsonResponse(EXAMPLE_RESPONSES.dictionary, 200, { ETag: '"dict-v1"' });
      }
      if (method === 'GET' && path.startsWith('/v1/templates/')) {
        const lang = path.split('/').pop() as 'mr-IN' | 'hi-IN' | 'en-IN';
        return jsonResponse(
          { ...EXAMPLE_RESPONSES.templates, lang },
          200,
          { ETag: `"tpl-${lang}"` }
        );
      }
      if (method === 'POST' && path === '/v1/tts') {
        return problemResponse(EXAMPLE_RESPONSES.ttsNotIntegrated, 501);
      }
      if (method === 'GET' && path === '/v1/dashboard') {
        if (parsedUrl.searchParams.get('format') === 'csv') {
          return new Response('sessionId,status\nsess_demo_001,locked\n', {
            status: 200,
            headers: { 'Content-Type': 'text/csv' },
          });
        }
        return jsonResponse(EXAMPLE_RESPONSES.dashboard);
      }
      if (method === 'DELETE' && path === '/v1/sessions/sess_demo_001') {
        return jsonResponse(EXAMPLE_RESPONSES.deleteSession);
      }
      return new Response('Not found', { status: 404 });
    };

    const doctorClient = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787/',
      fetch: fakeFetch,
      retryDelayMs: 0,
    });

    const health = await doctorClient.health();
    expect(health.ok).toBe(true);

    const login = await doctorClient.clinicLogin({ passcode: 'vani-demo-2026' });
    expect(login.token).toBe('vani_doc_demo_token_abc123');
    expect(doctorClient.getDoctorToken()).toBe('vani_doc_demo_token_abc123');

    const created = await doctorClient.createSession({ patientLabel: 'Sunanda', lang: 'hi-IN' });
    expect(created.sessionId).toBe('sess_demo_001');
    expect(calls.at(-1)?.headers.get('Authorization')).toBe('Bearer vani_doc_demo_token_abc123');
    expect(JSON.parse(calls.at(-1)?.body ?? '{}')).toMatchObject({ lang: 'hi-IN' });

    const snapshot = await doctorClient.getSession('sess_demo_001');
    expect(snapshot.patientLabel).toBe('Sunanda');

    const sampleItems = EXAMPLE_RESPONSES.rxLatest.items.map((item) => ({
      ...item,
      slots: [...item.slots],
    }));

    const locked = await doctorClient.lockPrescription(
      'sess_demo_001',
      {
        items: sampleItems,
        dictationRaw: 'Tab Paracetamol 500mg 1-0-1 after food 5 days',
      },
      { idempotencyKey: 'idem-key-123' }
    );
    expect(locked.version).toBe(1);
    expect(locked.summary400).toBe('Paracetamol 500mg tablet: M-N, after food, 5d');
    expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBe('idem-key-123');
    expect(JSON.parse(calls.at(-1)?.body ?? '{}')).toMatchObject({
      dictationRaw: 'Tab Paracetamol 500mg 1-0-1 after food 5 days',
    });

    // Auto-generated Idempotency-Key when omitted
    await doctorClient.lockPrescription('sess_demo_001', {
      items: sampleItems,
    });
    expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBeTruthy();

    const latestRx = await doctorClient.getLatestRx('sess_demo_001');
    expect(latestRx.marathiLines[0]?.drugName).toBe('Paracetamol');

    const intakeOriginal = await doctorClient.getIntakeOriginal('sess_demo_001');
    expect(intakeOriginal.transcriptRaw).toContain('दोन दिवसांपासून');
    expect(intakeOriginal.auditedAt).toBe(1796000040);

    const dashboard = await doctorClient.getDashboard();
    expect(dashboard.visits).toBe(1);

    const csv = await doctorClient.exportDashboardCsv();
    expect(csv).toContain('sess_demo_001,locked');

    const patientClient = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787',
      patientToken: created.patientToken,
      fetch: fakeFetch,
      retryDelayMs: 0,
    });

    const consent = await patientClient.submitConsent('sess_demo_001', { accepted: true });
    expect(consent.consentVersion).toBe('v1.0-mr');
    expect(calls.at(-1)?.headers.get('X-Session-Token')).toBe('pat_tok_demo_001');

    const wavBlob = encodeFloat32SamplesToWav16k(new Float32Array(160), 16000);
    const stt = await patientClient.streamStt('sess_demo_001', wavBlob, {
      purpose: 'intake',
      qid: 'q_duration',
    });
    expect(stt.provider).toBe('mock');
    expect(calls.at(-1)?.url).toContain('purpose=intake&qid=q_duration');
    expect(calls.at(-1)?.headers.get('Content-Type')).toBe('audio/wav');

    const refined = await patientClient.intakeRefine('sess_demo_001', {
      transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
      languageHint: 'mr',
    });
    expect(refined.state).toBe('awaiting_confirm');
    expect(refined.chips).toHaveLength(2);

    const confirmed = await patientClient.intakeConfirm('sess_demo_001', {
      rev: refined.rev,
      decision: 'approve',
    });
    expect(confirmed.state).toBe('delivered');
    expect(confirmed.brief?.badge).toBe('confirmed');

    const intakeState = await patientClient.getIntake('sess_demo_001');
    expect(intakeState.state).toBe('delivered');
    expect(intakeState.rev).toBe(2);

    const intake = await patientClient.submitIntake('sess_demo_001', {
      transcript: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे.',
    });
    expect(intake.brief.translated).toBe(false);

    const teachback = await patientClient.submitTeachback('sess_demo_001', {
      version: 1,
      itemIdx: 0,
      answerSlots: ['M', 'N'],
      answerFood: 'after',
    });
    expect(teachback.pass).toBe(true);

    const dict = await patientClient.getDictionary();
    expect(dict.drugs).toHaveLength(1);

    const tplMr = await patientClient.getTemplates('mr-IN');
    const tplHi = await patientClient.getTemplates('hi-IN');
    const tplEn = await patientClient.getTemplates('en-IN');
    expect(tplMr.lang).toBe('mr-IN');
    expect(tplHi.lang).toBe('hi-IN');
    expect(tplEn.lang).toBe('en-IN');

    await expect(
      patientClient.requestTts({
        kind: 'rx_item',
        sessionId: 'sess_demo_001',
        itemIndex: 0,
        lang: 'mr-IN',
      })
    ).rejects.toMatchObject({
      name: 'VaniApiError',
      status: 501,
      code: 'NOT_INTEGRATED',
      isRetryable: false,
    });

    const deleted = await doctorClient.deleteSession('sess_demo_001');
    expect(deleted.deleted).toBe(true);
  });

  it('maps RFC 9457 problem+json responses to VaniApiError with retryable flags', async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/rx/lock')) {
        return problemResponse(
          {
            type: 'https://vani.health/errors/RX_DOSE_EXCEEDS_LIMIT',
            title: 'Dose Exceeds Daily Limit',
            status: 422,
            detail: 'Daily dose 5000mg exceeds maxDailyMg 4000mg.',
            code: 'RX_DOSE_EXCEEDS_LIMIT',
            errors: [{ field: 'items[0].dosePerIntake', code: 'MAX_DAILY_MG', message: 'Exceeds 4000mg' }],
          },
          422
        );
      }
      return problemResponse(
        {
          type: 'https://vani.health/errors/STT_UPSTREAM_ERROR',
          title: 'STT Upstream Error',
          status: 502,
          detail: 'Meta Muse timed out.',
          code: 'STT_UPSTREAM_ERROR',
        },
        502
      );
    };

    const client = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787',
      fetch: fakeFetch,
      maxGetRetries: 0,
    });

    const sampleItems = EXAMPLE_RESPONSES.rxLatest.items.map((item) => ({
      ...item,
      slots: [...item.slots],
    }));

    try {
      await client.lockPrescription('s1', { items: sampleItems });
      expect.unreachable('should have thrown VaniApiError');
    } catch (err) {
      expect(isVaniApiError(err)).toBe(true);
      if (err instanceof VaniApiError) {
        expect(err.status).toBe(422);
        expect(err.code).toBe('RX_DOSE_EXCEEDS_LIMIT');
        expect(err.isRetryable).toBe(false);
        expect(err.errors?.[0]?.field).toBe('items[0].dosePerIntake');
      }
    }

    try {
      await client.getSession('s1');
      expect.unreachable('should have thrown VaniApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(VaniApiError);
      if (err instanceof VaniApiError) {
        expect(err.status).toBe(502);
        expect(err.code).toBe('STT_UPSTREAM_ERROR');
        expect(err.isRetryable).toBe(true);
      }
    }
  });

  it('retries idempotent GETs on 502, 503, and network errors, and does not retry POSTs', async () => {
    let getAttempts = 0;
    let postAttempts = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const method = init?.method ?? 'GET';
      const url = typeof input === 'string' ? input : input.toString();
      if (method === 'GET' && url.endsWith('/v1/health')) {
        getAttempts += 1;
        if (getAttempts === 1) {
          throw new TypeError('network down');
        }
        if (getAttempts === 2) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return jsonResponse(EXAMPLE_RESPONSES.health);
      }
      postAttempts += 1;
      return problemResponse(
        {
          type: 'https://vani.health/errors/STT_UPSTREAM_ERROR',
          title: 'Bad Gateway',
          status: 502,
          detail: 'Upstream error',
          code: 'STT_UPSTREAM_ERROR',
        },
        502
      );
    };

    const client = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787',
      fetch: fakeFetch,
      maxGetRetries: 2,
      retryDelayMs: 0,
    });

    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(getAttempts).toBe(3);

    await expect(
      client.streamStt('s1', new Uint8Array([1, 2, 3]), { purpose: 'intake' })
    ).rejects.toBeInstanceOf(VaniApiError);
    expect(postAttempts).toBe(1);
  });

  it('uses ETag If-None-Match per language and returns cached payload on 304', async () => {
    const seenIfNoneMatch: Array<string | null> = [];
    let dictCount = 0;
    let mrCount = 0;
    let hiCount = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      const inm = headers.get('If-None-Match');
      seenIfNoneMatch.push(inm);

      if (url.endsWith('/v1/dictionary')) {
        dictCount += 1;
        if (inm === '"dict-etag-1"') {
          return new Response(null, { status: 304, headers: { ETag: '"dict-etag-1"' } });
        }
        return jsonResponse(EXAMPLE_RESPONSES.dictionary, 200, { ETag: '"dict-etag-1"' });
      }

      if (url.endsWith('/v1/templates/mr-IN')) {
        mrCount += 1;
        if (inm === '"tpl-mr-1"') {
          return new Response(null, { status: 304, headers: { ETag: '"tpl-mr-1"' } });
        }
        return jsonResponse(EXAMPLE_RESPONSES.templates, 200, { ETag: '"tpl-mr-1"' });
      }

      if (url.endsWith('/v1/templates/hi-IN')) {
        hiCount += 1;
        if (inm === '"tpl-hi-1"') {
          return new Response(null, { status: 304, headers: { ETag: '"tpl-hi-1"' } });
        }
        return jsonResponse(
          { ...EXAMPLE_RESPONSES.templates, lang: 'hi-IN' },
          200,
          { ETag: '"tpl-hi-1"' }
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const client = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787',
      fetch: fakeFetch,
    });

    const dict1 = await client.getDictionary();
    const dict2 = await client.getDictionary();
    expect(dict1).toEqual(DictionaryResponseSchema.parse(EXAMPLE_RESPONSES.dictionary));
    expect(dict2).toEqual(dict1);
    expect(dictCount).toBe(2);

    const mr1 = await client.getTemplates('mr-IN');
    const mr2 = await client.getTemplates('mr-IN');
    const hi1 = await client.getTemplates('hi-IN');
    const hi2 = await client.getTemplates('hi-IN');
    expect(mr1).toEqual(EXAMPLE_RESPONSES.templates);
    expect(mr2).toEqual(mr1);
    expect(hi1.lang).toBe('hi-IN');
    expect(hi2).toEqual(hi1);
    expect(mrCount).toBe(2);
    expect(hiCount).toBe(2);

    expect(seenIfNoneMatch).toEqual([
      null,
      '"dict-etag-1"',
      null,
      '"tpl-mr-1"',
      null,
      '"tpl-hi-1"',
    ]);
  });
});

describe('WAV pipeline (MU-9)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('produces golden 44-byte RIFF/WAVE header with little-endian PCM16 clamping', () => {
    const buf = encodePcm16WavBuffer(new Float32Array([-2, -1, 0, 1, 2]), 16000);
    expect(buf.byteLength).toBe(44 + 10);

    const view = new DataView(buf);
    const ascii = (start: number, len: number) =>
      String.fromCharCode(...new Uint8Array(buf, start, len));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(46);
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(10);

    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(-32768);
    expect(view.getInt16(48, true)).toBe(0);
    expect(view.getInt16(50, true)).toBe(32767);
    expect(view.getInt16(52, true)).toBe(32767);
  });

  it('downmixes stereo and resamples synthetic 44.1 kHz and 48 kHz sine waves to 16 kHz', async () => {
    const sine441 = makeSineWave(440, 44100, 0.2, 0.8);
    const blob441 = encodeFloat32SamplesToWav16k([sine441, sine441], 44100);
    const buf441 = await blob441.arrayBuffer();
    const view441 = new DataView(buf441);
    expect(view441.getUint32(24, true)).toBe(16000);
    expect(buf441.byteLength).toBe(44 + 3200 * 2);

    const decoded441 = new Float32Array(3200);
    for (let i = 0; i < 3200; i++) {
      decoded441[i] = view441.getInt16(44 + i * 2, true) / 32767;
    }
    // 440 Hz over 0.2s = ~88 cycles
    const cycles441 = countPositiveZeroCrossings(decoded441);
    expect(cycles441).toBeGreaterThanOrEqual(86);
    expect(cycles441).toBeLessThanOrEqual(90);

    // 48 kHz stereo downmix (left=sine, right=0 -> mono=0.5*sine)
    const sine48 = makeSineWave(440, 48000, 0.2, 0.8);
    const zeros48 = new Float32Array(sine48.length);
    const mono48 = mixToMono([sine48, zeros48]);
    expect(Math.max(...mono48)).toBeCloseTo(0.4, 2);

    const blob48 = encodeFloat32SamplesToWav16k([sine48, zeros48], 48000);
    const buf48 = await blob48.arrayBuffer();
    const view48 = new DataView(buf48);
    expect(view48.getUint32(24, true)).toBe(16000);
    expect(buf48.byteLength).toBe(44 + 3200 * 2);
  });

  it('uses OfflineAudioContext for 16 kHz resampling when available', async () => {
    let renderedLength = 0;
    let renderedRate = 0;
    class FakeOfflineAudioContext {
      destination = {};
      constructor(_channels: number, length: number, sampleRate: number) {
        renderedLength = length;
        renderedRate = sampleRate;
      }
      createBuffer(channels: number, length: number, sampleRate: number) {
        const data = new Float32Array(length);
        return {
          numberOfChannels: channels,
          sampleRate,
          getChannelData: () => data,
        };
      }
      createBufferSource() {
        return {
          buffer: null,
          connect: () => undefined,
          start: () => undefined,
        };
      }
      async startRendering() {
        return {
          numberOfChannels: 1,
          sampleRate: renderedRate,
          getChannelData: () => new Float32Array(renderedLength).fill(0.25),
        };
      }
    }
    vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);

    const out = await resampleTo16kOffline(new Float32Array(4410), 44100);
    expect(renderedRate).toBe(16000);
    expect(renderedLength).toBe(1600);
    expect(out).toHaveLength(1600);
    expect(out[0]).toBe(0.25);
  });

  it('trims leading and trailing silence deterministically', () => {
    const sampleRate = 16000;
    const leadSilence = new Float32Array(sampleRate * 0.5); // 500ms silence
    const speech = makeSineWave(300, sampleRate, 0.25, 0.4); // 250ms speech
    const trailSilence = new Float32Array(sampleRate * 0.5); // 500ms silence

    const combined = new Float32Array(leadSilence.length + speech.length + trailSilence.length);
    combined.set(leadSilence, 0);
    combined.set(speech, leadSilence.length);
    combined.set(trailSilence, leadSilence.length + speech.length);

    const trimmed = trimSilence(combined, sampleRate, { threshold: 0.02, windowMs: 20, padMs: 20 });
    expect(trimmed.length).toBeLessThan(combined.length);
    expect(trimmed.length).toBeGreaterThanOrEqual(speech.length);
    expect(trimmed.length).toBeLessThanOrEqual(speech.length + sampleRate * 0.08);
  });

  it('maps getUserMedia permission and device errors to PermissionDeniedAudioError and NoMicrophoneError', async () => {
    class MockAudioContext {
      state = 'suspended';
      sampleRate = 48000;
      destination = {};
      resume = vi.fn(async () => {
        this.state = 'running';
      });
      close = vi.fn(async () => undefined);
      decodeAudioData = vi.fn();
    }
    vi.stubGlobal('webkitAudioContext', MockAudioContext);

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' });
        }),
      },
    });
    await expect(startWavCapture()).rejects.toBeInstanceOf(PermissionDeniedAudioError);

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          throw Object.assign(new Error('No mic'), { name: 'NotFoundError' });
        }),
      },
    });
    await expect(startWavCapture()).rejects.toBeInstanceOf(NoMicrophoneError);
  });

  it('captures with recommended constraints, trims silence, and auto-stops after 2s trailing RMS silence', async () => {
    const capturedConstraints: unknown[] = [];
    const trackStop = vi.fn();
    let capturedProcessor: {
      onaudioprocess: ((ev: { inputBuffer: { numberOfChannels: number; getChannelData(c: number): Float32Array } }) => void) | null;
    } | null = null;

    class MockAudioContext {
      state = 'running';
      sampleRate = 48000;
      destination = { connect: vi.fn(), disconnect: vi.fn() };
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      decodeAudioData = vi.fn();
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
      createGain = vi.fn(() => ({
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      }));
      createScriptProcessor = vi.fn(() => {
        const proc = {
          onaudioprocess: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        capturedProcessor = proc;
        return proc;
      });
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async (constraints: unknown) => {
          capturedConstraints.push(constraints);
          return { getTracks: () => [{ stop: trackStop }] };
        }),
      },
    });

    const autoStops: string[] = [];
    const session = await startWavCapture({
      maxDurationMs: 10000,
      silenceDurationMs: 2000,
      minSpeechMs: 200,
      trimPadMs: 80,
      onAutoStop: (reason) => autoStops.push(reason),
    });

    expect(capturedConstraints[0]).toEqual({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const emitChunk = (samples: Float32Array) => {
      capturedProcessor?.onaudioprocess?.({
        inputBuffer: {
          numberOfChannels: 1,
          getChannelData: () => samples,
        },
      });
    };

    // 250ms leading silence + 250ms speech + 2100ms trailing silence (at 48kHz)
    emitChunk(new Float32Array(12000));
    emitChunk(makeSineWave(400, 48000, 0.25, 0.5));
    for (let i = 0; i < 9; i++) {
      emitChunk(new Float32Array(12000)); // 250ms each -> 2250ms trailing silence
    }

    const result = await session.finished;
    expect(result.stopReason).toBe('silence');
    expect(autoStops).toEqual(['silence']);
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(result.sampleRate).toBe(16000);
    expect(result.durationSec).toBeGreaterThan(0.2);
    expect(result.durationSec).toBeLessThan(0.5);

    const wavBuf = await result.blob.arrayBuffer();
    const view = new DataView(wavBuf);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(22, true)).toBe(1);
  });

  it('requires >=1s speech before 3s trailing-silence auto-stop, calibrates initial 300ms noise floor, and supports manual stop', async () => {
    let capturedProcessor: {
      onaudioprocess: ((ev: { inputBuffer: { numberOfChannels: number; getChannelData(c: number): Float32Array } }) => void) | null;
    } | null = null;
    const trackStop = vi.fn();

    class MockAudioContext {
      state = 'running';
      sampleRate = 48000;
      destination = { connect: vi.fn(), disconnect: vi.fn() };
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      decodeAudioData = vi.fn();
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
      createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }));
      createScriptProcessor = vi.fn(() => {
        const proc = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
        capturedProcessor = proc;
        return proc;
      });
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] })),
      },
    });

    const autoStops: string[] = [];
    const session = await startWavCapture({
      maxDurationMs: 20000,
      onAutoStop: (reason) => autoStops.push(reason),
    });

    const emitChunk = (samples: Float32Array) => {
      capturedProcessor?.onaudioprocess?.({
        inputBuffer: { numberOfChannels: 1, getChannelData: () => samples },
      });
    };

    // 300ms noise calibration (steady 0.02 low noise -> adaptive threshold ~0.05) + 500ms short cough/speech (<1000ms minSpeechMs) + 3.5s silence
    emitChunk(makeSineWave(120, 48000, 0.3, 0.02));
    emitChunk(makeSineWave(400, 48000, 0.5, 0.4));
    for (let i = 0; i < 14; i++) {
      emitChunk(new Float32Array(12000)); // 250ms * 14 = 3500ms silence -> must NOT auto-stop (<1s speech)
    }
    expect(autoStops).toEqual([]);

    // Now speak >1000ms clearly above calibrated threshold -> manual stop works cleanly
    emitChunk(makeSineWave(400, 48000, 1.2, 0.4));
    const manualRes = await session.stop();
    expect(manualRes.stopReason).toBe('manual');
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(manualRes.durationSec).toBeGreaterThan(1.0);
  });
});

describe('VaniSessionSocket', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('delivers all 7 WsEvents, falls back to 5s polling, uses exponential backoff, and stops on session.closed', async () => {
    vi.useFakeTimers();
    const createdUrls: string[] = [];
    const sockets: WebSocketLike[] = [];

    const client = new VaniApiClient({
      baseUrl: 'http://127.0.0.1:8787',
      patientToken: 'pat_tok_demo_001',
      fetch: async () => jsonResponse(EXAMPLE_RESPONSES.sessionSnapshot),
    });

    const events: string[] = [];
    const snapshots: string[] = [];
    const statuses: string[] = [];

    const sessionSocket = new VaniSessionSocket('sess_demo_001', 'patient', {
      client,
      token: 'pat_tok_demo_001',
      pollIntervalMs: 5000,
      reconnectBaseMs: 500,
      reconnectMaxMs: 2000,
      webSocketFactory: (url) => {
        createdUrls.push(url);
        const ws: WebSocketLike = {
          readyState: 1,
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          close: () => {
            ws.readyState = 3;
          },
        };
        sockets.push(ws);
        return ws;
      },
      onEvent: (evt) => events.push(evt.event),
      onSnapshot: (snap) => snapshots.push(snap.sessionId),
      onStatusChange: (status) => statuses.push(status),
    });

    sessionSocket.connect();
    expect(createdUrls[0]).toBe(
      'ws://127.0.0.1:8787/v1/sessions/sess_demo_001/ws?role=patient&token=pat_tok_demo_001'
    );

    sockets[0]!.onopen?.({});
    expect(statuses).toContain('connected');

    const incomingEvents = [
      {
        event: 'session.state',
        sessionId: 'sess_demo_001',
        ts: 1796000010,
        payload: EXAMPLE_RESPONSES.sessionSnapshot,
      },
      {
        event: 'intake.state',
        sessionId: 'sess_demo_001',
        ts: 1796000015,
        payload: {
          state: 'awaiting_confirm',
          rev: 1,
          retries: 0,
          message: 'patient is confirming',
        },
      },
      {
        event: 'intake.brief',
        sessionId: 'sess_demo_001',
        ts: 1796000025,
        payload: EXAMPLE_RESPONSES.intakeConfirm.brief,
      },
      {
        event: 'intake.translation_ready',
        sessionId: 'sess_demo_001',
        ts: 1796000030,
        payload: {
          briefEn: 'Fever and headache for 2 days.',
          translateStatus: 'ready',
          translateProvider: 'mock',
        },
      },
      {
        event: 'rx.locked',
        sessionId: 'sess_demo_001',
        ts: 1796000100,
        payload: EXAMPLE_RESPONSES.rxLatest,
      },
      {
        event: 'teachback.result',
        sessionId: 'sess_demo_001',
        ts: 1796000200,
        payload: EXAMPLE_RESPONSES.teachback,
      },
    ];

    for (const evt of incomingEvents) {
      sockets[0]!.onmessage?.({ data: JSON.stringify(evt) });
    }
    expect(events).toEqual([
      'session.state',
      'intake.state',
      'intake.brief',
      'intake.translation_ready',
      'rx.locked',
      'teachback.result',
    ]);
    expect(snapshots).toEqual(['sess_demo_001']);

    // Simulate drop -> triggers immediate fallback poll + 500ms reconnect
    sockets[0]!.onclose?.({});
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toContain('polling');
    expect(snapshots.length).toBeGreaterThanOrEqual(2);

    // Advance 500ms -> 2nd socket opens, then immediately drops -> 1000ms backoff + 5s poll
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onclose?.({});
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2); // still waiting on 1000ms backoff
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(3);

    sockets[2]!.onopen?.({});

    // Server closes session -> stops polling & reconnecting (7th WS event)
    sockets[2]!.onmessage?.({
      data: JSON.stringify({
        event: 'session.closed',
        sessionId: 'sess_demo_001',
        ts: 1796000300,
        payload: { reason: 'deleted' },
      }),
    });
    expect(events).toContain('session.closed');
    expect(sessionSocket.getStatus()).toBe('closed');
    sessionSocket.disconnect();
  });
});
