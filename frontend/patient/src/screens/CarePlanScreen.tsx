// purpose: Patient care-plan screen displaying locked Rx cards, reviewed template sentences, real TTS playback/preloading, and WhatsApp share.
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { RxItem, RxVersion, VoiceState } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import type { TtsAudioState } from "../lib/ttsClient.ts";
import {
  MedicineCard,
  buildLocalizedWhatsAppShareUrl,
  formatDigits,
  formatMedicineInstruction,
} from "../components/MedicineCard.tsx";

interface CarePlanScreenProps {
  lang: Language;
  rx: RxVersion;
  sessionToken: string;
  voiceState: VoiceState;
  activeSpeakingId?: string | null;
  speechAvailable: boolean;
  ttsEnabled?: boolean;
  cardAudioStates?: Record<string, TtsAudioState>;
  onToggleCardSpeak: (item: RxItem, itemIndex: number) => void;
  onReplayCard?: (item: RxItem, itemIndex: number) => void;
  onPlayCardAsync?: (item: RxItem, itemIndex: number) => Promise<boolean>;
  onPreloadCard?: (item: RxItem, itemIndex: number) => void;
  onSpeakAsync: (text: string) => Promise<boolean>;
  onStopSpeaking: () => void;
  onStartTeachBack: () => void;
  onDeleteSessionData: () => void;
}

