// purpose: Unit and invariant tests for B1 consent alignment/audio, B2 WAV stats/ZWJ, B3 confirm silence, and recorder controls.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getTemplateLibrary } from "@vani/templates";
import { TRANSLATIONS, toLangCode, type Language } from "../i18n.ts";
import { computePcmWavStats } from "../speechService.ts";
import {
  TtsAudioManager,
  buildPrerenderedPromptUrl,
  buildPromptTtsPayload,
  type AudioElementLike,
} from "../ttsClient.ts";

function buildPcm16MonoWav(samples: number[], sampleRate = 16000): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 36 + dataBytes, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt 
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i] ?? 0, true);
  }
  return bytes;
}

async function runTests() {
  // 1. B1: Consent copy in patient i18n matches @vani/templates library byte-for-byte with zero slashes/mid-sentence periods
  for (const lang of ["mr", "hi", "en"] as Language[]) {
    const lib = getTemplateLibrary(toLangCode(lang));
    const uiConsent = TRANSLATIONS[lang].consent.spokenText;
    assert.equal(uiConsent, lib.consentText, `Consent text mismatch for ${lang}`);
    assert.equal(uiConsent.includes("/"), false, `Unexpected slash in ${lang} consent`);
    assert.equal(uiConsent.includes("..."), false, `Unexpected ellipsis in ${lang} consent`);
    assert.ok(TRANSLATIONS[lang].intake.confirmReadyNotice.length > 0);
  }

  // 2. B1: Consent prefers prerendered MP3 over /v1/tts and reports audio error without falling back to speechSynthesis
  let fetchCalled = 0;
  let lastCreatedUrl = "";
  let playAttempted = 0;
  const mockAudio: AudioElementLike = {
    src: "",
    preload: "",
    currentTime: 0,
    onplaying: null,
    onended: null,
    onerror: null,
    play: () => {
      playAttempted += 1;
      lastCreatedUrl = mockAudio.src;
      mockAudio.onplaying?.();
      mockAudio.onended?.();
      return Promise.resolve();
    },
    pause: () => {},
  };

  const consentManager = new TtsAudioManager({
    getApiBaseUrl: () => "http://127.0.0.1:8787",
    fetchImpl: async () => {
      fetchCalled += 1;
      throw new Error("Should not hit /v1/tts when preferPrerendered is true");
    },
    createAudio: () => mockAudio,
  });

  const targetKey = "prompt:consent:mr";
  const ok = await consentManager.play({
    key: targetKey,
    request: buildPromptTtsPayload({ promptId: "consent", lang: "mr" }),
    prerenderedUrl: buildPrerenderedPromptUrl({
      templateVersion: "1.0.0-mr",
      promptId: "consent",
      lang: "mr",
    }),
    preferPrerendered: true,
  });
  assert.equal(ok, true);
  assert.equal(fetchCalled, 0);
  assert.equal(playAttempted, 1);
  assert.equal(lastCreatedUrl, "/tts/1.0.0-mr/mr-IN/consent.mp3");

  // Error case -> state transitions cleanly to "error"
  const failAudio: AudioElementLike = {
    src: "",
    preload: "",
    currentTime: 0,
    onplaying: null,
    onended: null,
    onerror: null,
    play: () => Promise.reject(new Error("404")),
    pause: () => {},
  };
  const failManager = new TtsAudioManager({
    getApiBaseUrl: () => "http://127.0.0.1:8787",
    createAudio: () => failAudio,
  });
  const failOk = await failManager.play({
    key: "prompt:consent:hi",
    request: buildPromptTtsPayload({ promptId: "consent", lang: "hi" }),
    prerenderedUrl: "/tts/1.0.0-hi/hi-IN/consent.mp3",
    preferPrerendered: true,
  });
  assert.equal(failOk, false);
  assert.equal(failManager.getState("prompt:consent:hi"), "error");

  // 3. B2: computePcmWavStats measures RMS, peak, and clippedSamples deterministically
  const wavBytes = buildPcm16MonoWav([0, 16384, -32767, 32767, 0]);
  const stats = computePcmWavStats(wavBytes);
  assert.equal(stats.clippedSamples, 2);
  assert.ok(stats.peak > 0.99);
  assert.ok(stats.rms > 0.6 && stats.rms < 0.8);

  // 4. B1/B2/B3 source & component guard invariants (confirm silence, ZWJ raw res.text, consent no speechSynthesis, stop button)
  const patientSrcRoot = path.resolve(import.meta.dirname, "..", "..");
  const consentSrc = fs.readFileSync(path.join(patientSrcRoot, "screens/ConsentScreen.tsx"), "utf8");
  assert.equal(consentSrc.includes("onSpeak(t.spokenText)"), false);

  const intakeSrc = fs.readFileSync(path.join(patientSrcRoot, "screens/IntakeScreen.tsx"), "utf8");
  assert.equal(intakeSrc.includes("onSpeak(funnelDraft.cleanMr)"), false);
  assert.ok(intakeSrc.includes('if (stage === "intake_confirm") {\n      onStopSpeaking();'));

  const cardSrc = fs.readFileSync(
    path.join(patientSrcRoot, "components/TranscriptConfirmCard.tsx"),
    "utf8"
  );
  assert.ok(cardSrc.includes('data-testid="confirm-ready-notice"'));

  const voiceDockSrc = fs.readFileSync(path.join(patientSrcRoot, "components/VoiceDock.tsx"), "utf8");
  assert.ok(voiceDockSrc.includes('data-testid="voice-stop-btn"'));

  const speechSrc = fs.readFileSync(path.join(patientSrcRoot, "lib/speechService.ts"), "utf8");
  assert.ok(speechSrc.includes("res.text || res.normalizedText"));
  assert.ok(speechSrc.includes("SILENCE_AUTO_STOP_MS = 3_000"));

  const appSrc = fs.readFileSync(path.join(patientSrcRoot, "App.tsx"), "utf8");
  assert.ok(appSrc.includes("setFunnelDraft(null)"));
  assert.ok(appSrc.includes("setIntake({ ...INITIAL_INTAKE })"));
  assert.ok(appSrc.includes('data-testid="debug-audio-panel"'));
  assert.ok(appSrc.includes('data-testid="provider-banner"'));

  console.log("All B1/B2/B3 bugfix module & invariant tests passed.");
}

void runTests();
