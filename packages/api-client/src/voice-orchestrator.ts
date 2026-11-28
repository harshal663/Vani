import type { VoiceTurnState } from '@vani/schema';

export interface VoiceOrchestratorSnapshot {
  state: VoiceTurnState;
  activeRevisionKey: string | null;
  lastError: { code: string; message: string } | null;
  canStartRecording: boolean;
  canPlayAudio: boolean;
  canStopAudio: boolean;
}

export type VoiceStateListener = (snapshot: VoiceOrchestratorSnapshot) => void;

/**
 * Browser-safe frontend turn-taking orchestrator coordinating STT recording and TTS playback.
 * Enforces:
 * - Microphone never records while TTS is synthesizing or playing (prevents self-capture).
 * - Repeated button presses during in-flight STT/TTS/evaluation are rejected/deduplicated.
 * - Stale audio responses cannot overwrite or play over newer draft/prescription revisions.
 * - API failures transition cleanly to ERROR and remain recoverable without losing session state.
 */
export class VoiceConversationController {
  private state: VoiceTurnState = 'IDLE';
  private activeRevisionKey: string | null = null;
  private lastError: { code: string; message: string } | null = null;
  private playbackEpoch = 0;
  private stopActivePlaybackFn: (() => void) | null = null;
  private returnStateAfterPlayback: VoiceTurnState = 'READY_FOR_REVIEW';
  private readonly listeners = new Set<VoiceStateListener>();

  getSnapshot(): VoiceOrchestratorSnapshot {
    return {
      state: this.state,
      activeRevisionKey: this.activeRevisionKey,
      lastError: this.lastError,
      canStartRecording:
        this.state === 'IDLE' ||
        this.state === 'READY_FOR_REVIEW' ||
        this.state === 'AWAITING_RESPONSE' ||
        this.state === 'ERROR',
      canPlayAudio:
        this.state === 'IDLE' ||
        this.state === 'READY_FOR_REVIEW' ||
        this.state === 'AWAITING_RESPONSE' ||
        this.state === 'COMPLETED',
      canStopAudio: this.state === 'PLAYING_AUDIO',
    };
  }

  subscribe(listener: VoiceStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: VoiceTurnState, error: { code: string; message: string } | null = null): void {
    this.state = next;
    this.lastError = error;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /**
   * Advances revision guard (e.g. `patient:r2` or `rx:v2`) and cancels any stale audio playback.
   */
  setRevisionKey(revisionKey: string): void {
    if (this.activeRevisionKey !== revisionKey) {
      this.activeRevisionKey = revisionKey;
      this.playbackEpoch += 1;
      if (this.state === 'PLAYING_AUDIO' || this.state === 'SYNTHESIZING') {
        this.stopPlayback();
      }
    }
  }

  /**
   * Begins recording only when authorized and when TTS is not playing or synthesizing.
   * Returns false if a turn is already active (prevents double-click duplicate sessions).
   */
  beginRecording(): boolean {
    if (!this.getSnapshot().canStartRecording) {
      return false;
    }
    this.setState('RECORDING');
    return true;
  }

  /**
   * Runs a guarded STT + processing turn (patient intake/improve or teach-back answer).
   * Prevents duplicate submissions while TRANSCRIBING, PROCESSING, or EVALUATING.
   */
  async runSpeechTurn<T>(params: {
    mode: 'patient_review' | 'teachback_evaluate';
    transcribe: () => Promise<string>;
    process: (transcript: string) => Promise<T>;
  }): Promise<T | null> {
    if (this.state !== 'RECORDING' && this.state !== 'IDLE' && this.state !== 'AWAITING_RESPONSE' && this.state !== 'READY_FOR_REVIEW') {
      return null;
    }
    try {
      this.setState('TRANSCRIBING');
      const transcript = await params.transcribe();

      this.setState(params.mode === 'teachback_evaluate' ? 'EVALUATING' : 'PROCESSING');
      const result = await params.process(transcript);

      this.setState(params.mode === 'teachback_evaluate' ? 'AWAITING_RESPONSE' : 'READY_FOR_REVIEW');
      return result;
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      this.setState('ERROR', {
        code: e.code ?? 'SPEECH_TURN_FAILED',
        message: e.message ?? 'Voice turn failed; please try again or use text/touch input.',
      });
      throw err;
    }
  }

  /**
   * Runs guarded TTS synthesis + playback with revision staleness protection.
   * Prevents mic recording during synthesis/playback and ignores stale responses.
   */
  async playGuardedAudio(params: {
    revisionKey: string;
    returnState?: VoiceTurnState;
    fetchAudio: () => Promise<void>;
    play: (onEnded: () => void) => () => void;
  }): Promise<boolean> {
    if (this.state === 'RECORDING' || this.state === 'TRANSCRIBING' || this.state === 'SYNTHESIZING') {
      return false;
    }
    if (this.state === 'PLAYING_AUDIO') {
      this.stopPlayback();
    }

    this.activeRevisionKey = params.revisionKey;
    this.returnStateAfterPlayback = params.returnState ?? 'READY_FOR_REVIEW';
    const epoch = ++this.playbackEpoch;

    try {
      this.setState('SYNTHESIZING');
      await params.fetchAudio();

      // Reject stale synthesis response if revision changed or playback was superseded while awaiting network
      if (epoch !== this.playbackEpoch || this.activeRevisionKey !== params.revisionKey) {
        return false;
      }

      this.setState('PLAYING_AUDIO');
      this.stopActivePlaybackFn = params.play(() => {
        if (epoch === this.playbackEpoch && this.state === 'PLAYING_AUDIO') {
          this.stopActivePlaybackFn = null;
          this.setState(this.returnStateAfterPlayback);
        }
      });
      return true;
    } catch (err: unknown) {
      if (epoch === this.playbackEpoch) {
        const e = err as { code?: string; message?: string };
        this.setState('ERROR', {
          code: e.code ?? 'AUDIO_PLAYBACK_UNAVAILABLE',
          message: e.message ?? 'Audio playback unavailable; read the Marathi text on screen.',
        });
      }
      throw err;
    }
  }

  stopPlayback(): void {
    this.playbackEpoch += 1;
    const stop = this.stopActivePlaybackFn;
    this.stopActivePlaybackFn = null;
    stop?.();
    if (this.state === 'PLAYING_AUDIO' || this.state === 'SYNTHESIZING') {
      this.setState(this.returnStateAfterPlayback);
    }
  }

  markCompleted(): void {
    this.stopPlayback();
    this.setState('COMPLETED');
  }

  recover(targetState: VoiceTurnState = 'IDLE'): void {
    this.stopPlayback();
    this.setState(targetState, null);
  }
}