export function CarePlanScreen({
  lang,
  rx,
  sessionToken,
  voiceState,
  activeSpeakingId,
  speechAvailable,
  ttsEnabled = false,
  cardAudioStates = {},
  onToggleCardSpeak,
  onReplayCard,
  onPlayCardAsync,
  onPreloadCard,
  onSpeakAsync,
  onStopSpeaking,
  onStartTeachBack,
  onDeleteSessionData,
}: CarePlanScreenProps) {
  const t = TRANSLATIONS[lang].carePlan;
  const [speakingItemId, setSpeakingItemId] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const sequenceIdRef = useRef(0);

  const preloadNextCard = (currentArrayIdx: number) => {
    if (!ttsEnabled || !onPreloadCard) return;
    const nextItem = rx.items[currentArrayIdx + 1];
    if (nextItem) {
      onPreloadCard(nextItem, nextItem.idx ?? currentArrayIdx + 1);
    }
  };

  const playAllSequentially = async () => {
    const seqId = ++sequenceIdRef.current;
    onStopSpeaking();

    if (!ttsEnabled && !speechAvailable) return;

    for (let i = 0; i < rx.items.length; i += 1) {
      const item = rx.items[i];
      if (sequenceIdRef.current !== seqId) break;
      setSpeakingItemId(item.id);
      const itemIdx = item.idx ?? i;

      if (ttsEnabled && onPlayCardAsync) {
        preloadNextCard(i);
        await onPlayCardAsync(item, itemIdx);
      } else if (speechAvailable) {
        const sentence = formatMedicineInstruction(item, lang);
        await onSpeakAsync(sentence);
      }
    }

    if (sequenceIdRef.current === seqId) {
      setSpeakingItemId(null);
    }
  };

  const handleToggleSingle = (item: RxItem, itemIndex: number, arrayIdx: number) => {
    sequenceIdRef.current += 1;
    setSpeakingItemId(null);
    preloadNextCard(arrayIdx);
    onToggleCardSpeak(item, itemIndex);
  };

  const handleReplaySingle = (item: RxItem, itemIndex: number, arrayIdx: number) => {
    sequenceIdRef.current += 1;
    setSpeakingItemId(null);
    preloadNextCard(arrayIdx);
    if (onReplayCard) {
      onReplayCard(item, itemIndex);
    } else {
      onToggleCardSpeak(item, itemIndex);
    }
  };

  const handleStopAll = () => {
    sequenceIdRef.current += 1;
    setSpeakingItemId(null);
    onStopSpeaking();
  };

  useEffect(() => {
    if (ttsEnabled) {
      // Respect browser autoplay rules: preload first and second cards without playing <audio> on mount
      if (onPreloadCard && rx.items.length > 0) {
        onPreloadCard(rx.items[0], rx.items[0].idx ?? 0);
        if (rx.items.length > 1) {
          onPreloadCard(rx.items[1], rx.items[1].idx ?? 1);
        }
      }
      return () => {
        sequenceIdRef.current += 1;
        onStopSpeaking();
      };
    }

    void playAllSequentially();
    return () => {
      sequenceIdRef.current += 1;
      onStopSpeaking();
    };
    // Replay or preload when prescription version, language, or TTS capability updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rx.version, lang, ttsEnabled]);

  const anyCardPlaying = rx.items.some((item, idx) => {
    const key = `rx:${rx.version}:${item.idx ?? idx}:${item.id}`;
    return cardAudioStates[key] === "playing";
  });
  const currentSpeakingId = activeSpeakingId || speakingItemId;
  const isSpeaking =
    voiceState === "vani_speaking" ||
    Boolean(activeSpeakingId) ||
    speakingItemId !== null ||
    anyCardPlaying;
  const shareUrl = buildLocalizedWhatsAppShareUrl(rx, sessionToken, lang);

  return (
    <>
      <main className="main-stage" data-testid="care-plan-screen">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <h1 className="prompt-marathi" style={{ fontSize: "24px" }}>
            {t.title}
          </h1>

          <span
            data-testid="care-plan-version-badge"
            style={{
              padding: "4px 12px",
              borderRadius: "var(--r-pill)",
              backgroundColor:
                rx.amended || rx.version > 1
                  ? "var(--warning-bg)"
                  : "var(--canvas-deep)",
              color:
                rx.amended || rx.version > 1
                  ? "var(--warning)"
                  : "var(--ink)",
              border: "1px solid var(--border)",
              fontSize: "16px",
              fontWeight: 700,
            }}
          >
            {t.versionLabel} {formatDigits(rx.version, lang)}
            {rx.amended || rx.version > 1 ? ` (${t.amendedTag})` : ""}
          </span>
        </div>

        {/* Keep "audio coming later" notice ONLY when backend reports ttsEnabled === false */}
        {!ttsEnabled && (
          <div
            role="status"
            data-testid="audio-coming-later-badge"
            style={{
              display: "inline-flex",
              alignItems: "center",
              alignSelf: "flex-start",
              gap: "8px",
              padding: "5px 12px",
              borderRadius: "var(--r-pill)",
              backgroundColor: "var(--canvas-deep)",
              border: "1px solid var(--border)",
              fontSize: "13px",
              fontWeight: 600,
              color: "var(--ink)",
            }}
          >
            <span>{t.audioComingLaterBadge}</span>
          </div>
        )}

        {isSpeaking && (
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="speaking-chip" aria-live="polite">
              <span className="wave-bars" aria-hidden="true">
                <span className="wave-bar" />
                <span className="wave-bar" />
                <span className="wave-bar" />
              </span>
              <span>{t.speakingChip}</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm-pill"
              onClick={handleStopAll}
            >
              <VolumeX size={18} strokeWidth={2} aria-hidden="true" />
              <span>{t.stopBtn}</span>
            </button>
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {rx.items.map((item, idx) => {
            const itemIdx = item.idx ?? idx;
            const audioKey = `rx:${rx.version}:${itemIdx}:${item.id}`;
            const cardAudioState = cardAudioStates[audioKey] ?? "idle";
            return (
              <MedicineCard
                key={item.id}
                item={item}
                itemIndex={itemIdx}
                lang={lang}
                isSpeaking={
                  currentSpeakingId === item.id ||
                  currentSpeakingId === audioKey ||
                  cardAudioState === "playing"
                }
                audioState={cardAudioState}
                ttsEnabled={ttsEnabled}
                speechAvailable={speechAvailable}
                onSpeak={(it, resolvedIdx) => handleToggleSingle(it, resolvedIdx, idx)}
                onReplay={(it, resolvedIdx) => handleReplaySingle(it, resolvedIdx, idx)}
              />
            );
          })}
        </div>

        {/* Utility Row: Family WhatsApp Share & Delete Data */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px",
            paddingTop: "8px",
          }}
        >
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-full"
          >
            <Share2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>{t.shareFamilyBtn}</span>
          </a>

          <button
            type="button"
            className="link-quiet"
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t.deleteDataBtn}</span>
          </button>
        </div>
      </main>

      <div className="bottom-dock">
        <div className="dock-cta-row">
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="care-plan-listen-all-btn"
            onClick={() => void playAllSequentially()}
            disabled={!ttsEnabled && !speechAvailable}
            style={{ padding: "12px 10px" }}
          >
            <Volume2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>{t.listenAllBtn}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="start-teachback-btn"
            onClick={() => {
              handleStopAll();
              onStartTeachBack();
            }}
            style={{ padding: "12px 10px" }}
          >
            <span>{t.startTeachbackBtn}</span>
            <ArrowRight size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {confirmDeleteOpen && (
        <div
          className="scrim"
          role="dialog"
          aria-modal="true"
          aria-label={t.deleteModalTitle}
          onClick={() => setConfirmDeleteOpen(false)}
        >
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h2 className="section-title-mr">{t.deleteModalTitle}</h2>
            <p className="body-mr">{t.deleteModalBody}</p>
            <div className="dock-cta-row">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setConfirmDeleteOpen(false)}
              >
                {t.cancelBtn}
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  handleStopAll();
                  onDeleteSessionData();
                }}
              >
                {t.confirmDeleteBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
