// purpose: Unit tests for kind-only TTS payload building, playback states, preloading, replay, failure handling, and non-blocking teach-back progression.
import assert from "node:assert/strict";
import { evaluateTeachback } from "../marathiTemplates.ts";
import { MOCK_RX_V1 } from "../mockData.ts";
import {
  TtsAudioManager,
  buildPrerenderedPromptUrl,
  buildPromptTtsPayload,
  buildRxItemTtsPayload,
  requestTtsAudio,
  resolveTtsAudioUrl,
  sanitizeTtsPayload,
  type AudioElementLike,
  type TtsAudioState,
  type TtsKindRequest,
} from "../ttsClient.ts";
import {
  createInitialTeachbackState,
  resolveTeachbackAttempt,
  teachbackReducer,
} from "../teachbackState.ts";
import { TRANSLATIONS } from "../i18n.ts";

class FakeAudioElement implements AudioElementLike {
  src = "";
  preload = "";
  currentTime = 0;
  onplaying: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  playCount = 0;
  pauseCount = 0;
  loadCount = 0;
  shouldRejectPlay = false;

  constructor(initialSrc?: string) {
    if (initialSrc) this.src = initialSrc;
  }

  play(): Promise<void> {
    this.playCount += 1;
    if (this.shouldRejectPlay) {
      return Promise.reject(new Error("Audio load failed"));
    }
    this.onplaying?.();
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCount += 1;
  }

  load(): void {
    this.loadCount += 1;
  }

  triggerEnded(): void {
    this.onended?.();
  }

  triggerError(): void {
    this.onerror?.();
  }
}

