// purpose: Throwaway script evaluating C4/C5 LLM refine on <=250 and >250 grapheme transcripts (<=15 Gemini calls).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildGeminiRefinePayload,
  checkRefine,
  countGraphemes,
  normalizeRefineText,
  REFINE_SHORT_SKIP_GRAPHEMES,
  shouldSkipLlmRefine,
} from '../../backend/packages/refine/src/index.js';
import { createParserDrugMatcher } from '../../backend/workers/api/src/providers/refine/index.js';
import { assertWithinLiveBudget, consumeLiveBudget, readLiveBudget } from '../../scripts/live-budget.js';

const API_URL = 'http://127.0.0.1:8787';
const CLINIC_ID = 'clinic_demo_pune';

function loadDotEnv() {
  const out: Record<string, string> = {};
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return out;
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    out[key] = val;
  }
  return out;
}

async function createConsentedSession(doctorToken: string, lang: 'mr-IN' | 'hi-IN' | 'en-IN') {
  const sessRes = await fetch(`${API_URL}/v1/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${doctorToken}` },
    body: JSON.stringify({ patientLabel: 'B3 Refine Telemetry', lang }),
  });
  if (!sessRes.ok) throw new Error(`Create session failed: ${sessRes.status}`);
  const sess = (await sessRes.json()) as { sessionId: string; patientToken: string };
  const consentRes = await fetch(`${API_URL}/v1/sessions/${sess.sessionId}/consent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
    body: JSON.stringify({
      accepted: true,
      consentVersion: `v2.0-${lang.slice(0, 2)}`,
      disclosedProviders: ['Meta Muse STT', 'Google Cloud Translation'],
    }),
  });
  if (!consentRes.ok) throw new Error(`Consent failed: ${consentRes.status}`);
  return sess;
}

async function main() {
  const env = loadDotEnv();
  const passcode = (process.env.CLINIC_DEV_PASSCODE || env.CLINIC_DEV_PASSCODE || 'vani-demo-2026').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim();
  const geminiModel = (process.env.GEMINI_MODEL || env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

  assertWithinLiveBudget('gemini_calls', 12);

  const loginRes = await fetch(`${API_URL}/v1/clinics/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId: CLINIC_ID, passcode }),
  });
  if (!loginRes.ok) throw new Error(`Doctor login failed: ${loginRes.status}`);
  const { token: doctorToken } = (await loginRes.json()) as { token: string };

  const utterancesFile = JSON.parse(
    readFileSync(resolve(process.cwd(), 'tests/live/utterances.json'), 'utf8')
  ) as {
    utterances: Array<{ id: string; lang: 'mr-IN' | 'hi-IN' | 'en-IN'; shortLang: string; text: string }>;
  };

  const shortIds = ['synth-mr-01', 'synth-mr-urgent', 'synth-mix-01', 'synth-mix-03', 'synth-hi-01', 'synth-en-01'];
  const shortSamples = utterancesFile.utterances
    .filter((u) => shortIds.includes(u.id))
    .map((u) => ({
      id: u.id,
      lang: u.lang,
      shortLang: (u.shortLang === 'mixed' ? 'mr' : u.shortLang) as 'mr' | 'hi' | 'en',
      transcript: u.text,
    }));

  const evalFile = JSON.parse(
    readFileSync(resolve(process.cwd(), 'tests/fixtures/refine-eval.json'), 'utf8')
  ) as { utterances: Array<{ id: string; transcript: string }> };
  const evalMix10 = evalFile.utterances.find((u) => u.id === 'eval-mix-10')!;

  const longSamples: Array<{
    id: string;
    lang: 'mr-IN' | 'hi-IN' | 'en-IN';
    shortLang: 'mr' | 'hi' | 'en';
    transcript: string;
  }> = [
    {
      id: 'eval-mix-10',
      lang: 'mr-IN',
      shortLang: 'mr',
      transcript: evalMix10.transcript,
    },
    {
      id: 'long-mr-01',
      lang: 'mr-IN',
      shortLang: 'mr',
      transcript:
        'अं... मला गेल्या चार दिवसांपासून खूप ताप आहे, अंग दुखते आहे, डोके खूप दुखते आहे आणि रात्री झोप येत नाही. मी काल रात्री Crocin 650 घेतली पण ताप फक्त दोन तास कमी झाला आणि नंतर पुन्हा १०२ डिग्री पर्यंत वाढला. मला Amoxicillin ची ॲलर्जी आहे, खोकला नाही आणि उलटी नाही, पण खूप अशक्तपणा वाटतोय.',
    },
    {
      id: 'long-mr-02',
      lang: 'mr-IN',
      shortLang: 'mr',
      transcript:
        'म्हणजे, मला मला तीन आठवड्यांपासून सकाळी उठल्यावर चक्कर येते, छातीत थोडं जड वाटतं आणि चालताना दम लागतो. मी दररोज सकाळी Metformin 500 आणि Telma 40 घेतो, पण गेल्या पाच दिवसांपासून गोळ्या वेळेवर घेतल्या नाहीत. घरात कोणालाही ताप नाही, कोणतीही ॲलर्जी नाही आणि पोटदुखी नाही.',
    },
    {
      id: 'long-hi-01',
      lang: 'hi-IN',
      shortLang: 'hi',
      transcript:
        'मुझे पिछले पांच दिनों से तेज बुखार और गले में बहुत दर्द है, साथ में खांसी भी आ रही है। मैंने दो दिन पहले Dolo 650 और Cetirizine 10 ली थी लेकिन कोई आराम नहीं मिला। मुझे Penicillin से एलर्जी है, उल्टी नहीं हुई है और सांस फूलने की कोई शिकायत नहीं है, बस कमजोरी बहुत लग रही है।',
    },
    {
      id: 'long-en-01',
      lang: 'en-IN',
      shortLang: 'en',
      transcript:
        'Um I have had high fever, body ache, and severe headache for the last 4 days, and my throat feels sore especially in the morning. I took Paracetamol 500 mg twice yesterday and Azithromycin 500 once, but the fever returned around 101 degrees at night. I have no cough, no vomiting, and I am allergic to Penicillin.',
    },
    {
      id: 'long-mix-devanagari-nums',
      lang: 'mr-IN',
      shortLang: 'mr',
      transcript:
        'मला दोन दिवसांपासून खूप पोटदुखी आणि ३ वेळा जुलाब झाले आहेत, सकाळी १ वेळा उलटी झाली पण आता ताप नाही. मी सकाळी ओआरएस घेतले आणि Pan-D गोळी घेतली आहे, पण पेनिसिलिन किंवा इतर कोणतीही ॲलर्जी नाही आणि मी सध्या Stamlo 5 रोज सकाळी घेतो.',
    },
  ];

  // 1) Worker /intake/refine on short samples (0 Gemini calls expected)
  const workerResults: Array<Record<string, unknown>> = [];
  for (const s of [...shortSamples, ...longSamples]) {
    const cleaned = normalizeRefineText(s.transcript);
    const graphemes = countGraphemes(cleaned);
    const willSkip = shouldSkipLlmRefine(s.transcript);
    const sess = await createConsentedSession(doctorToken, s.lang);
    const t0 = performance.now();
    const res = await fetch(`${API_URL}/v1/sessions/${sess.sessionId}/intake/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sess.patientToken },
      body: JSON.stringify({
        transcript: s.transcript,
        followupAnswers: {},
        languageHint: s.shortLang,
        usedTapFallback: false,
      }),
    });
    const latencyMs = Math.round(performance.now() - t0);
    const json = (await res.json()) as {
      source: string;
      cleanMr: string;
      checks: { pass: boolean; failures: string[] };
      chips: Array<{ kind: string; value: string }>;
    };
    if (!willSkip) {
      consumeLiveBudget('gemini_calls', 1);
    }
    workerResults.push({
      id: s.id,
      lang: s.shortLang,
      rawGraphemes: countGraphemes(s.transcript),
      cleanedGraphemes: graphemes,
      threshold: REFINE_SHORT_SKIP_GRAPHEMES,
      shouldSkip: willSkip,
      skipReason: willSkip ? `cleaned_graphemes(${graphemes}) <= ${REFINE_SHORT_SKIP_GRAPHEMES}` : null,
      httpStatus: res.status,
      source: json.source,
      cleanMrGraphemes: countGraphemes(json.cleanMr ?? ''),
      checksPass: json.checks?.pass,
      failures: json.checks?.failures ?? [],
      chipsCount: json.chips?.length ?? 0,
      latencyMs,
    });
  }

  // 2) Direct Gemini telemetry on 2 short (bypassing short skip) + 2 long samples = 4 calls (total 10 <= 15)
  const drugMatcher = createParserDrugMatcher();
  const directSamples = [
    shortSamples.find((s) => s.id === 'synth-mr-01')!,
    shortSamples.find((s) => s.id === 'synth-mix-01')!,
    longSamples.find((s) => s.id === 'eval-mix-10')!,
    longSamples.find((s) => s.id === 'long-mr-01')!,
  ];

  const directTelemetry: Array<Record<string, unknown>> = [];
  if (geminiKey) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
    for (const s of directSamples) {
      assertWithinLiveBudget('gemini_calls', 1);
      const payload = buildGeminiRefinePayload({
        transcript: s.transcript,
        languageHint: s.shortLang,
      });
      const t0 = performance.now();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        body: JSON.stringify(payload),
      });
      const latencyMs = Math.round(performance.now() - t0);
      consumeLiveBudget('gemini_calls', 1);

      const envelope = (await res.json()) as {
        promptFeedback?: { blockReason?: string };
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
          totalTokenCount?: number;
        };
      };

      const cand = envelope.candidates?.[0];
      const textPart = (cand?.content?.parts ?? []).find((p) => !p.thought && typeof p.text === 'string');
      let fidelity: { pass: boolean; failures: string[] } = { pass: false, failures: ['NO_TEXT'] };
      let cleanMrGraphemes = 0;
      let parseOk = false;
      if (textPart?.text) {
        try {
          const parsed = JSON.parse(textPart.text) as { clean_mr: string; fields: any };
          parseOk = true;
          cleanMrGraphemes = countGraphemes(parsed.clean_mr ?? '');
          fidelity = checkRefine(s.transcript, parsed, { drugMatcher });
        } catch {
          fidelity = { pass: false, failures: ['JSON_PARSE_ERROR'] };
        }
      }

      directTelemetry.push({
        id: s.id,
        cleanedGraphemes: countGraphemes(normalizeRefineText(s.transcript)),
        httpStatus: res.status,
        finishReason: cand?.finishReason ?? envelope.promptFeedback?.blockReason ?? null,
        parseOk,
        cleanMrGraphemes,
        fidelityPass: fidelity.pass,
        fidelityFailures: fidelity.failures,
        promptTokenCount: envelope.usageMetadata?.promptTokenCount ?? 0,
        candidatesTokenCount: envelope.usageMetadata?.candidatesTokenCount ?? 0,
        thoughtsTokenCount: envelope.usageMetadata?.thoughtsTokenCount ?? 0,
        latencyMs,
      });
    }
  }

  console.log(JSON.stringify({
    budgetAfter: readLiveBudget(),
    workerResults,
    directTelemetry,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
