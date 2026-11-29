// purpose: DictationSource abstraction (TextAreaSource for Wispr Flow & ManualDictationSource) plus voice-lock prohibition detector.

export type DictationSourceKind = 'wispr_flow' | 'manual_input';

export interface DictationTextEvent {
  text: string;
  source: DictationSourceKind;
  timestamp: number;
  isFinal: boolean;
}

export type DictationListener = (event: DictationTextEvent) => void;

export interface DictationSource {
  readonly kind: DictationSourceKind;
  start(): void;
  stop(): void;
  getCurrentText(): string;
  setText(text: string): void;
  subscribe(listener: DictationListener): () => void;
}

export interface FocusableTextTarget {
  value: string;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  focus?: () => void;
}

/**
 * TextAreaSource binds to a focused <textarea> or <input> where Wispr Flow inserts dictated text.
 */
export class TextAreaSource implements DictationSource {
  public readonly kind: DictationSourceKind = 'wispr_flow';
  private readonly target: FocusableTextTarget;
  private readonly listeners = new Set<DictationListener>();
  private active = false;
  private readonly handleInputBound: () => void;

  constructor(target: FocusableTextTarget) {
    this.target = target;
    this.handleInputBound = () => {
      if (!this.active) return;
      this.emit(this.target.value, false);
    };
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.target.addEventListener('input', this.handleInputBound);
    this.target.addEventListener('change', this.handleInputBound);
    this.target.focus?.();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.target.removeEventListener('input', this.handleInputBound);
    this.target.removeEventListener('change', this.handleInputBound);
    this.emit(this.target.value, true);
  }

  getCurrentText(): string {
    return this.target.value;
  }

  setText(text: string): void {
    this.target.value = text;
    this.emit(text, true);
  }

  subscribe(listener: DictationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(text: string, isFinal: boolean): void {
    const event: DictationTextEvent = {
      text,
      source: this.kind,
      timestamp: Math.floor(Date.now() / 1000),
      isFinal,
    };
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export const WisprFlowTextareaSource = TextAreaSource;

export class ManualDictationSource implements DictationSource {
  public readonly kind: DictationSourceKind = 'manual_input';
  private text = '';
  private active = false;
  private readonly listeners = new Set<DictationListener>();

  constructor(initialText = '') {
    this.text = initialText;
  }

  start(): void {
    this.active = true;
  }

  stop(): void {
    this.active = false;
    this.emit(true);
  }

  getCurrentText(): string {
    return this.text;
  }

  setText(text: string): void {
    this.text = text;
    if (this.active) {
      this.emit(false);
    }
  }

  commit(text?: string): void {
    if (text !== undefined) {
      this.text = text;
    }
    this.emit(true);
  }

  subscribe(listener: DictationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(isFinal: boolean): void {
    const event: DictationTextEvent = {
      text: this.text,
      source: this.kind,
      timestamp: Math.floor(Date.now() / 1000),
      isFinal,
    };
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

const VOICE_APPROVAL_PATTERNS: readonly RegExp[] = [
  /\bapprove\s+(?:this\s+)?(?:prescription|rx|draft|now)\b/i,
  /\bconfirm\s+and\s+approve\b/i,
  /\bsubmit\s+prescription\b/i,
  /\block\s+(?:this\s+)?(?:prescription|rx|now)\b/i,
  /\bsign\s+and\s+send\b/i,
  /\b(?:prescription|rx)\s+(?:approve|lock)\s+karo\b/i,
  /\b(?:approve|lock)\s+kardo\b/i,
  /\bमंजूर\s+करा\b/u,
];

/**
 * Detects spoken commands attempting to trigger Safety Lock by voice.
 * Safety Lock must NEVER be triggered by voice (PRD DR-9).
 */
export function detectVoiceApprovalCommand(text: string): boolean {
  return VOICE_APPROVAL_PATTERNS.some((pattern) => pattern.test(text));
}