async function runTests(): Promise<void> {
  // 1. Kind-only request payload building (never sends free text)
  const rxInstructionPayload = buildRxItemTtsPayload({
    sessionId: "sess_101",
    itemIndex: 2,
    lang: "mr",
    purpose: "instruction",
  });
  assert.deepEqual(rxInstructionPayload, {
    kind: "rx_item",
    sessionId: "sess_101",
    itemIndex: 2,
    lang: "mr-IN",
    purpose: "instruction",
  });
  assert.equal("text" in rxInstructionPayload, false);

  const rxTeachbackPayload = buildRxItemTtsPayload({
    sessionId: "sess_101",
    itemIndex: 0,
    lang: "hi",
    purpose: "teachback",
  });
  assert.deepEqual(rxTeachbackPayload, {
    kind: "rx_item",
    sessionId: "sess_101",
    itemIndex: 0,
    lang: "hi-IN",
    purpose: "teachback",
  });
  assert.equal("text" in rxTeachbackPayload, false);

  const promptPayload = buildPromptTtsPayload({
    promptId: "consent",
    lang: "en",
  });
  assert.deepEqual(promptPayload, {
    kind: "prompt",
    promptId: "consent",
    lang: "en-IN",
  });
  assert.equal("text" in promptPayload, false);

  // Sanitization strips accidental extra keys like `text`
  const dirtyRequest = {
    kind: "prompt",
    promptId: "teachback_pass",
    lang: "mr-IN",
    text: "NEVER SEND FREE TEXT",
  } as unknown as TtsKindRequest;
  const sanitized = sanitizeTtsPayload(dirtyRequest);
  assert.deepEqual(sanitized, {
    kind: "prompt",
    promptId: "teachback_pass",
    lang: "mr-IN",
  });
  assert.equal("text" in sanitized, false);

  // URL resolution & prerendered URL building
  assert.equal(
    resolveTtsAudioUrl("/v1/tts/audio/abc123.mp3", "https://api.vani.health/"),
    "https://api.vani.health/v1/tts/audio/abc123.mp3"
  );
  assert.equal(
    resolveTtsAudioUrl("https://cdn.vani.health/audio/1.mp3", "https://api.vani.health"),
    "https://cdn.vani.health/audio/1.mp3"
  );
  assert.equal(
    buildPrerenderedPromptUrl({
      templateVersion: "1.0.0-mr",
      promptId: "consent",
      lang: "mr",
    }),
    "/tts/1.0.0-mr/mr-IN/consent.mp3"
  );

  // 2. requestTtsAudio sends X-Session-Token and kind-only JSON without `text`
  {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    const result = await requestTtsAudio(rxInstructionPayload, {
      apiBaseUrl: "http://127.0.0.1:8787/",
      patientToken: "pat_tok_xyz",
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            audioUrl: "/v1/tts/audio/hash001.mp3",
            cached: true,
            voice: "mr-IN-Chirp3-HD-Kore",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch,
    });

    assert.equal(capturedUrl, "http://127.0.0.1:8787/v1/tts");
    assert.equal(capturedHeaders["X-Session-Token"], "pat_tok_xyz");
    const parsedBody = JSON.parse(capturedBody) as Record<string, unknown>;
    assert.equal("text" in parsedBody, false);
    assert.equal(parsedBody.kind, "rx_item");
    assert.equal(parsedBody.purpose, "instruction");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.audioUrl, "http://127.0.0.1:8787/v1/tts/audio/hash001.mp3");
    }
  }

  // 3. Playback success + state lifecycle + replay (reuses resolved URL)
  {
    const audioInstances: FakeAudioElement[] = [];
    const swCachedUrls: string[] = [];
    const observedStates: TtsAudioState[] = [];
    let fetchCount = 0;

    const manager = new TtsAudioManager({
      getApiBaseUrl: () => "http://127.0.0.1:8787",
      getPatientToken: () => "tok_1",
      fetchImpl: (async () => {
        fetchCount += 1;
        return new Response(
          JSON.stringify({ audioUrl: "/v1/tts/audio/med-0.mp3", cached: false }),
          { status: 200 }
        );
      }) as typeof fetch,
      createAudio: (url) => {
        const el = new FakeAudioElement(url);
        audioInstances.push(el);
        return el;
      },
      onNotifySwCache: (urls) => swCachedUrls.push(...urls),
      onStateChange: (snap) => {
        observedStates.push(snap.states["rx:1:0:med-0"] ?? "idle");
      },
    });

    const target = {
      key: "rx:1:0:med-0",
      request: buildRxItemTtsPayload({
        sessionId: "sess_1",
        itemIndex: 0,
        lang: "mr",
        purpose: "instruction",
      }),
    };

    const playPromise = manager.play(target);
    // Allow async fetch + play() to settle
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(manager.getState("rx:1:0:med-0"), "playing");
    assert.equal(audioInstances.length, 1);
    assert.equal(audioInstances[0].playCount, 1);
    assert.deepEqual(swCachedUrls, ["http://127.0.0.1:8787/v1/tts/audio/med-0.mp3"]);

    audioInstances[0].triggerEnded();
    const played = await playPromise;
    assert.equal(played, true);
    assert.equal(manager.getState("rx:1:0:med-0"), "idle");
    assert.ok(observedStates.includes("loading"));
    assert.ok(observedStates.includes("playing"));

    // Replay uses cached URL without extra POST /v1/tts fetch
    const replayPromise = manager.replay(target);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCount, 1);
    assert.equal(manager.getState("rx:1:0:med-0"), "playing");
    assert.equal(audioInstances[0].playCount, 2);
    audioInstances[0].triggerEnded();
    assert.equal(await replayPromise, true);
    assert.equal(manager.getState("rx:1:0:med-0"), "idle");
  }

  // 4. Failure ("audio unavailable") on HTTP 501 / audio error + recovery on replay
  {
    let shouldFailFetch = true;
    const audioInstances: FakeAudioElement[] = [];

    const manager = new TtsAudioManager({
      getApiBaseUrl: () => "http://127.0.0.1:8787",
      fetchImpl: (async () => {
        if (shouldFailFetch) {
          return new Response(
            JSON.stringify({ code: "NOT_INTEGRATED", status: 501 }),
            { status: 501 }
          );
        }
        return new Response(
          JSON.stringify({ audioUrl: "/v1/tts/audio/recovered.mp3", cached: false }),
          { status: 200 }
        );
      }) as typeof fetch,
      createAudio: (url) => {
        const el = new FakeAudioElement(url);
        audioInstances.push(el);
        return el;
      },
    });

    const target = {
      key: "rx:1:1:med-1",
      request: buildRxItemTtsPayload({
        sessionId: "sess_1",
        itemIndex: 1,
        lang: "mr",
        purpose: "instruction",
      }),
    };

    const failResult = await manager.play(target);
    assert.equal(failResult, false);
    assert.equal(manager.getState("rx:1:1:med-1"), "error");

    // Replay after recovery re-fetches and succeeds
    shouldFailFetch = false;
    const replayPromise = manager.replay(target);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(manager.getState("rx:1:1:med-1"), "playing");
    audioInstances[0].triggerEnded();
    assert.equal(await replayPromise, true);
    assert.equal(manager.getState("rx:1:1:med-1"), "idle");

    // Audio element error transitions to error and invalidates cached URL
    audioInstances[0].shouldRejectPlay = true;
    const elemFail = await manager.play(target);
    assert.equal(elemFail, false);
    assert.equal(manager.getState("rx:1:1:med-1"), "error");
  }

  // 5. Preloading next card's audio URL in background (never calls play(), keeps state idle)
  {
    const audioInstances: FakeAudioElement[] = [];
    const swCachedUrls: string[] = [];
    let fetchCount = 0;

    const manager = new TtsAudioManager({
      getApiBaseUrl: () => "http://127.0.0.1:8787",
      fetchImpl: (async () => {
        fetchCount += 1;
        return new Response(
          JSON.stringify({ audioUrl: "/v1/tts/audio/card-next.mp3", cached: true }),
          { status: 200 }
        );
      }) as typeof fetch,
      createAudio: (url) => {
        const el = new FakeAudioElement(url);
        audioInstances.push(el);
        return el;
      },
      onNotifySwCache: (urls) => swCachedUrls.push(...urls),
    });

    const nextTarget = {
      key: "rx:1:1:card-next",
      request: buildRxItemTtsPayload({
        sessionId: "sess_1",
        itemIndex: 1,
        lang: "en",
        purpose: "instruction",
      }),
    };

    const preloadedUrl = await manager.preload(nextTarget);
    assert.equal(preloadedUrl, "http://127.0.0.1:8787/v1/tts/audio/card-next.mp3");
    assert.equal(manager.getState("rx:1:1:card-next"), "idle");
    assert.equal(audioInstances.length, 1);
    assert.equal(audioInstances[0].playCount, 0);
    assert.equal(audioInstances[0].preload, "auto");
    assert.equal(audioInstances[0].loadCount, 1);
    assert.deepEqual(swCachedUrls, ["http://127.0.0.1:8787/v1/tts/audio/card-next.mp3"]);

    // User tap on preloaded card reuses cached URL (fetchCount remains 1)
    const playPromise = manager.play(nextTarget);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCount, 1);
    assert.equal(manager.getState("rx:1:1:card-next"), "playing");
    audioInstances[1].triggerEnded();
    assert.equal(await playPromise, true);
  }

  // 6. Prerendered prompt fallback when /v1/tts fails
  {
    const audioInstances: FakeAudioElement[] = [];
    const manager = new TtsAudioManager({
      getApiBaseUrl: () => "http://127.0.0.1:8787",
      fetchImpl: (async () => new Response(null, { status: 404 })) as typeof fetch,
      createAudio: (url) => {
        const el = new FakeAudioElement(url);
        audioInstances.push(el);
        return el;
      },
    });

    const consentTarget = {
      key: "prompt:consent:mr",
      request: buildPromptTtsPayload({ promptId: "consent", lang: "mr" }),
      prerenderedUrl: buildPrerenderedPromptUrl({
        templateVersion: "1.0.0-mr",
        promptId: "consent",
        lang: "mr",
      }),
    };

    const playPromise = manager.play(consentTarget);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      audioInstances[0].src,
      "/tts/1.0.0-mr/mr-IN/consent.mp3"
    );
    assert.equal(manager.getState("prompt:consent:mr"), "playing");
    audioInstances[0].triggerEnded();
    assert.equal(await playPromise, true);
  }

  // 7. Teach-back progression NEVER blocks when audio fails
  {
    const failingManager = new TtsAudioManager({
      getApiBaseUrl: () => "http://127.0.0.1:8787",
      fetchImpl: (async () => {
        throw new Error("Offline");
      }) as typeof fetch,
      createAudio: () => new FakeAudioElement(),
    });

    const ids = ["rx-1", "rx-2"];
    let state = createInitialTeachbackState({ rxVersion: 1, itemIds: ids });

    // Question audio fails -> error state, but patient can still answer & progress
    const qAudioOk = await failingManager.play({
      key: "teachback:1:0:rx-1",
      request: buildRxItemTtsPayload({
        sessionId: "sess_tb",
        itemIndex: 0,
        lang: "mr",
        purpose: "teachback",
      }),
    });
    assert.equal(qAudioOk, false);
    assert.equal(failingManager.getState("teachback:1:0:rx-1"), "error");

    state = teachbackReducer(state, { type: "BEGIN_SUBMIT", requestId: 1, rxVersion: 1 });
    const pass1 = evaluateTeachback(MOCK_RX_V1.items[0], {
      slots: ["M", "N"],
      food: "after",
    });
    state = teachbackReducer(state, {
      type: "RESOLVE_ATTEMPT",
      requestId: 1,
      rxVersion: 1,
      rxId: "rx-1",
      drugLabel: "Paracetamol 650 mg",
      isCorrect: pass1,
      lastAnswer: { slots: ["M", "N"], food: "after" },
    });
    const transition1 = resolveTeachbackAttempt({
      isCorrect: pass1,
      priorAttempts: 0,
      medIndex: 0,
      totalMedicines: 2,
    });
    assert.equal(transition1.phase, "pass");

    // Affirmation audio also fails -> still advances cleanly to medicine 2 and completes
    const affirmOk = await failingManager.play({
      key: "prompt:teachback_pass:mr",
      request: buildPromptTtsPayload({ promptId: "teachback_pass", lang: "mr" }),
    });
    assert.equal(affirmOk, false);

    state = teachbackReducer(state, { type: "NEXT_MEDICINE", totalMedicines: 2 });
    assert.equal(state.medIndex, 1);
    assert.equal(state.phase, "asking");

    state = teachbackReducer(state, { type: "BEGIN_SUBMIT", requestId: 2, rxVersion: 1 });
    state = teachbackReducer(state, {
      type: "RESOLVE_ATTEMPT",
      requestId: 2,
      rxVersion: 1,
      rxId: "rx-2",
      drugLabel: "Pan 40 mg",
      isCorrect: true,
      lastAnswer: { slots: ["M"], food: "empty" },
    });
    state = teachbackReducer(state, { type: "MARK_COMPLETED", rxVersion: 1 });
    assert.equal(state.completedOnce, true);
    assert.equal(state.outcomesByRxId["rx-1"].outcome, "pass");
    assert.equal(state.outcomesByRxId["rx-2"].outcome, "pass");
  }

  // 8. Translation strings for audio states exist across mr, hi, en
  for (const lang of ["mr", "hi", "en"] as const) {
    assert.ok(TRANSLATIONS[lang].carePlan.replayCardBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].carePlan.loadingAudioLabel.length > 0);
    assert.ok(TRANSLATIONS[lang].carePlan.audioUnavailableNote.length > 0);
    assert.ok(TRANSLATIONS[lang].teachback.playQuestionBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].teachback.replayQuestionBtn.length > 0);
  }

  console.log("All TTS kind-only payload, playback, preload, failure, and teach-back progression assertions passed.");
}

void runTests();
