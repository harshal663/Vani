// purpose: Patient consultation page with Wispr/manual TextAreaSource dictation, @vani/parser, live WS brief/teach-back, and Safety Lock.
// data-testid hooks:
//   patient-confirming-indicator, brief-delivery-badge, urgent-flags-callout,
//   translation-pending-badge, translation-ready-badge, translation-mismatch-warning,
//   translation-unavailable-warning, show-original-button,
//   original-transcript-panel, doctor-teachback-panel, doctor-teachback-item-<rxId>,
//   doctor-teachback-needs-human, voice-lock-prohibited-alert, dictation-textarea,
//   spoken-edit-diff-chip, spoken-edit-undo-btn, rx-card, validation-red-flag,
//   locked-summary-400, manual-lock-button.
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Mic,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  useSessionSocket,
  type ClinicalBrief,
  type IntakeOriginalResponse,
  type TeachbackResult,
  type WsEvent,
} from '@vani/api-client';
import { buildRxSummary } from '@vani/funnel';
import { useQueue, type IntakeStatusInfo } from '@/context/QueueContext';
import { AllergyAlert, MedicationItem } from '@/lib/mockPatients';
import type {
  PatientIntakePayload,
  TeachbackRecord,
  TeachbackSummary,
} from '@/lib/sessionBridge';
import {
  applyTranslationReadyToBrief,
  createDoctorApiClient,
  deriveTeachbackSummaryFromWorkerResults,
  fetchDoctorHealthProviders,
  getConfiguredApiBase,
  getIntakeOriginal,
  getLockedRxSummary,
  getStoredDoctorAuth,
  isBackendEnabled,
  isVaniApiError,
  loadDoctorDraft,
  lockSessionPrescription,
  mapClinicalBriefToIntakePayload,
  mapTeachbackResultsToRecords,
  mergeFresherClinicalBrief,
  resolveBriefTranslationView,
  saveDoctorDraft,
  saveLockedRxSummary,
  syncOrCreateBackendSession,
  type DoctorHealthProviders,
  type StoredLockedRxSummary,
  type SyncedBackendSession,
} from '@/lib/backendTransport';
import {
  VOICE_LOCK_BLOCKED_MESSAGE,
  bindWisprTextArea,
  createDebouncedPrescriptionParser,
  detectVoiceApprovalCommand,
  evaluateSafetyLockState,
  isSpokenEditCommand,
  parsedCardsToMedicationItems,
  processDictationText,
  undoSpokenEditCards,
  validateMedicationItemsWithParser,
  type DiffChip,
  type ParsedCard,
} from '@/lib/dictationSource';
import { PatientAvatar } from '@/components/PatientAvatar';
import {
  FollowUpBadge,
  StatusBadge,
  TranslationStatusBadge,
} from '@/components/StatusBadge';
import { PatientNotFound } from '@/components/PatientNotFound';
import { PrintableRx } from '@/components/PrintableRx';
import {
  useVoiceDictation,
  type VoiceCommand,
  type VoiceDictationError,
} from '@/hooks/useVoiceDictation';
import {
  useAudioWaveform,
  type AudioWaveformError,
} from '@/hooks/useAudioWaveform';

const WAVEFORM_BARS = [
  0.35, 0.72, 0.5, 0.9, 0.62, 0.4, 0.85, 0.98, 0.55, 0.76, 0.44, 0.88, 0.64,
  0.92, 0.48, 0.7, 0.38, 0.6,
];

function createEmptyMed(): MedicationItem {
  return {
    id: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    medicineName: '',
    dosage: '',
    frequency: '',
    duration: '',
    specialNotes: '',
  };
}

function getAllergyMatch(
  medicineName: string,
  allergies: AllergyAlert[]
): AllergyAlert | undefined {
  const normalized = medicineName.trim().toLowerCase();
  if (!normalized) return undefined;
  return allergies.find((allergy) =>
    allergy.conflictKeywords.some((kw) => normalized.includes(kw.toLowerCase()))
  );
}

const ALLERGY_CLASS_KEYWORDS: Record<string, string[]> = {
  penicillin: ['penicillin', 'amoxicillin', 'ampicillin', 'augmentin'],
  sulfa: ['sulfa', 'sulfamethoxazole', 'cotrimoxazole'],
  nsaid: ['nsaid', 'ibuprofen', 'diclofenac', 'aspirin', 'naproxen'],
};

const NEGATIVE_ALLERGY_TERMS = new Set([
  'none',
  'nil',
  'na',
  'n/a',
  'nkda',
  'no',
  'no known',
  'no known allergies',
  'नाही',
  'नाहीत',
]);

function buildAllergyAlertsFromBrief(
  brief: ClinicalBrief | null | undefined
): AllergyAlert[] {
  if (!brief) return [];
  const rawSources = [
    ...(Array.isArray(brief.fields?.allergies) ? brief.fields.allergies : []),
    ...(typeof brief.allergy === 'string' && brief.allergy.trim()
      ? [brief.allergy]
      : []),
  ];

  const alerts: AllergyAlert[] = [];
  const seen = new Set<string>();

  for (const source of rawSources) {
    const parts = source
      .split(/[,;]+/)
      .map((part) => part.trim())
      .filter(Boolean);

    for (const term of parts) {
      const normalized = term.toLowerCase();
      if (NEGATIVE_ALLERGY_TERMS.has(normalized) || seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);

      const keywordSet = new Set<string>([normalized]);
      for (const word of normalized.split(/\s+/)) {
        if (word.length >= 3 && word !== 'allergy' && word !== 'allergic') {
          keywordSet.add(word);
        }
      }
      for (const [cls, aliases] of Object.entries(ALLERGY_CLASS_KEYWORDS)) {
        if (normalized.includes(cls) || aliases.some((a) => normalized.includes(a))) {
          for (const alias of aliases) {
            keywordSet.add(alias);
          }
        }
      }

      alerts.push({
        allergen: term,
        reaction: 'Patient-reported allergy',
        conflictKeywords: Array.from(keywordSet),
      });
    }
  }

  return alerts;
}

function getAmbiguityReason(item: MedicationItem): string | null {
  if (!item.medicineName.trim()) return null;
  const missing: string[] = [];
  if (!item.dosage.trim()) missing.push('dosage');
  if (!item.frequency.trim()) missing.push('frequency');
  if (!item.duration.trim()) missing.push('duration');
  if (missing.length === 0) return null;
  return `Missing ${missing.join(', ')} for ${item.medicineName} — please clarify before sending.`;
}

function getDosageSuggestions(medicineName: string): string[] {
  const lower = medicineName.toLowerCase();
  if (lower.includes('paracetamol')) return ['500 mg', '650 mg'];
  if (lower.includes('gel') || lower.includes('cream')) return ['1% w/w', 'Thin layer'];
  if (lower.includes('magnesium')) return ['250 mg', '400 mg'];
  return ['100 mg', '250 mg', '500 mg'];
}

interface SessionSyncSnapshot {
  intake: PatientIntakePayload | null;
  teachback: TeachbackRecord[];
  teachbackSummary: TeachbackSummary | null;
  consentAt: string | null;
}

function parseIntakePayload(raw: unknown): PatientIntakePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  return raw as PatientIntakePayload;
}

function parseTeachbackSummary(raw: unknown): TeachbackSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TeachbackSummary>;
  if (!candidate.status) return null;
  return {
    status: candidate.status,
    missedMedicines: Array.isArray(candidate.missedMedicines)
      ? candidate.missedMedicines
      : [],
    completedAt: candidate.completedAt,
    language: candidate.language,
  };
}

function parseSpokenMedications(spokenText: string): MedicationItem[] {
  const cleaned = spokenText.trim();
  if (!cleaned) return [];

  const clauses = cleaned
    .split(/(?:\s*[,;]\s*|\s+and\s+(?=(?:tab|tablet|cap|capsule|syrup|syp|inj|cream|gel|drops|[A-Z][a-z]+|\w+\s+\d+\s*(?:mg|mcg|g|ml|%))))/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const parsed: MedicationItem[] = [];

  for (const clause of clauses) {
    const dosageMatch = clause.match(
      /(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|%|iu)(?:\s*\/\s*\d+\s*ml)?)/i
    );
    const durationMatch = clause.match(
      /(?:for\s+)?(\d+\s*(?:days?|weeks?|months?))/i
    );
    const freqMatch = clause.match(
      /(\b\d\s*-\s*\d\s*-\s*\d\b|\bonce\s+(?:a\s+)?(?:day|daily)\b|\btwice\s+(?:a\s+)?(?:day|daily)\b|\bthrice\s+(?:a\s+)?(?:day|daily)\b|\bat\s+night\b|\bbedtime\b|\b(?:bd|bid|tds|tid|od|hs|sos)\b|\bas\s+needed\b)/i
    );
    const notesMatch = clause.match(
      /\b(after\s+meals?|before\s+meals?|empty\s+stomach|with\s+food|after\s+food|before\s+food|as\s+needed)\b/i
    );

    if (!dosageMatch && !freqMatch && !durationMatch) {
      continue;
    }

    let medicinePart = clause;
    if (dosageMatch && typeof dosageMatch.index === 'number') {
      medicinePart = clause.slice(0, dosageMatch.index);
    } else if (freqMatch && typeof freqMatch.index === 'number') {
      medicinePart = clause.slice(0, freqMatch.index);
    } else if (durationMatch && typeof durationMatch.index === 'number') {
      medicinePart = clause.slice(0, durationMatch.index);
    }

    medicinePart = medicinePart
      .replace(
        /^(?:prescribe|give|add|start|take|rx|tablet|tab|capsule|cap|syrup|syp)\b\.?\s*/i,
        ''
      )
      .replace(/[\s,.-]+$/g, '')
      .trim();

    if (!medicinePart) continue;

    const formattedName = medicinePart.replace(/\b[a-z]/g, (ch) =>
      ch.toUpperCase()
    );

    let normalizedFreq = freqMatch ? freqMatch[1].trim() : '';
    if (/twice/i.test(normalizedFreq) || /^bd|bid$/i.test(normalizedFreq)) {
      normalizedFreq = '1-0-1';
    } else if (
      /thrice/i.test(normalizedFreq) ||
      /^tds|tid$/i.test(normalizedFreq)
    ) {
      normalizedFreq = '1-1-1';
    } else if (/at\s+night|bedtime|^hs$/i.test(normalizedFreq)) {
      normalizedFreq = '0-0-1';
    } else if (/once/i.test(normalizedFreq) || /^od$/i.test(normalizedFreq)) {
      normalizedFreq = '1-0-0';
    } else if (/sos|as\s+needed/i.test(normalizedFreq)) {
      normalizedFreq = 'SOS';
    }

    parsed.push({
      id: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      medicineName: formattedName,
      dosage: dosageMatch ? dosageMatch[1].replace(/\s+/g, ' ').trim() : '',
      frequency: normalizedFreq,
      duration: durationMatch ? durationMatch[1].trim() : '',
      specialNotes: notesMatch ? notesMatch[1].trim() : '',
    });
  }

  return parsed;
}

function getVoiceGuidanceMessage(
  voiceError: VoiceDictationError | null,
  waveformError: AudioWaveformError | null,
  isSupported: boolean
): string | null {
  if (voiceError === 'permission_denied' || waveformError === 'permission_denied') {
    return 'Microphone permission was denied. Enable mic access in your browser settings or click Simulate Dictation.';
  }
  if (voiceError === 'unsupported' || !isSupported) {
    return 'Live browser speech recognition is unavailable in this browser. Click Simulate Dictation or add medications manually below.';
  }
  if (voiceError === 'no_speech') {
    return 'No speech detected yet — speak closer to your microphone or click Simulate Dictation.';
  }
  if (voiceError === 'network') {
    return 'Voice recognition encountered a network issue. Check your connection or use Simulate Dictation.';
  }
  if (waveformError === 'device_error') {
    return 'Audio visualizer could not access the microphone hardware; speech dictation or Simulate Dictation remains available.';
  }
  return null;
}

function formatTeachbackOutcomeLabel(outcome: TeachbackRecord['outcome']): string {
  switch (outcome) {
    case 'pass':
      return 'Understood';
    case 'pass_after_replay':
      return 'Understood (Replay)';
    case 'retry_once':
      return 'Retrying';
    case 'flagged':
      return 'Flagged';
    default:
      return 'Pending';
  }
}

export default function PatientConsultationPage() {
  const params = useParams<{ id: string }>();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const {
    getPatientById,
    prescriptionsByPatient,
    teachbackStatusById,
    intakeStatusById,
    clinicalBriefById,
    isHydrated,
    completeConsultation,
    updatePatientStatus,
    updateIntakeStatus,
    updateClinicalBrief,
    applyIntakeTranslationReady,
    showToast,
  } = useQueue();

  const queuePatient = getPatientById(params.id);

  const [backendSession, setBackendSession] = useState<SyncedBackendSession | null>(
    null
  );
  const [clinicalBrief, setClinicalBrief] = useState<ClinicalBrief | null>(null);
  const queueClinicalBrief =
    (params.id ? clinicalBriefById[params.id] : undefined) ??
    (backendSession?.sessionId
      ? clinicalBriefById[backendSession.sessionId]
      : undefined);
  const queueClinicalBriefRef = useRef<ClinicalBrief | null>(null);
  useEffect(() => {
    queueClinicalBriefRef.current = queueClinicalBrief ?? null;
  }, [queueClinicalBrief]);

  const activeClinicalBrief = useMemo(
    () => mergeFresherClinicalBrief(clinicalBrief, queueClinicalBrief),
    [clinicalBrief, queueClinicalBrief]
  );

  const translationView = useMemo(
    () =>
      activeClinicalBrief
        ? resolveBriefTranslationView(activeClinicalBrief)
        : null,
    [activeClinicalBrief]
  );

  useEffect(() => {
    if (!queueClinicalBrief) return;
    setClinicalBrief((prev) => mergeFresherClinicalBrief(prev, queueClinicalBrief));
  }, [queueClinicalBrief]);

  const patient = useMemo(() => {
    if (queuePatient) return queuePatient;
    const snap = backendSession?.snapshot;
    if (!snap) return undefined;
    const activeBrief = activeClinicalBrief ?? snap.brief;
    return {
      id: snap.sessionId,
      queueNumber: snap.sessionId.slice(-2).toUpperCase(),
      name: snap.patientLabel || 'OPD Patient',
      age: 35,
      gender: 'Other' as const,
      location: snap.clinicId,
      contact: snap.sessionId,
      appointmentTime: '10:00',
      appointmentDisplay: new Date(snap.createdAt * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      slotGroup: 'morning' as const,
      status: snap.status === 'closed' ? ('done' as const) : ('in_consult' as const),
      avatarBg: '#e4e4d0',
      avatarTone: '#034f46',
      avatarInitials: (snap.patientLabel || 'OP').slice(0, 2).toUpperCase(),
      allergies: buildAllergyAlertsFromBrief(activeBrief),
      chronicConditions: [],
      chiefComplaint: {
        summary:
          activeBrief?.chiefComplaint ||
          'Live Worker consultation session synced from clinic queue.',
        patientQuoteDevanagari: activeBrief?.cleanMr || activeBrief?.transcriptMr,
        vitals: { bp: '—', pulse: '—', temp: '—', spo2: '—' },
        onset: activeBrief?.duration || 'Today',
      },
      lastVisit: {
        date: 'Current Session',
        diagnosis: 'Active Worker Session',
        notes: activeBrief?.briefText || 'Awaiting clinical review.',
      },
      previousPrescription: [],
      dictationDemo: {
        transcript: 'Paracetamol 500mg 1-0-1 after food for 3 days',
        items: [
          {
            medicineName: 'Paracetamol',
            dosage: '500 mg',
            frequency: '1-0-1',
            duration: '3 days',
            specialNotes: 'After food',
          },
        ],
      },
    };
  }, [queuePatient, backendSession, activeClinicalBrief]);

  const [rxItems, setRxItems] = useState<MedicationItem[]>(() => {
    if (!params.id) return [];
    const saved = prescriptionsByPatient[params.id];
    if (saved && saved.length > 0) return saved;
    const draft = loadDoctorDraft(params.id);
    return draft?.items ?? [];
  });

  const [dictationText, setDictationText] = useState<string>(() => {
    if (!params.id) return '';
    return loadDoctorDraft(params.id)?.dictationText ?? '';
  });
  const [parsedCards, setParsedCards] = useState<ParsedCard[]>([]);
  const [diffChip, setDiffChip] = useState<DiffChip | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<ParsedCard[] | null>(null);
  const [voiceLockWarning, setVoiceLockWarning] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const [overriddenAllergyIds, setOverriddenAllergyIds] = useState<
    Record<string, boolean>
  >({});
  const [acknowledgedDuplicateDrugIds, setAcknowledgedDuplicateDrugIds] =
    useState<Record<string, boolean>>({});

  const [isSimulating, setIsSimulating] = useState(false);
  const [simTranscript, setSimTranscript] = useState('');
  const [copiedPrevNotice, setCopiedPrevNotice] = useState(false);
  const [mobileSync, setMobileSync] = useState<SessionSyncSnapshot | null>(null);
  const [voiceConfirmEnabled, setVoiceConfirmEnabled] = useState(false);
  const [isContextExpanded, setIsContextExpanded] = useState(false);
  const [isLocking, setIsLocking] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const [workerTeachbackResults, setWorkerTeachbackResults] = useState<
    TeachbackResult[]
  >([]);
  const [liveIntakeStatus, setLiveIntakeStatus] = useState<IntakeStatusInfo | null>(
    null
  );
  const [showOriginal, setShowOriginal] = useState(false);
  const [originalTranscript, setOriginalTranscript] =
    useState<IntakeOriginalResponse | null>(null);
  const [isLoadingOriginal, setIsLoadingOriginal] = useState(false);
  const [originalError, setOriginalError] = useState<string | null>(null);
  const [providerHealth, setProviderHealth] = useState<DoctorHealthProviders | null>(null);
  const [isResolvingSession, setIsResolvingSession] = useState<boolean>(() =>
    isBackendEnabled()
  );
  const [lockedRxSummary, setLockedRxSummary] = useState<StoredLockedRxSummary | null>(
    () => (params.id ? getLockedRxSummary(params.id) : null)
  );

  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordIndexRef = useRef(0);
  const voiceCommandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dictationTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const parsedCardsRef = useRef<ParsedCard[]>(parsedCards);
  const rxItemsRef = useRef<MedicationItem[]>(rxItems);
  const lockIdempotencyKeyRef = useRef<string | null>(null);
  const dictationRawRef = useRef<string>(dictationText.trim());

  const briefRev = activeClinicalBrief?.rev;
  useEffect(() => {
    setShowOriginal(false);
    setOriginalTranscript(null);
    setOriginalError(null);
  }, [briefRev]);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SHOW_PROVIDER_BANNER !== 'true') return;
    let cancelled = false;
    void fetchDoctorHealthProviders().then((info) => {
      if (!cancelled && info) {
        setProviderHealth(info);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    parsedCardsRef.current = parsedCards;
  }, [parsedCards]);

  useEffect(() => {
    rxItemsRef.current = rxItems;
  }, [rxItems]);

  // Reset idempotency key when prescription items change
  useEffect(() => {
    lockIdempotencyKeyRef.current = null;
    setLockError(null);
  }, [rxItems]);

  // Persist doctor draft locally so connection drops never lose work
  useEffect(() => {
    if (!params.id) return;
    saveDoctorDraft(params.id, dictationText, rxItems);
  }, [params.id, dictationText, rxItems]);

  // Keep @vani/parser validation cards in sync with current MedicationItem list
  const parserValidation = useMemo(
    () => validateMedicationItemsWithParser(rxItems),
    [rxItems]
  );

  const analysis = useMemo(() => {
    if (!patient) {
      return {
        unresolvedAllergies: 0,
        ambiguityCount: 0,
        namedItemCount: 0,
      };
    }

    let unresolvedAllergies = 0;
    let ambiguityCount = 0;
    let namedItemCount = 0;

    rxItems.forEach((item) => {
      if (item.medicineName.trim()) {
        namedItemCount += 1;
      }
      const allergyMatch = getAllergyMatch(item.medicineName, patient.allergies);
      if (allergyMatch && !overriddenAllergyIds[item.id]) {
        unresolvedAllergies += 1;
      }
      if (getAmbiguityReason(item)) {
        ambiguityCount += 1;
      }
    });

    return {
      unresolvedAllergies,
      ambiguityCount,
      namedItemCount,
    };
  }, [patient, rxItems, overriddenAllergyIds]);

  const safetyState = useMemo(
    () =>
      evaluateSafetyLockState({
        cards: parserValidation.cards,
        rxItemsCount: parserValidation.rxItems.length,
        namedItemCount: analysis.namedItemCount,
        unresolvedAllergies: analysis.unresolvedAllergies,
        acknowledgedDuplicateDrugIds,
        isLocking,
      }),
    [
      parserValidation.cards,
      parserValidation.rxItems.length,
      analysis.namedItemCount,
      analysis.unresolvedAllergies,
      acknowledgedDuplicateDrugIds,
      isLocking,
    ]
  );

  const canApprove = safetyState.canLock;

  const handleApproveAndSend = useCallback(
    async (triggerSource: 'tap' | 'ctrl_enter' = 'tap') => {
      if (!patient) return;
      if (triggerSource !== 'tap' && triggerSource !== 'ctrl_enter') {
        setVoiceLockWarning(VOICE_LOCK_BLOCKED_MESSAGE);
        showToast(VOICE_LOCK_BLOCKED_MESSAGE);
        return;
      }

      const validItems = rxItems.filter(
        (item) => item.medicineName.trim().length > 0
      );
      if (validItems.length === 0 || analysis.unresolvedAllergies > 0 || isLocking) {
        return;
      }

      setLockError(null);

      const validated = validateMedicationItemsWithParser(validItems);
      const liveSafety = evaluateSafetyLockState({
        cards: validated.cards,
        rxItemsCount: validated.rxItems.length,
        namedItemCount: validItems.length,
        unresolvedAllergies: analysis.unresolvedAllergies,
        acknowledgedDuplicateDrugIds,
        isLocking,
      });
      if (liveSafety.hasRedFlags || validated.rxItems.length === 0) {
        const firstErr =
          validated.cards.find((c) => c.errors.length > 0)?.errors[0] ||
          validated.cards
            .flatMap((c) => c.warnings)
            .find((w) => w.includes('exceeds maxDailyMg')) ||
          'Resolve prescription validation errors or missing fields before locking.';
        setLockError(firstErr);
        showToast(firstErr);
        return;
      }
      if (liveSafety.unacknowledgedDuplicateDrugIds.length > 0) {
        const dupMsg = 'Acknowledge duplicate drug warning before locking prescription.';
        setLockError(dupMsg);
        showToast(dupMsg);
        return;
      }

      if (isBackendEnabled()) {
        let sessionId = backendSession?.sessionId;
        if (!sessionId) {
          const synced = await syncOrCreateBackendSession(
            patient.id,
            patient.name
          );
          if (synced) {
            setBackendSession(synced);
            sessionId = synced.sessionId;
          }
        }

        if (!sessionId) {
          const msg =
            'Unable to connect to clinic Worker session. Sign in at /login or retry.';
          setLockError(msg);
          showToast(msg);
          return;
        }

        if (!lockIdempotencyKeyRef.current) {
          lockIdempotencyKeyRef.current =
            typeof globalThis.crypto?.randomUUID === 'function'
              ? globalThis.crypto.randomUUID()
              : `rx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        }

        const acknowledgedWarningsSet = new Set<string>();
        validItems.forEach((medItem, idx) => {
          const card = validated.cards[idx];
          const drugId = card?.drugId;
          if (!drugId) return;
          if (overriddenAllergyIds[medItem.id]) {
            acknowledgedWarningsSet.add(`ALLERGY_CONFLICT:${drugId}`);
          }
          const hasDupWarning = card.warnings.some((w) =>
            w.startsWith('Duplicate drug')
          );
          if (hasDupWarning && acknowledgedDuplicateDrugIds[drugId]) {
            acknowledgedWarningsSet.add(`DUPLICATE_DRUG:${drugId}`);
          }
        });

        setIsLocking(true);
        try {
          const rawForLock = dictationRawRef.current;
          const locked = await lockSessionPrescription({
            sessionId,
            items: validated.rxItems,
            acknowledgedWarnings: Array.from(acknowledgedWarningsSet),
            triggerSource,
            ...(rawForLock ? { dictationRaw: rawForLock } : {}),
            idempotencyKey: lockIdempotencyKeyRef.current,
          });
          lockIdempotencyKeyRef.current = null;
          const summary400 =
            locked.summary400 || buildRxSummary(locked.items).summary400;
          const storedSummary: StoredLockedRxSummary = {
            sessionId,
            version: locked.version,
            lockedAt: locked.lockedAt,
            summary400,
            summarySource: locked.summarySource ?? 'deterministic',
            dictationRaw: locked.dictationRaw ?? (rawForLock || undefined),
          };
          saveLockedRxSummary([patient.id, sessionId], storedSummary);
          setLockedRxSummary(storedSummary);
          completeConsultation(patient.id, validItems, {
            alreadyLockedOnWorker: true,
          });
          showToast(
            `Prescription v${locked.version} locked & sent to ${patient.name}.`
          );
          return;
        } catch (err) {
          const msg = isVaniApiError(err)
            ? err.detail
            : err instanceof Error
              ? err.message
              : 'Unable to lock prescription on clinic Worker.';
          setLockError(msg);
          showToast(msg);
          return;
        } finally {
          setIsLocking(false);
        }
      }

      const deterministic = buildRxSummary(validated.rxItems);
      const fallbackSummary: StoredLockedRxSummary = {
        sessionId: patient.id,
        version: (lockedRxSummary?.version ?? 0) + 1,
        lockedAt: Math.floor(Date.now() / 1000),
        summary400: deterministic.summary400,
        summarySource: 'deterministic',
        dictationRaw: dictationRawRef.current || undefined,
      };
      saveLockedRxSummary([patient.id], fallbackSummary);
      setLockedRxSummary(fallbackSummary);
      completeConsultation(patient.id, validItems);
      showToast(
        `Prescription v${fallbackSummary.version} locked & sent to ${patient.name}.`
      );
    },
    [
      patient,
      rxItems,
      analysis.unresolvedAllergies,
      isLocking,
      backendSession?.sessionId,
      overriddenAllergyIds,
      acknowledgedDuplicateDrugIds,
      lockedRxSummary?.version,
      completeConsultation,
      showToast,
    ]
  );

  const handleToggleOriginal = useCallback(async () => {
    const nextOpen = !showOriginal;
    setShowOriginal(nextOpen);
    if (!nextOpen) return;

    const sessionId = backendSession?.sessionId ?? activeClinicalBrief?.sessionId;
    if (!sessionId || originalTranscript || isLoadingOriginal) return;

    setIsLoadingOriginal(true);
    setOriginalError(null);
    try {
      const original = await getIntakeOriginal(sessionId);
      setOriginalTranscript(original);
    } catch (err) {
      const msg = isVaniApiError(err)
        ? err.detail
        : err instanceof Error
          ? err.message
          : 'Unable to load original transcript.';
      setOriginalError(msg);
    } finally {
      setIsLoadingOriginal(false);
    }
  }, [
    showOriginal,
    backendSession?.sessionId,
    activeClinicalBrief?.sessionId,
    originalTranscript,
    isLoadingOriginal,
  ]);

  const canApproveRef = useRef(canApprove);
  const handleApproveAndSendRef = useRef(handleApproveAndSend);

  useEffect(() => {
    canApproveRef.current = canApprove;
  }, [canApprove]);

  useEffect(() => {
    handleApproveAndSendRef.current = handleApproveAndSend;
  }, [handleApproveAndSend]);

  // Keyboard Safety Lock shortcut: Ctrl+Enter / Cmd+Enter
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        if (!canApproveRef.current) return;
        event.preventDefault();
        void handleApproveAndSendRef.current('ctrl_enter');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const applyDictationTextProcessing = useCallback(
    (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) {
        setParsedCards([]);
        setVoiceLockWarning(null);
        setEditError(null);
        return;
      }

      const activeCards =
        parsedCardsRef.current.length > 0
          ? parsedCardsRef.current
          : validateMedicationItemsWithParser(rxItemsRef.current).cards;

      const outcome = processDictationText(rawText, activeCards);

      if (outcome.blockedVoiceLock) {
        setVoiceLockWarning(outcome.voiceLockMessage ?? VOICE_LOCK_BLOCKED_MESSAGE);
        showToast(outcome.voiceLockMessage ?? VOICE_LOCK_BLOCKED_MESSAGE);
        return;
      }

      setVoiceLockWarning(null);

      if (outcome.editResult) {
        if (outcome.editResult.applied) {
          setEditError(null);
          setUndoSnapshot(outcome.editResult.undoSnapshot);
          setDiffChip(outcome.editResult.diffChip);
          setParsedCards(outcome.editResult.cards);
          const nextMeds = parsedCardsToMedicationItems(
            outcome.editResult.cards,
            rxItemsRef.current
          );
          setRxItems(nextMeds);
          if (outcome.editResult.diffChip) {
            showToast(outcome.editResult.diffChip.summary);
          }
        } else if (outcome.editResult.error) {
          setEditError(outcome.editResult.error);
        }
        return;
      }

      if (outcome.parseResult) {
        setEditError(null);
        setParsedCards(outcome.parseResult.cards);
        if (outcome.parseResult.cards.length > 0) {
          const nextMeds = parsedCardsToMedicationItems(
            outcome.parseResult.cards,
            rxItemsRef.current
          );
          setRxItems(nextMeds);
        }
      }
    },
    [showToast]
  );

  const debouncedParser = useMemo(
    () =>
      createDebouncedPrescriptionParser((result) => {
        if (result.isVoiceApprovalAttempt) {
          setVoiceLockWarning(VOICE_LOCK_BLOCKED_MESSAGE);
          showToast(VOICE_LOCK_BLOCKED_MESSAGE);
          return;
        }
        setVoiceLockWarning(null);
        setEditError(null);
        setParsedCards(result.cards);
        if (result.cards.length > 0) {
          setRxItems((prev) => parsedCardsToMedicationItems(result.cards, prev));
        }
      }, 400),
    [showToast]
  );

  const editTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScheduledTextRef = useRef<string>(dictationText);
  const hasPatient = Boolean(patient);

  const scheduleDictationProcessing = useCallback(
    (nextText: string) => {
      setDictationText(nextText);
      if (nextText === lastScheduledTextRef.current) {
        return;
      }
      lastScheduledTextRef.current = nextText;

      if (editTimerRef.current !== null) {
        clearTimeout(editTimerRef.current);
        editTimerRef.current = null;
      }

      if (detectVoiceApprovalCommand(nextText)) {
        debouncedParser.cancel();
        setVoiceLockWarning(VOICE_LOCK_BLOCKED_MESSAGE);
        showToast(VOICE_LOCK_BLOCKED_MESSAGE);
        return;
      }

      if (isSpokenEditCommand(nextText)) {
        debouncedParser.cancel();
        editTimerRef.current = setTimeout(() => {
          editTimerRef.current = null;
          applyDictationTextProcessing(nextText);
        }, 400);
        return;
      }

      debouncedParser.schedule(nextText);
    },
    [applyDictationTextProcessing, debouncedParser, showToast]
  );

  // Bind Wispr Flow / manual <textarea> via @vani/parser's TextAreaSource
  useEffect(() => {
    const el = dictationTextareaRef.current;
    if (!el) return;

    const { cleanup } = bindWisprTextArea(el, (evt) => {
      scheduleDictationProcessing(evt.text);
    });

    return () => {
      if (editTimerRef.current !== null) {
        clearTimeout(editTimerRef.current);
        editTimerRef.current = null;
      }
      cleanup();
      debouncedParser.cancel();
    };
  }, [hasPatient, isHydrated, scheduleDictationProcessing, debouncedParser]);

  const handleUndoSpokenEdit = useCallback(() => {
    const reverted = undoSpokenEditCards(undoSnapshot, rxItemsRef.current);
    if (!reverted) return;
    setParsedCards(reverted.cards);
    setRxItems(reverted.items);
    setDiffChip(null);
    setUndoSnapshot(null);
    showToast('Reverted last spoken edit.');
  }, [undoSnapshot, showToast]);

  const {
    levels: waveformLevels,
    isActive: isWaveformActive,
    error: waveformError,
    start: startWaveform,
    stop: stopWaveform,
  } = useAudioWaveform(18);

  const handleVoiceFinalResult = useCallback(
    (spokenText: string) => {
      if (detectVoiceApprovalCommand(spokenText)) {
        setVoiceLockWarning(VOICE_LOCK_BLOCKED_MESSAGE);
        showToast(VOICE_LOCK_BLOCKED_MESSAGE);
        return;
      }

      if (isSpokenEditCommand(spokenText)) {
        applyDictationTextProcessing(spokenText);
        return;
      }

      setDictationText((prev) => (prev ? `${prev} ${spokenText}` : spokenText));
      const parsedItems = parseSpokenMedications(spokenText);
      const parserResult = processDictationText(spokenText, parsedCardsRef.current);

      if (parserResult.parseResult && parserResult.parseResult.cards.length > 0) {
        setParsedCards((prev) => [...prev, ...parserResult.parseResult!.cards]);
        const newItems = parsedCardsToMedicationItems(parserResult.parseResult.cards);
        setRxItems((prev) => {
          const hasOnlyBlankRow =
            prev.length === 1 &&
            !prev[0].medicineName.trim() &&
            !prev[0].dosage.trim() &&
            !prev[0].frequency.trim() &&
            !prev[0].duration.trim();
          return hasOnlyBlankRow ? newItems : [...prev, ...newItems];
        });
        return;
      }

      if (parsedItems.length === 0) return;

      setRxItems((prev) => {
        const hasOnlyBlankRow =
          prev.length === 1 &&
          !prev[0].medicineName.trim() &&
          !prev[0].dosage.trim() &&
          !prev[0].frequency.trim() &&
          !prev[0].duration.trim();
        return hasOnlyBlankRow ? parsedItems : [...prev, ...parsedItems];
      });
    },
    [applyDictationTextProcessing, showToast]
  );

  const handleVoiceCommand = useCallback(
    (cmd: VoiceCommand) => {
      if (cmd === 'STOP') {
        stopWaveform();
        showToast('Voice dictation paused.');
        return;
      }

      if (cmd === 'CONFIRM_AND_SEND') {
        stopWaveform();
        // Safety Lock (PRD DR-9): voice must NEVER trigger rx/lock
        setVoiceLockWarning(VOICE_LOCK_BLOCKED_MESSAGE);
        showToast(VOICE_LOCK_BLOCKED_MESSAGE);
      }
    },
    [showToast, stopWaveform]
  );

  const {
    isListening,
    transcript: voiceTranscript,
    interimTranscript,
    error: voiceError,
    isSupported: isSpeechSupported,
    startListening,
    stopListening,
    resetTranscript,
  } = useVoiceDictation({
    commandMode: canApprove || voiceConfirmEnabled,
    onCommand: handleVoiceCommand,
    onFinalResult: handleVoiceFinalResult,
  });

  dictationRawRef.current = (
    isSimulating ? simTranscript : dictationText || voiceTranscript
  ).trim();

  // Clean up dictation and voice command timers on unmount
  useEffect(() => {
    const timer = voiceCommandTimerRef.current;
    return () => {
      if (streamTimerRef.current) {
        clearInterval(streamTimerRef.current);
      }
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  // Sync or create Worker session when backend mode is active
  useEffect(() => {
    if (!params.id || !isBackendEnabled()) {
      setIsResolvingSession(false);
      return;
    }
    let cancelled = false;
    setIsResolvingSession(true);

    const label = queuePatient?.name || `Anonymous Patient`;
    void syncOrCreateBackendSession(params.id, label)
      .then((synced) => {
        if (cancelled || !synced) return;
        setBackendSession(synced);

        if (synced.snapshot) {
          const snap = synced.snapshot;
          setClinicalBrief(snap.brief ?? null);
          updateClinicalBrief(snap.sessionId, snap.brief ?? null);
          if (snap.intakeState) {
            const statusInfo: IntakeStatusInfo = {
              state: snap.intakeState,
              rev: snap.intakeRev ?? 0,
              retries: 0,
            };
            setLiveIntakeStatus(statusInfo);
            updateIntakeStatus(snap.sessionId, statusInfo);
          } else if (snap.brief?.state) {
            const statusInfo: IntakeStatusInfo = {
              state: snap.brief.state,
              rev: snap.brief.rev ?? 1,
              retries: snap.brief.retries ?? 0,
            };
            setLiveIntakeStatus(statusInfo);
            updateIntakeStatus(snap.sessionId, statusInfo);
          }
          if (snap.latestRx) {
            const summary400 =
              snap.latestRx.summary400 || buildRxSummary(snap.latestRx.items).summary400;
            const stored: StoredLockedRxSummary = {
              sessionId: snap.sessionId,
              version: snap.latestRx.version,
              lockedAt: snap.latestRx.lockedAt,
              summary400,
              summarySource: snap.latestRx.summarySource ?? 'deterministic',
              dictationRaw: snap.latestRx.dictationRaw,
            };
            saveLockedRxSummary([params.id, snap.sessionId], stored);
            setLockedRxSummary(stored);
          }
          setWorkerTeachbackResults(snap.teachbackResults);
          setMobileSync({
            intake: mapClinicalBriefToIntakePayload(snap.brief),
            teachback: mapTeachbackResultsToRecords(snap.teachbackResults),
            teachbackSummary:
              snap.teachbackResults.length > 0
                ? deriveTeachbackSummaryFromWorkerResults(snap.teachbackResults)
                : null,
            consentAt: snap.consentAt
              ? new Date(snap.consentAt * 1000).toISOString()
              : null,
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsResolvingSession(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [params.id, queuePatient?.name, updateClinicalBrief, updateIntakeStatus]);

  const wsClient = useMemo(
    () =>
      isBackendEnabled()
        ? createDoctorApiClient()
        : undefined,
    []
  );

  const handleSocketEvent = useCallback(
    (evt: WsEvent) => {
      if (evt.event === 'intake.state') {
        setLiveIntakeStatus(evt.payload);
        updateIntakeStatus(evt.sessionId, evt.payload);
      } else if (evt.event === 'intake.brief') {
        setClinicalBrief(evt.payload);
        updateClinicalBrief(evt.sessionId, evt.payload);
        const nextStatus: IntakeStatusInfo = {
          state: evt.payload.state ?? 'delivered',
          rev: evt.payload.rev ?? 1,
          retries: evt.payload.retries ?? 0,
        };
        setLiveIntakeStatus(nextStatus);
        updateIntakeStatus(evt.sessionId, nextStatus);
        const intakePayload = mapClinicalBriefToIntakePayload(evt.payload);
        setMobileSync((prev) => ({
          intake: intakePayload,
          teachback: prev?.teachback ?? [],
          teachbackSummary: prev?.teachbackSummary ?? null,
          consentAt: prev?.consentAt ?? null,
        }));
        showToast('Live patient intake brief received.');
      } else if (evt.event === 'intake.translation_ready') {
        setClinicalBrief((prev) => {
          const base = prev ?? queueClinicalBriefRef.current ?? null;
          return base ? applyTranslationReadyToBrief(base, evt.payload) : base;
        });
        applyIntakeTranslationReady(evt.sessionId, evt.payload);
      } else if (evt.event === 'rx.locked') {
        const locked = evt.payload;
        const summary400 =
          locked.summary400 || buildRxSummary(locked.items).summary400;
        const stored: StoredLockedRxSummary = {
          sessionId: locked.sessionId,
          version: locked.version,
          lockedAt: locked.lockedAt,
          summary400,
          summarySource: locked.summarySource ?? 'deterministic',
          dictationRaw: locked.dictationRaw,
        };
        saveLockedRxSummary([params.id, locked.sessionId], stored);
        setLockedRxSummary(stored);
      } else if (evt.event === 'teachback.result') {
        setWorkerTeachbackResults((prev) => {
          const next = [...prev];
          const existingIdx = next.findIndex(
            (r) =>
              r.itemIdx === evt.payload.itemIdx &&
              r.version === evt.payload.version
          );
          if (existingIdx >= 0) {
            next[existingIdx] = evt.payload;
          } else {
            next.push(evt.payload);
          }
          setMobileSync((syncPrev) => ({
            intake: syncPrev?.intake ?? null,
            teachback: mapTeachbackResultsToRecords(next),
            teachbackSummary: deriveTeachbackSummaryFromWorkerResults(next),
            consentAt: syncPrev?.consentAt ?? null,
          }));
          return next;
        });
      } else if (evt.event === 'session.state') {
        const snap = evt.payload;
        setClinicalBrief(snap.brief ?? null);
        updateClinicalBrief(snap.sessionId, snap.brief ?? null);
        if (snap.intakeState) {
          const statusInfo: IntakeStatusInfo = {
            state: snap.intakeState,
            rev: snap.intakeRev ?? 0,
            retries: 0,
          };
          setLiveIntakeStatus(statusInfo);
          updateIntakeStatus(snap.sessionId, statusInfo);
        } else if (snap.brief?.state) {
          const statusInfo: IntakeStatusInfo = {
            state: snap.brief.state,
            rev: snap.brief.rev ?? 1,
            retries: snap.brief.retries ?? 0,
          };
          setLiveIntakeStatus(statusInfo);
          updateIntakeStatus(snap.sessionId, statusInfo);
        }
        if (snap.latestRx) {
          const summary400 =
            snap.latestRx.summary400 || buildRxSummary(snap.latestRx.items).summary400;
          const stored: StoredLockedRxSummary = {
            sessionId: snap.sessionId,
            version: snap.latestRx.version,
            lockedAt: snap.latestRx.lockedAt,
            summary400,
            summarySource: snap.latestRx.summarySource ?? 'deterministic',
            dictationRaw: snap.latestRx.dictationRaw,
          };
          saveLockedRxSummary([params.id, snap.sessionId], stored);
          setLockedRxSummary(stored);
        }
        setWorkerTeachbackResults(snap.teachbackResults);
        setMobileSync({
          intake: mapClinicalBriefToIntakePayload(snap.brief),
          teachback: mapTeachbackResultsToRecords(snap.teachbackResults),
          teachbackSummary:
            snap.teachbackResults.length > 0
              ? deriveTeachbackSummaryFromWorkerResults(snap.teachbackResults)
              : null,
          consentAt: snap.consentAt
            ? new Date(snap.consentAt * 1000).toISOString()
            : null,
        });
      } else if (evt.event === 'session.closed') {
        setLiveIntakeStatus(null);
        updateIntakeStatus(evt.sessionId, null);
      }
    },
    [
      applyIntakeTranslationReady,
      params.id,
      showToast,
      updateClinicalBrief,
      updateIntakeStatus,
    ]
  );

  useSessionSocket(backendSession?.sessionId ?? null, 'doctor', {
    client: wsClient,
    baseUrl: getConfiguredApiBase() ?? undefined,
    token: getStoredDoctorAuth()?.token,
    enabled: Boolean(backendSession?.sessionId),
    onEvent: handleSocketEvent,
  });

  // Poll local Next.js session bridge as fallback when Worker session isn't active
  useEffect(() => {
    if (!patient?.id || backendSession?.sessionId) return;
    let cancelled = false;

    const fetchSessionSnapshot = async () => {
      try {
        const res = await fetch(
          `/api/sessions/${encodeURIComponent(patient.id)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          intake?: unknown;
          teachback?: TeachbackRecord[];
          teachbackSummary?: unknown;
          consentAt?: string;
        };
        if (cancelled) return;
        setMobileSync({
          intake: parseIntakePayload(data.intake),
          teachback: Array.isArray(data.teachback) ? data.teachback : [],
          teachbackSummary: parseTeachbackSummary(data.teachbackSummary),
          consentAt: data.consentAt ?? null,
        });
      } catch {
        // Retry silently on next 4s poll
      }
    };

    void fetchSessionSnapshot();
    const timer = setInterval(() => {
      void fetchSessionSnapshot();
    }, 4000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [patient?.id, backendSession?.sessionId]);

  // Automatically set patient to "in_consult" when doctor opens a waiting chart
  useEffect(() => {
    if (queuePatient && queuePatient.status === 'waiting') {
      updatePatientStatus(queuePatient.id, 'in_consult');
    }
  }, [queuePatient, updatePatientStatus]);

  const stopSimulationAndCommit = (populateItems: boolean) => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setIsSimulating(false);

    if (populateItems && patient) {
      setSimTranscript(patient.dictationDemo.transcript);
      setDictationText(patient.dictationDemo.transcript);
      const generated: MedicationItem[] = patient.dictationDemo.items.map(
        (item, index) => ({
          ...item,
          id: `dict-${Date.now()}-${index}`,
        })
      );
      setRxItems(generated);
      setParsedCards(validateMedicationItemsWithParser(generated).cards);
      setOverriddenAllergyIds({});
    }
  };

  const startSimulatedDictation = () => {
    if (!patient) return;

    if (isListening) {
      stopListening();
      stopWaveform();
    }

    if (isSimulating) {
      stopSimulationAndCommit(true);
      return;
    }

    const words = patient.dictationDemo.transcript.split(' ');
    wordIndexRef.current = 0;
    setSimTranscript('');
    setIsSimulating(true);

    streamTimerRef.current = setInterval(() => {
      wordIndexRef.current += 2;
      const nextCount = wordIndexRef.current;

      if (nextCount >= words.length) {
        stopSimulationAndCommit(true);
      } else {
        setSimTranscript(words.slice(0, nextCount).join(' '));
      }
    }, 95);
  };

  const handleMicToggle = () => {
    if (isSimulating) {
      stopSimulationAndCommit(false);
    }

    if (isListening) {
      stopListening();
      stopWaveform();
      return;
    }

    if (!isSpeechSupported) {
      startListening();
      return;
    }

    startListening();
    void startWaveform();
  };

  const handleClearTranscript = () => {
    if (editTimerRef.current !== null) {
      clearTimeout(editTimerRef.current);
      editTimerRef.current = null;
    }
    debouncedParser.cancel();
    lastScheduledTextRef.current = '';
    resetTranscript();
    setSimTranscript('');
    setDictationText('');
    setParsedCards([]);
    setDiffChip(null);
    setUndoSnapshot(null);
    setVoiceLockWarning(null);
    setEditError(null);
  };

  const handleCopyPreviousRx = () => {
    if (!patient) return;
    const copied = patient.previousPrescription.map((item, idx) => ({
      ...item,
      id: `copied-${Date.now()}-${idx}`,
    }));
    setRxItems((prev) => [...prev, ...copied]);
    setCopiedPrevNotice(true);
    setTimeout(() => setCopiedPrevNotice(false), 2500);
  };

  const handleUpdateItem = (
    id: string,
    field: keyof Omit<MedicationItem, 'id'>,
    value: string
  ) => {
    setRxItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
    );
    if (field === 'medicineName') {
      setOverriddenAllergyIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const handleSwitchAlternative = (
    itemId: string,
    allergy: AllergyAlert
  ) => {
    if (!allergy.suggestedAlternative) return;
    const alt = allergy.suggestedAlternative;
    setRxItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? {
              ...item,
              medicineName: alt.medicineName,
              dosage: alt.dosage,
              specialNotes: `${alt.reason}${item.specialNotes ? ` · ${item.specialNotes}` : ''}`,
            }
          : item
      )
    );
    showToast(`Switched to ${alt.medicineName} ${alt.dosage} (allergy-safe).`);
  };

  const handleRemoveItem = (id: string) => {
    setRxItems((prev) => prev.filter((item) => item.id !== id));
  };

  if (!patient) {
    if (!isHydrated || isResolvingSession) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--canvas)] px-6 text-[var(--ink)]">
          <div className="rounded-[16px] border border-[var(--border-soft)] bg-[var(--white)] px-6 py-5 text-[14px] font-medium">
            Loading live patient session…
          </div>
        </div>
      );
    }
    return <PatientNotFound />;
  }

  const mobileIntake = mobileSync?.intake ?? null;
  const mobileTeachback = mobileSync?.teachback ?? [];
  const queueTeachback = teachbackStatusById[patient.id];
  const teachbackSummary = mobileSync?.teachbackSummary ?? null;
  const missedMedicines =
    teachbackSummary?.missedMedicines && teachbackSummary.missedMedicines.length > 0
      ? teachbackSummary.missedMedicines
      : queueTeachback?.missedMedicines ?? [];
  const hasFlaggedTeachback =
    mobileTeachback.some((entry) => entry.outcome === 'flagged') ||
    workerTeachbackResults.some((entry) => entry.needsHuman);
  const needsTeachbackFollowUp =
    teachbackSummary?.status === 'needs_followup' ||
    queueTeachback?.status === 'needs_followup' ||
    hasFlaggedTeachback ||
    missedMedicines.length > 0;
  const intakeStatus =
    liveIntakeStatus ??
    intakeStatusById[patient.id] ??
    (backendSession?.sessionId
      ? intakeStatusById[backendSession.sessionId]
      : undefined);
  const isPatientConfirming =
    intakeStatus?.state === 'awaiting_confirm' ||
    intakeStatus?.state === 'refined' ||
    Boolean(
      intakeStatus?.message &&
        intakeStatus.message.toLowerCase().includes('confirming')
    );
  const urgentFlags = activeClinicalBrief?.urgentFlags ?? [];
  const briefBadge =
    activeClinicalBrief?.badge ??
    (activeClinicalBrief?.state === 'confirmed'
      ? 'confirmed'
      : activeClinicalBrief?.state === 'edited'
        ? 'edited'
        : activeClinicalBrief?.state === 'timed_out'
          ? 'unconfirmed'
          : null);
  const briefChips = activeClinicalBrief?.chips ?? [];
  const hasOriginalSession = Boolean(
    backendSession?.sessionId || activeClinicalBrief?.sessionId
  );

  const hasMobileFeedback =
    isPatientConfirming ||
    Boolean(activeClinicalBrief) ||
    Boolean(mobileIntake) ||
    mobileTeachback.length > 0 ||
    needsTeachbackFollowUp ||
    teachbackSummary?.status === 'passed';

  const isAnyRecording = isListening || isSimulating;
  const combinedTranscript = [dictationText || voiceTranscript, simTranscript]
    .filter(Boolean)
    .join(' ');
  const voiceGuidance = getVoiceGuidanceMessage(
    voiceError,
    waveformError,
    isSpeechSupported
  );
  const isCommandModeActive = canApprove || voiceConfirmEnabled;
  const patientMobileUrl =
    backendSession?.patientUrl ||
    `${process.env.NEXT_PUBLIC_PATIENT_APP_URL || 'http://localhost:5173'}/?s=${encodeURIComponent(patient.id)}&sync=1`;

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      {/* Top Bar */}
      <header className="no-print border-b border-[var(--border-soft)] bg-[var(--canvas)]">
        <div className="mx-auto flex min-h-[64px] max-w-[1280px] flex-wrap items-center justify-between gap-3 px-6 py-2">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="btn-transition inline-flex items-center gap-2 rounded-[12px] border border-[var(--border)] bg-transparent px-3.5 py-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]/60"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Queue
            </Link>
            <span className="font-data hidden rounded-[4px] border border-[var(--border-soft)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] sm:inline-flex">
              Queue #{patient.queueNumber} · {patient.appointmentDisplay}
            </span>
          </div>
          {process.env.NEXT_PUBLIC_SHOW_PROVIDER_BANNER === 'true' && (
            <div
              data-testid="provider-banner"
              className="font-data flex flex-wrap items-center gap-2 rounded-[6px] border border-dashed border-[var(--border-strong)] bg-[var(--canvas-deep)] px-2.5 py-1 text-[11px] text-[var(--ink)]"
            >
              <span>STT: {providerHealth?.sttProvider ?? 'local'}</span>
              <span>
                Refine:{' '}
                {activeClinicalBrief?.cleanSource ??
                  providerHealth?.refineProvider ??
                  'rules'}
              </span>
              <span>
                Translate:{' '}
                {translationView?.status ??
                  providerHealth?.translateProvider ??
                  'pending'}
              </span>
              <span>TTS: {providerHealth?.ttsEnabled ? 'enabled' : 'off'}</span>
              {briefBadge && <span>Badge: {briefBadge}</span>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-data hidden text-[13px] text-[var(--text-muted)] md:inline">
              {patient.contact}
            </span>
            <a
              href={patientMobileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-transition inline-flex items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-transparent px-3 py-1.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]/60"
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              Patient Mobile
            </a>
            {needsTeachbackFollowUp && <FollowUpBadge />}
            <StatusBadge status={patient.status} />
          </div>
        </div>
      </header>

      {/* 40/60 Split-Screen Consultation Layout */}
      <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[2fr_3fr]">
          {/* LEFT PANEL (40%): Patient Context in --canvas-deep (#e4e4d0) */}
          <aside
            aria-label="Patient clinical context"
            className="no-print clinical-scroll rounded-[16px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] text-[var(--ink)] lg:sticky lg:top-6 lg:max-h-[calc(100vh-112px)] lg:overflow-y-auto"
          >
            {/* 1. Sticky Identity Header */}
            <div className="sticky top-0 z-10 border-b border-[var(--border-soft)] bg-[var(--canvas-deep)] px-5 py-4 lg:px-6 lg:py-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-4">
                  <PatientAvatar
                    initials={patient.avatarInitials}
                    name={patient.name}
                    bg={patient.avatarBg}
                    tone={patient.avatarTone}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <h1 className="heading-h3 truncate">{patient.name}</h1>
                    <p className="mt-0.5 text-[14px] font-medium text-[var(--ink)]">
                      {patient.age > 0
                        ? `${patient.age} yrs · ${patient.gender} · ${patient.location}`
                        : `Anonymous · ${patient.location}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsContextExpanded((prev) => !prev)}
                  aria-expanded={isContextExpanded}
                  className="btn-transition inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-[var(--canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--white)] lg:hidden"
                >
                  <span>{isContextExpanded ? 'Hide Context' : 'Full Context'}</span>
                  {isContextExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Compact Tablet/Mobile Summary Strip when collapsed */}
              {!isContextExpanded && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-soft)] pt-3 lg:hidden">
                  {patient.allergies.length > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-[9999px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--danger)]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Allergy: {patient.allergies.map((a) => a.allergen).join(', ')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--success)]">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      NKDA
                    </span>
                  )}
                  {needsTeachbackFollowUp && <FollowUpBadge />}
                  <p className="w-full truncate text-[13px] text-[var(--ink)]">
                    <span className="font-semibold">CC:</span>{' '}
                    {patient.chiefComplaint.summary}
                  </p>
                </div>
              )}
            </div>

            <div
              className={
                isContextExpanded
                  ? 'space-y-4 p-5 lg:p-6'
                  : 'hidden space-y-4 p-5 lg:block lg:p-6'
              }
            >
              {/* 2. Clinical Red Flags Strip */}
              {patient.allergies.length > 0 ? (
                <section
                  aria-label="Allergies and chronic conditions"
                  className="rounded-[12px] border border-[var(--danger)]/25 bg-[var(--danger-bg)] p-4 text-[var(--danger)]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-5 w-5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-2">
                      <div>
                        <p className="overline-label">
                          Clinical Red Flag · Documented Allergies
                        </p>
                        <ul className="mt-1 space-y-1 text-[14px] font-semibold">
                          {patient.allergies.map((allergy) => (
                            <li key={allergy.allergen}>
                              {allergy.allergen}{' '}
                              <span className="font-normal">
                                ({allergy.reaction})
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {patient.chronicConditions.length > 0 && (
                        <div className="border-t border-[var(--danger)]/20 pt-2 text-[13px]">
                          <span className="font-semibold">
                            Chronic Conditions:{' '}
                          </span>
                          <span>{patient.chronicConditions.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              ) : (
                <section
                  aria-label="Allergies and chronic conditions"
                  className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck
                      className="mt-0.5 h-5 w-5 shrink-0 text-[var(--success)]"
                      aria-hidden="true"
                    />
                    <div className="space-y-1.5">
                      <p className="text-[13px] font-semibold text-[var(--success)]">
                        No Known Drug Allergies (NKDA)
                      </p>
                      {patient.chronicConditions.length > 0 && (
                        <p className="text-[13px] text-[var(--ink)]">
                          <span className="font-semibold">
                            Chronic Conditions:{' '}
                          </span>
                          {patient.chronicConditions.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* 2b. Live Patient Mobile Feedback (Intake & Teach-Back) */}
              {hasMobileFeedback && (
                <section
                  aria-label="Patient mobile feedback"
                  className={
                    needsTeachbackFollowUp || urgentFlags.length > 0
                      ? 'rounded-[12px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] p-4 text-[var(--danger)]'
                      : 'rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]'
                  }
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <h2 className="overline-label">Patient Mobile Sync</h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {briefBadge && (
                        <span
                          data-testid="brief-delivery-badge"
                          className={`font-data rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold capitalize ${
                            briefBadge === 'confirmed'
                              ? 'border-[var(--border-soft)] bg-[var(--success-bg)] text-[var(--success)]'
                              : briefBadge === 'edited'
                                ? 'border-[var(--border)] bg-[var(--brand)] text-[var(--on-brand)]'
                                : 'border-[var(--warning)]/35 bg-[var(--warning-bg)] text-[var(--warning)]'
                          }`}
                        >
                          {briefBadge}
                        </span>
                      )}
                      <span
                        className={
                          needsTeachbackFollowUp
                            ? 'font-data rounded-[4px] border border-[var(--danger)]/35 bg-[var(--white)] px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)]'
                            : teachbackSummary?.status === 'passed'
                              ? 'font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]'
                              : 'font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)]'
                        }
                      >
                        {needsTeachbackFollowUp
                          ? 'Needs Follow-up'
                          : teachbackSummary?.status === 'passed'
                            ? 'Teach-Back Passed'
                            : 'Live'}
                      </span>
                    </div>
                  </div>

                  {isPatientConfirming && (
                    <div
                      data-testid="patient-confirming-indicator"
                      role="status"
                      aria-live="polite"
                      className="mb-3 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--warning)]/35 bg-[var(--warning-bg)] px-3 py-2 text-[12px] font-medium text-[var(--warning)]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {intakeStatus?.message?.trim() || 'patient is confirming'}
                        </span>
                      </span>
                      {typeof intakeStatus?.rev === 'number' && (
                        <span className="font-data text-[11px] opacity-85">
                          rev {intakeStatus.rev}
                        </span>
                      )}
                    </div>
                  )}

                  {activeClinicalBrief && translationView ? (
                    <div className="space-y-2.5 text-[13px] text-[var(--ink)]">
                      {urgentFlags.length > 0 && (
                        <div
                          data-testid="urgent-flags-callout"
                          role="alert"
                          className="rounded-[8px] border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-[var(--danger)]"
                        >
                          <div className="flex items-start gap-2">
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 shrink-0"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="overline-label text-[var(--danger)]">
                                Urgent Clinical Attention ({urgentFlags.length})
                              </p>
                              <ul className="space-y-1 text-[12px]">
                                {urgentFlags.map((flag, idx) => (
                                  <li
                                    key={`${flag.category}-${flag.matchedTerm}-${idx}`}
                                    className="flex flex-wrap items-center justify-between gap-1.5"
                                  >
                                    <span className="font-semibold capitalize">
                                      {flag.category.replace(/_/g, ' ')}: “
                                      {flag.matchedTerm}”
                                    </span>
                                    <span className="font-data rounded-[4px] border border-[var(--danger)]/30 bg-[var(--white)]/85 px-1.5 py-0.5 text-[10px] font-semibold">
                                      {flag.sourceLang.toUpperCase()} · {flag.reviewStatus}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        </div>
                      )}

                      {translationView.status === 'ready' &&
                      translationView.showEnglishBesideMarathi &&
                      translationView.englishText ? (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="rounded-[8px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/50 px-3 py-2.5">
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <span className="overline-label text-[10px] text-[var(--ink)]">
                                Patient Brief (Marathi)
                              </span>
                              {activeClinicalBrief.cleanSource && (
                                <span className="font-data text-[10px] text-[var(--text-muted)]">
                                  {activeClinicalBrief.cleanSource}
                                </span>
                              )}
                            </div>
                            <p
                              lang="mr"
                              className="text-[14px] leading-relaxed text-[var(--ink-darkest)]"
                            >
                              {translationView.marathiText}
                            </p>
                          </div>

                          <div
                            data-testid="english-brief-panel"
                            className="rounded-[8px] border border-[var(--border-soft)] bg-[var(--white)]/85 px-3 py-2.5"
                          >
                            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                              <span className="overline-label text-[10px] text-[var(--text-muted)]">
                                English Brief
                              </span>
                              <TranslationStatusBadge status="ready" />
                            </div>
                            <p
                              lang="en"
                              className="text-[13px] leading-relaxed text-[var(--ink-darkest)]"
                            >
                              {translationView.englishText}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="rounded-[8px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/50 px-3 py-2.5">
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <span className="overline-label text-[10px] text-[var(--ink)]">
                                Patient Brief (Marathi)
                              </span>
                              {activeClinicalBrief.cleanSource && (
                                <span className="font-data text-[10px] text-[var(--text-muted)]">
                                  {activeClinicalBrief.cleanSource}
                                </span>
                              )}
                            </div>
                            <p
                              lang="mr"
                              className="text-[14px] leading-relaxed text-[var(--ink-darkest)]"
                            >
                              {translationView.marathiText}
                            </p>
                          </div>

                          {translationView.status === 'unavailable_mismatch' ? (
                            <div
                              data-testid="translation-mismatch-warning"
                              role="alert"
                              className="rounded-[8px] border border-[var(--warning)]/35 bg-[var(--warning-bg)] px-3 py-2 text-[12px] text-[var(--warning)]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <TranslationStatusBadge
                                  status="unavailable_mismatch"
                                  testId="translation-mismatch-badge"
                                />
                                <span className="font-semibold">
                                  Translation hidden — entity mismatch
                                </span>
                              </div>
                              <p className="mt-1">
                                {translationView.warningText}
                              </p>
                            </div>
                          ) : translationView.status === 'unavailable' ? (
                            <div
                              data-testid="translation-unavailable-warning"
                              role="status"
                              className="rounded-[8px] border border-[var(--warning)]/30 bg-[var(--warning-bg)]/60 px-3 py-2 text-[12px] text-[var(--warning)]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <TranslationStatusBadge
                                  status="unavailable"
                                  testId="translation-unavailable-badge"
                                />
                              </div>
                              <p className="mt-1 text-[var(--ink)]">
                                {translationView.warningText}
                              </p>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/35 px-3 py-2">
                              <TranslationStatusBadge status="pending" />
                            </div>
                          )}
                        </>
                      )}

                      {briefChips.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {briefChips.map((chip) => {
                            const label = chip.label_en || chip.label_mr;
                            const displayText =
                              chip.value &&
                              chip.value.trim().toLowerCase() !==
                                label.trim().toLowerCase()
                                ? `${label}: ${chip.value}`
                                : label;
                            return (
                              <span
                                key={chip.id}
                                className={`inline-flex items-center gap-1 rounded-[9999px] border px-2.5 py-0.5 text-[11px] font-medium ${
                                  chip.kind === 'allergy'
                                    ? 'border-[var(--danger)]/35 bg-[var(--danger-bg)] text-[var(--danger)]'
                                    : chip.kind === 'negative'
                                      ? 'border-[var(--border-soft)] bg-[var(--canvas-deep)]/70 text-[var(--text-muted)]'
                                      : 'border-[var(--border-soft)] bg-[var(--white)] text-[var(--ink)]'
                                }`}
                              >
                                <span>{displayText}</span>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {hasOriginalSession && (
                        <div className="pt-1">
                          <button
                            type="button"
                            data-testid="show-original-button"
                            onClick={() => void handleToggleOriginal()}
                            disabled={isLoadingOriginal}
                            aria-expanded={showOriginal}
                            className="btn-transition inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)] disabled:opacity-50"
                          >
                            {isLoadingOriginal
                              ? 'Loading Original…'
                              : showOriginal
                                ? 'Hide Original'
                                : 'Show Original'}
                          </button>

                          {showOriginal && (
                            <div
                              data-testid="original-transcript-panel"
                              className="mt-2 rounded-[8px] border border-[var(--border-soft)] bg-[var(--white)] px-3 py-2.5 text-[12px] text-[var(--ink)]"
                            >
                              {isLoadingOriginal ? (
                                <p className="text-[var(--text-muted)]">
                                  Fetching audited original transcript…
                                </p>
                              ) : originalError ? (
                                <p className="text-[var(--danger)]">{originalError}</p>
                              ) : originalTranscript ? (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="overline-label text-[10px] text-[var(--text-muted)]">
                                      Original Transcript (Audited)
                                    </span>
                                    {originalTranscript.langDetected && (
                                      <span className="font-data text-[10px] text-[var(--text-muted)]">
                                        {originalTranscript.langDetected}
                                      </span>
                                    )}
                                  </div>
                                  <p className="leading-relaxed text-[var(--ink-darkest)]">
                                    {originalTranscript.transcriptRaw}
                                  </p>
                                  <p className="font-data text-[10px] text-[var(--text-muted)]">
                                    Audited at{' '}
                                    {new Date(
                                      originalTranscript.auditedAt * 1000
                                    ).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </p>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : mobileIntake ? (
                    <div className="space-y-1.5 text-[13px]">
                      <p className="font-semibold">Mobile Intake</p>
                      {(mobileIntake.chiefSymptoms?.length ||
                        mobileIntake.chiefTranscript) && (
                        <p className="leading-snug">
                          {mobileIntake.chiefSymptoms?.length
                            ? mobileIntake.chiefSymptoms.join(', ')
                            : mobileIntake.chiefTranscript}
                        </p>
                      )}
                      {(mobileIntake.durationLabel ||
                        (mobileIntake.fever && mobileIntake.fever !== 'unknown')) && (
                        <p className="font-data text-[12px] opacity-90">
                          {[
                            mobileIntake.durationLabel
                              ? `Duration: ${mobileIntake.durationLabel}`
                              : null,
                            mobileIntake.fever && mobileIntake.fever !== 'unknown'
                              ? `Fever: ${mobileIntake.fever === 'yes' ? 'Yes' : 'No'}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      {(mobileIntake.allergy || mobileIntake.currentMeds) && (
                        <p className="text-[12px] opacity-90">
                          {[
                            mobileIntake.allergy
                              ? `Allergy noted: ${mobileIntake.allergy}`
                              : null,
                            mobileIntake.currentMeds
                              ? `Current meds: ${mobileIntake.currentMeds}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  ) : null}

                  {(mobileTeachback.length > 0 || missedMedicines.length > 0) && (
                    <div
                      data-testid="doctor-teachback-panel"
                      className={
                        activeClinicalBrief || mobileIntake
                          ? 'mt-3 border-t border-[var(--border-soft)] pt-2.5 text-[13px]'
                          : 'text-[13px]'
                      }
                    >
                      {missedMedicines.length > 0 && (
                        <div className="mb-3 text-[13px]">
                          <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
                            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                            Missed Teach-Back Medicines ({missedMedicines.length})
                          </p>
                          <ul className="space-y-2">
                            {missedMedicines.map((missed, index) => (
                              <li
                                key={`${missed.medicineName}-${index}`}
                                data-testid={
                                  mobileTeachback.length === 0
                                    ? `doctor-teachback-item-${index}`
                                    : undefined
                                }
                                className="rounded-[8px] border border-[var(--danger)]/25 bg-[var(--white)]/80 px-3 py-2 text-[12px] text-[var(--danger)]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold">
                                    {missed.medicineName}
                                  </span>
                                  <span className="font-data text-[11px] font-medium">
                                    {missed.attempts} attempt
                                    {missed.attempts === 1 ? '' : 's'}
                                  </span>
                                </div>
                                {mobileTeachback.length === 0 && (
                                  <span
                                    data-testid="doctor-teachback-needs-human"
                                    className="font-data mt-1 inline-block rounded-[4px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--danger)]"
                                  >
                                    needs_human
                                  </span>
                                )}
                                {missed.reason && (
                                  <p className="mt-0.5 text-[12px]">{missed.reason}</p>
                                )}
                                {missed.lastAnswer && (
                                  <p className="mt-0.5 italic text-[11px]">
                                    Last answer: “{missed.lastAnswer}”
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {mobileTeachback.length > 0 && (
                        <div>
                          <p className="mb-1.5 font-semibold">Teach-Back Check</p>
                          <ul className="space-y-1.5">
                            {mobileTeachback.map((entry) => {
                              const matchingWorker = workerTeachbackResults.find(
                                (r) => String(r.itemIdx) === entry.rxId
                              );
                              const isNeedsHuman =
                                entry.outcome === 'flagged' ||
                                Boolean(matchingWorker?.needsHuman) ||
                                matchingWorker?.outcome === 'needs_human';

                              return (
                                <li
                                  key={entry.rxId}
                                  data-testid={`doctor-teachback-item-${entry.rxId}`}
                                  className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                                >
                                  <span className="font-medium">{entry.drug}</span>
                                  {isNeedsHuman ? (
                                    <span
                                      data-testid="doctor-teachback-needs-human"
                                      className="font-data rounded-[4px] border border-[var(--danger)]/35 bg-[var(--white)] px-1.5 py-0.5 font-semibold text-[var(--danger)]"
                                    >
                                      Needs Human (needs_human)
                                    </span>
                                  ) : (
                                    <span className="font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/65 px-1.5 py-0.5 text-[var(--ink)]">
                                      {formatTeachbackOutcomeLabel(entry.outcome)}
                                    </span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* 3. Today's Chief Complaint */}
              <section
                aria-label="Today's chief complaint"
                className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="overline-label text-[var(--ink)]">
                    Today’s Chief Complaint
                  </h2>
                  <span className="font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)]">
                    Onset: {patient.chiefComplaint.onset}
                  </span>
                </div>

                <p className="text-[14px] leading-relaxed text-[var(--ink)]">
                  {patient.chiefComplaint.summary}
                </p>

                {patient.chiefComplaint.patientQuoteDevanagari && (
                  <blockquote className="mt-3 rounded-[8px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/65 px-3 py-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                    <span className="overline-label block text-[10px] text-[var(--ink)]">
                      Patient Note (Marathi)
                    </span>
                    “{patient.chiefComplaint.patientQuoteDevanagari}”
                  </blockquote>
                )}

                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border-soft)] pt-3">
                  <div className="rounded-[8px] bg-[var(--canvas-deep)]/55 px-2.5 py-1.5">
                    <span className="block text-[11px] font-medium text-[var(--ink)]">
                      Blood Pressure
                    </span>
                    <span className="font-data text-[13px] font-semibold text-[var(--ink-darkest)]">
                      {patient.chiefComplaint.vitals.bp}
                    </span>
                  </div>
                  <div className="rounded-[8px] bg-[var(--canvas-deep)]/55 px-2.5 py-1.5">
                    <span className="block text-[11px] font-medium text-[var(--ink)]">
                      Pulse
                    </span>
                    <span className="font-data text-[13px] font-semibold text-[var(--ink-darkest)]">
                      {patient.chiefComplaint.vitals.pulse}
                    </span>
                  </div>
                  <div className="rounded-[8px] bg-[var(--canvas-deep)]/55 px-2.5 py-1.5">
                    <span className="block text-[11px] font-medium text-[var(--ink)]">
                      Temperature
                    </span>
                    <span className="font-data text-[13px] font-semibold text-[var(--ink-darkest)]">
                      {patient.chiefComplaint.vitals.temp}
                    </span>
                  </div>
                  <div className="rounded-[8px] bg-[var(--canvas-deep)]/55 px-2.5 py-1.5">
                    <span className="block text-[11px] font-medium text-[var(--ink)]">
                      SpO₂
                    </span>
                    <span className="font-data text-[13px] font-semibold text-[var(--ink-darkest)]">
                      {patient.chiefComplaint.vitals.spo2}
                    </span>
                  </div>
                </div>
              </section>

              {/* 4. Last Visit Summary */}
              <section
                aria-label="Last visit summary"
                className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="overline-label text-[var(--ink)]">
                    Last Visit Summary
                  </h2>
                  <span className="font-data text-[12px] font-medium text-[var(--ink)]">
                    {patient.lastVisit.date}
                  </span>
                </div>
                <p className="text-[14px] font-semibold text-[var(--ink-darkest)]">
                  {patient.lastVisit.diagnosis}
                </p>
                <p className="mt-1 text-[14px] leading-relaxed text-[var(--ink)]">
                  {patient.lastVisit.notes}
                </p>
              </section>

              {/* 5. Previous Prescription */}
              <section
                aria-label="Previous prescription"
                className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="overline-label text-[var(--ink)]">
                    Previous Prescription
                  </h2>
                  <button
                    type="button"
                    onClick={handleCopyPreviousRx}
                    className="btn-transition inline-flex items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {copiedPrevNotice ? 'Copied to Rx' : 'Copy to Current Rx'}
                  </button>
                </div>

                <ul className="space-y-2.5">
                  {patient.previousPrescription.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-[8px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/45 p-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[14px] font-semibold text-[var(--ink-darkest)]">
                          {item.medicineName}
                        </span>
                        <span className="font-data text-[12px] font-medium text-[var(--ink)]">
                          {item.dosage} · {item.frequency} · {item.duration}
                        </span>
                      </div>
                      {item.specialNotes && (
                        <p className="mt-1 text-[13px] text-[var(--ink)]">
                          {item.specialNotes}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </aside>

          {/* RIGHT PANEL (60%): Voice Agent Console, Prescription Builder & Verification Gate */}
          <div className="space-y-6">
            {/* 1. Voice Agent Console (--fathom #034f46) */}
            <section
              aria-label="Voice Agent Console"
              className="no-print rounded-[16px] border border-[var(--border-soft)] bg-[var(--fathom)] p-6 text-[var(--on-fathom)] md:p-8"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="overline-label text-[var(--on-fathom)]/80">
                    Ambient Voice Agent
                  </p>
                  <h2 className="font-display mt-1 text-[28px] font-normal leading-tight text-[var(--on-fathom)]">
                    Dictate <span className="italic">Clinical Rx</span>
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={voiceConfirmEnabled}
                    onClick={() => setVoiceConfirmEnabled((prev) => !prev)}
                    className={`btn-transition inline-flex items-center gap-1.5 rounded-[12px] border px-3 py-2 text-[12px] font-medium ${
                      isCommandModeActive
                        ? 'border-[var(--glow)] bg-[var(--glow)]/15 text-[var(--on-fathom)]'
                        : 'border-[var(--on-fathom)]/30 bg-transparent text-[var(--on-fathom)]/85 hover:bg-[var(--on-fathom)]/10'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5 text-[var(--glow)]" aria-hidden="true" />
                    <span>
                      Safety Lock: Tap / Ctrl+Enter
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={startSimulatedDictation}
                    className="btn-transition inline-flex items-center gap-2 rounded-[12px] border border-[var(--on-fathom)]/45 bg-[var(--on-fathom)]/10 px-4 py-2.5 text-[13px] font-semibold text-[var(--on-fathom)] hover:bg-[var(--on-fathom)]/20"
                  >
                    <Sparkles className="h-4 w-4 text-[var(--glow)]" aria-hidden="true" />
                    {isSimulating ? 'Complete Dictation Now' : 'Simulate Dictation'}
                  </button>
                </div>
              </div>

              {/* Mic Control (64px) + Glow Waveform */}
              <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={handleMicToggle}
                  aria-pressed={isListening}
                  aria-label={
                    isListening
                      ? 'Stop live voice dictation'
                      : 'Start live voice dictation'
                  }
                  className={`btn-transition flex h-16 w-16 shrink-0 items-center justify-center rounded-full border ${
                    isAnyRecording
                      ? 'border-[var(--glow)] bg-[var(--glow)] text-[var(--ink)]'
                      : 'border-[var(--on-fathom)]/40 bg-[var(--brand)] text-[var(--on-brand)] hover:bg-[var(--brand-hover)]'
                  }`}
                >
                  {isAnyRecording ? (
                    <Square className="h-6 w-6 fill-current" aria-hidden="true" />
                  ) : (
                    <Mic className="h-7 w-7" aria-hidden="true" />
                  )}
                </button>

                <div className="flex-1">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[var(--on-fathom)]">
                      {isListening
                        ? 'Listening via browser mic (en-IN) — dictate medicines or say "Vani, change..."'
                        : isSimulating
                          ? 'Simulating dictation & structuring medications…'
                          : combinedTranscript
                            ? 'Dictation captured into structured cards'
                            : 'Tap microphone, dictate with Wispr Flow below, or Simulate Dictation'}
                    </span>
                    <span className="font-data shrink-0 text-[12px] text-[var(--glow)]">
                      {isListening ? 'MIC LIVE' : isSimulating ? 'DEMO LIVE' : 'READY'}
                    </span>
                  </div>

                  {/* Animated / Live AudioContext --glow Waveform */}
                  <div
                    aria-hidden="true"
                    className="flex h-10 items-center gap-1.5 rounded-[8px] border border-[var(--on-fathom)]/15 bg-black/20 px-3"
                  >
                    {waveformLevels.map((liveLevel, idx) => {
                      const simRatio = WAVEFORM_BARS[idx % WAVEFORM_BARS.length];
                      if (isWaveformActive) {
                        const liveHeightPx = prefersReducedMotion
                          ? 14
                          : Math.max(6, Math.round(liveLevel * 30));
                        return (
                          <span
                            key={idx}
                            style={{
                              height: `${liveHeightPx}px`,
                              opacity: Math.max(0.45, Math.min(1, liveLevel + 0.2)),
                            }}
                            className="w-1.5 flex-1 rounded-full bg-[var(--glow)] transition-[height] duration-75"
                          />
                        );
                      }

                      return (
                        <motion.span
                          key={idx}
                          className="w-1.5 flex-1 rounded-full bg-[var(--glow)]"
                          animate={
                            isSimulating
                              ? prefersReducedMotion
                                ? { height: '16px', opacity: 0.85 }
                                : {
                                    height: [
                                      `${Math.max(20, simRatio * 28)}px`,
                                      `${Math.max(10, (1 - simRatio) * 30)}px`,
                                      `${Math.max(18, simRatio * 28)}px`,
                                    ],
                                    opacity: [0.8, 1, 0.85],
                                  }
                              : {
                                  height: '6px',
                                  opacity: 0.4,
                                }
                          }
                          transition={
                            isSimulating && !prefersReducedMotion
                              ? {
                                  duration: 0.7 + (idx % 4) * 0.15,
                                  repeat: Infinity,
                                  ease: 'easeInOut',
                                }
                              : { duration: 0.15 }
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Inline Voice Guidance (unsupported / permission_denied / etc.) */}
              {voiceGuidance && (
                <div
                  role="status"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--glow)]/40 bg-black/25 px-3.5 py-2.5 text-[13px] text-[var(--on-fathom)]"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--glow)]"
                      aria-hidden="true"
                    />
                    <span>{voiceGuidance}</span>
                  </div>
                </div>
              )}

              {/* Voice Lock Blocked Safety Warning (PRD DR-9) */}
              {voiceLockWarning && (
                <div
                  data-testid="voice-lock-prohibited-alert"
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--glow)] bg-black/30 px-3.5 py-2.5 text-[13px] text-[var(--on-fathom)]"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--glow)]"
                      aria-hidden="true"
                    />
                    <span>{voiceLockWarning}</span>
                  </div>
                </div>
              )}

              {/* Live Dictation & Wispr Flow Textarea */}
              <div className="mt-5 rounded-[12px] border border-[var(--on-fathom)]/15 bg-black/20 p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="wispr-dictation-textarea"
                    className="overline-label text-[var(--on-fathom)]/70"
                  >
                    Live Transcript &amp; Wispr Flow Box
                  </label>
                  {(combinedTranscript || interimTranscript) && (
                    <button
                      type="button"
                      onClick={handleClearTranscript}
                      className="text-[11px] font-medium text-[var(--on-fathom)]/75 underline underline-offset-2 hover:text-[var(--on-fathom)]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  id="wispr-dictation-textarea"
                  data-testid="dictation-textarea"
                  ref={dictationTextareaRef}
                  rows={2}
                  value={isSimulating ? simTranscript : dictationText || voiceTranscript}
                  onChange={(e) => scheduleDictationProcessing(e.target.value)}
                  placeholder="Dictate with Wispr Flow or type medicines (e.g. Paracetamol 500mg 1-0-1 after food 5 days) or say 'Vani, change paracetamol to 3 days'…"
                  aria-live="polite"
                  className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-[var(--on-fathom)] placeholder:text-[var(--on-fathom)]/55 focus:outline-none"
                />
                {interimTranscript ? (
                  <p className="mt-1 text-[13px] italic text-[var(--on-fathom)]/75">
                    {interimTranscript}
                  </p>
                ) : null}
                {(diffChip || editError) && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--on-fathom)]/15 pt-2.5 text-[12px]">
                    {diffChip ? (
                      <>
                        <span
                          data-testid="spoken-edit-diff-chip"
                          className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--glow)]/45 bg-[var(--glow)]/15 px-2.5 py-0.5 font-medium text-[var(--on-fathom)]"
                        >
                          {diffChip.summary}
                        </span>
                        {undoSnapshot && (
                          <button
                            type="button"
                            data-testid="spoken-edit-undo-btn"
                            onClick={handleUndoSpokenEdit}
                            className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--on-fathom)]/30 px-2.5 py-1 text-[11px] font-medium text-[var(--on-fathom)] hover:bg-[var(--on-fathom)]/10"
                          >
                            <Undo2 className="h-3 w-3" aria-hidden="true" />
                            Undo
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-[var(--glow)]">{editError}</span>
                    )}
                  </div>
                )}
              </div>

              {isCommandModeActive && (
                <p className="mt-3 text-[12px] text-[var(--on-fathom)]/75">
                  Spoken edit ready: say{' '}
                  <span className="font-semibold text-[var(--glow)]">
                    “Vani, change paracetamol to 3 days”
                  </span>{' '}
                  or press <span className="font-semibold text-[var(--glow)]">Ctrl+Enter</span>{' '}
                  to lock prescription.
                </p>
              )}
            </section>

            {/* 2. Structured Prescription Builder */}
            <section aria-label="Structured prescription builder" className="no-print">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[28px] font-medium leading-tight text-[var(--ink-darkest)]">
                    Prescription Builder
                  </h2>
                  <p className="text-[13px] text-[var(--text-muted)]">
                    Inline agent cross-checks appear only for allergy conflicts or missing fields.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRxItems((prev) => [...prev, createEmptyMed()])}
                  className="btn-transition inline-flex items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-[var(--white)] px-3.5 py-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Medication
                </button>
              </div>

              {rxItems.length === 0 ? (
                <div className="rounded-[16px] border border-dashed border-[var(--border)] bg-[var(--canvas)] p-8 text-center">
                  <p className="text-[15px] font-medium text-[var(--ink)]">
                    No medications added yet.
                  </p>
                  <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                    Use the Voice Console above, copy from Previous Prescription, or add a card manually.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {rxItems.map((item, idx) => {
                    const allergyMatch = getAllergyMatch(
                      item.medicineName,
                      patient.allergies
                    );
                    const isOverridden = Boolean(overriddenAllergyIds[item.id]);
                    const ambiguityReason = getAmbiguityReason(item);
                    const dosageSuggestions = getDosageSuggestions(
                      item.medicineName
                    );
                    const parserCard = item.medicineName.trim()
                      ? parserValidation.cards.find(
                          (card) =>
                            card.drugName.toLowerCase() ===
                              item.medicineName.trim().toLowerCase() ||
                            card.rawSegment
                              .toLowerCase()
                              .includes(item.medicineName.trim().toLowerCase())
                        )
                      : undefined;

                    return (
                      <div
                        key={item.id}
                        data-testid="rx-card"
                        className="rounded-[8px] border border-[var(--border)] bg-[var(--white)] p-4 md:p-5"
                      >
                        <div className="mb-3 flex items-center justify-between">
                          <span className="overline-label text-[var(--text-muted)]">
                            Medication #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.id)}
                            aria-label={`Remove ${item.medicineName || `medication ${idx + 1}`}`}
                            className="btn-transition inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[12px] font-medium text-[var(--text-muted)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Remove
                          </button>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="sm:col-span-2">
                            <label
                              htmlFor={`med-name-${item.id}`}
                              className="mb-1 block text-[13px] font-medium text-[var(--ink)]"
                            >
                              Medicine Name
                            </label>
                            <input
                              id={`med-name-${item.id}`}
                              type="text"
                              value={item.medicineName}
                              onChange={(e) =>
                                handleUpdateItem(
                                  item.id,
                                  'medicineName',
                                  e.target.value
                                )
                              }
                              placeholder="e.g., Azithromycin"
                              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2 text-[14px] font-medium text-[var(--ink-darkest)] placeholder:text-[var(--text-soft)] focus:border-[var(--border-strong)]"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`med-dosage-${item.id}`}
                              className="mb-1 block text-[13px] font-medium text-[var(--ink)]"
                            >
                              Dosage
                            </label>
                            <input
                              id={`med-dosage-${item.id}`}
                              type="text"
                              value={item.dosage}
                              onChange={(e) =>
                                handleUpdateItem(item.id, 'dosage', e.target.value)
                              }
                              placeholder="e.g., 500 mg"
                              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-soft)] focus:border-[var(--border-strong)]"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`med-freq-${item.id}`}
                              className="mb-1 block text-[13px] font-medium text-[var(--ink)]"
                            >
                              Frequency
                            </label>
                            <input
                              id={`med-freq-${item.id}`}
                              type="text"
                              value={item.frequency}
                              onChange={(e) =>
                                handleUpdateItem(
                                  item.id,
                                  'frequency',
                                  e.target.value
                                )
                              }
                              placeholder="e.g., 1-0-1"
                              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-soft)] focus:border-[var(--border-strong)]"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`med-dur-${item.id}`}
                              className="mb-1 block text-[13px] font-medium text-[var(--ink)]"
                            >
                              Duration
                            </label>
                            <input
                              id={`med-dur-${item.id}`}
                              type="text"
                              value={item.duration}
                              onChange={(e) =>
                                handleUpdateItem(
                                  item.id,
                                  'duration',
                                  e.target.value
                                )
                              }
                              placeholder="e.g., 5 days"
                              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-soft)] focus:border-[var(--border-strong)]"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`med-notes-${item.id}`}
                              className="mb-1 block text-[13px] font-medium text-[var(--ink)]"
                            >
                              Special Notes
                            </label>
                            <input
                              id={`med-notes-${item.id}`}
                              type="text"
                              value={item.specialNotes}
                              onChange={(e) =>
                                handleUpdateItem(
                                  item.id,
                                  'specialNotes',
                                  e.target.value
                                )
                              }
                              placeholder="e.g., After meals"
                              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-soft)] focus:border-[var(--border-strong)]"
                            />
                          </div>
                        </div>

                        {/* Smart Cross-Check Banner: Allergy Conflict (--danger-bg) */}
                        {allergyMatch && !isOverridden && (
                          <div
                            role="alert"
                            className="mt-4 rounded-[8px] border border-[var(--danger)]/30 bg-[var(--danger-bg)] p-3.5 text-[var(--danger)]"
                          >
                            <div className="flex items-start gap-2.5">
                              <ShieldAlert
                                className="mt-0.5 h-5 w-5 shrink-0"
                                aria-hidden="true"
                              />
                              <div className="flex-1">
                                <p className="text-[13px] font-semibold">
                                  Allergy Conflict: {item.medicineName} matches{' '}
                                  {allergyMatch.allergen}
                                </p>
                                <p className="mt-0.5 text-[13px]">
                                  Documented reaction: {allergyMatch.reaction}.
                                </p>

                                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                  {allergyMatch.suggestedAlternative && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSwitchAlternative(
                                          item.id,
                                          allergyMatch
                                        )
                                      }
                                      className="btn-transition rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-3 py-1.5 text-[12px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
                                    >
                                      Switch to{' '}
                                      {allergyMatch.suggestedAlternative.medicineName}{' '}
                                      {allergyMatch.suggestedAlternative.dosage}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveItem(item.id)}
                                    className="btn-transition rounded-[12px] border border-[var(--danger)]/40 bg-[var(--white)] px-3 py-1.5 text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--canvas)]"
                                  >
                                    Remove Item
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOverriddenAllergyIds((prev) => ({
                                        ...prev,
                                        [item.id]: true,
                                      }))
                                    }
                                    className="px-2 py-1 text-[12px] font-medium underline underline-offset-2 hover:opacity-80"
                                  >
                                    Clinical Override
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Smart Cross-Check Banner: Ambiguity (--warning-bg) */}
                        {(!allergyMatch || isOverridden) && ambiguityReason && (
                          <div
                            role="status"
                            className="mt-4 rounded-[8px] border border-[var(--warning)]/25 bg-[var(--warning-bg)] p-3.5 text-[var(--warning)]"
                          >
                            <div className="flex items-start gap-2.5">
                              <AlertCircle
                                className="mt-0.5 h-5 w-5 shrink-0"
                                aria-hidden="true"
                              />
                              <div className="flex-1">
                                <p className="text-[13px] font-semibold">
                                  Agent Clarification Needed
                                </p>
                                <p className="mt-0.5 text-[13px]">
                                  {ambiguityReason}
                                </p>
                                {!item.dosage.trim() && (
                                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                    <span className="text-[12px] font-medium">
                                      Quick fill dosage:
                                    </span>
                                    {dosageSuggestions.map((dose) => (
                                      <button
                                        key={dose}
                                        type="button"
                                        onClick={() =>
                                          handleUpdateItem(
                                            item.id,
                                            'dosage',
                                            dose
                                          )
                                        }
                                        className="btn-transition rounded-[9999px] border border-[var(--border)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                                      >
                                        {dose}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Parser Dictionary Suggestions / Safety Errors & Warnings */}
                        {parserCard &&
                          (parserCard.errors.length > 0 ||
                            parserCard.suggestions.length > 0 ||
                            parserCard.warnings.length > 0) && (
                            <div
                              role="status"
                              className={`mt-3 rounded-[8px] border p-3 text-[12px] ${
                                parserCard.errors.length > 0
                                  ? 'border-[var(--danger)]/30 bg-[var(--danger-bg)] text-[var(--danger)]'
                                  : 'border-[var(--warning)]/25 bg-[var(--warning-bg)] text-[var(--warning)]'
                              }`}
                            >
                              {parserCard.errors.map((errMsg, eIdx) => (
                                <p key={`err-${eIdx}`} className="font-semibold">
                                  {errMsg}
                                </p>
                              ))}
                              {parserCard.warnings.map((warn, wIdx) => (
                                <p key={`warn-${wIdx}`} className="font-medium">
                                  {warn}
                                </p>
                              ))}
                              {parserCard.drugId &&
                                parserCard.warnings.some((w) =>
                                  w.startsWith('Duplicate drug')
                                ) && (
                                  <div className="mt-2 flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAcknowledgedDuplicateDrugIds(
                                          (prev) => ({
                                            ...prev,
                                            [parserCard.drugId!]:
                                              !prev[parserCard.drugId!],
                                          })
                                        )
                                      }
                                      className="btn-transition rounded-[12px] border border-[var(--border)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                                    >
                                      {acknowledgedDuplicateDrugIds[
                                        parserCard.drugId
                                      ]
                                        ? 'Duplicate Acknowledged'
                                        : 'Acknowledge Duplicate'}
                                    </button>
                                  </div>
                                )}
                              {parserCard.suggestions.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium">
                                    Dictionary match:
                                  </span>
                                  {parserCard.suggestions.map((sug) => (
                                    <button
                                      key={sug.drugId}
                                      type="button"
                                      onClick={() =>
                                        handleUpdateItem(
                                          item.id,
                                          'medicineName',
                                          sug.genericName
                                        )
                                      }
                                      className="btn-transition rounded-[9999px] border border-[var(--border)] bg-[var(--white)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                                    >
                                      {sug.genericName}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Final Verification Gate */}
            <section
              aria-label="Verify before sending"
              className="rounded-[16px] border border-[var(--border)] bg-[var(--white)] p-6 print:border-0 print:bg-transparent print:p-0"
            >
              <div className="no-print flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <p className="overline-label text-[var(--text-muted)]">
                    Final Verification Gate
                  </p>
                  <h2 className="font-display mt-1 text-[24px] font-medium text-[var(--ink-darkest)]">
                    Verify Before Sending
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {analysis.unresolvedAllergies > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--danger)]/30 bg-[var(--danger-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--danger)]">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {analysis.unresolvedAllergies} Allergy Conflict
                    </span>
                  )}
                  {safetyState.hasRedFlags && (
                    <span
                      data-testid="validation-red-flag"
                      className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--danger)]/30 bg-[var(--danger-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--danger)]"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Validation Red Flag
                    </span>
                  )}
                  {safetyState.unacknowledgedDuplicateDrugIds.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--warning)]/35 bg-[var(--warning-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--warning)]">
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Acknowledge Duplicate Warning
                    </span>
                  )}
                  {!safetyState.hasRedFlags &&
                    analysis.unresolvedAllergies === 0 &&
                    safetyState.unacknowledgedDuplicateDrugIds.length === 0 &&
                    (analysis.ambiguityCount > 0 ? (
                      <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--warning)]/25 bg-[var(--warning-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--warning)]">
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        {analysis.ambiguityCount} Item Needs Clarification
                      </span>
                    ) : analysis.namedItemCount > 0 ? (
                      <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--success)]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Cross-Check Passed
                      </span>
                    ) : null)}
                </div>
              </div>

              {analysis.namedItemCount > 0 ? (
                <ul className="no-print mt-4 divide-y divide-[var(--border-soft)] rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] px-4">
                  {rxItems
                    .filter((item) => item.medicineName.trim().length > 0)
                    .map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-[14px]"
                      >
                        <span className="font-semibold text-[var(--ink-darkest)]">
                          {item.medicineName}
                          {item.dosage ? ` · ${item.dosage}` : ''}
                        </span>
                        <span className="font-data text-[12px] text-[var(--ink)]">
                          {item.frequency || 'Freq needed'} ·{' '}
                          {item.duration || 'Duration needed'}
                        </span>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="no-print mt-3 text-[14px] text-[var(--text-muted)]">
                  Add or dictate at least one medication to enable final approval.
                </p>
              )}

              {lockError && (
                <div
                  role="alert"
                  className="no-print mt-4 flex items-center gap-2 rounded-[8px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger)]"
                >
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{lockError}</span>
                </div>
              )}

              {lockedRxSummary && (
                <div
                  data-testid="locked-summary-400"
                  role="status"
                  className="no-print mt-4 rounded-[12px] border border-[var(--border-soft)] bg-[var(--success-bg)] p-4 text-[var(--ink)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[var(--success)]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="text-[13px] font-semibold">
                        Prescription v{lockedRxSummary.version} Locked · Deterministic Summary
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--white)] px-2 py-0.5 text-[11px] text-[var(--ink)]">
                        {lockedRxSummary.summarySource} · {lockedRxSummary.summary400.length}/400 chars
                      </span>
                      <Link
                        href="/"
                        className="btn-transition rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                      >
                        Back to Queue
                      </Link>
                    </div>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-darkest)]">
                    {lockedRxSummary.summary400}
                  </p>
                </div>
              )}

              <div className="mt-5 flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center print:mt-0 print:block">
                <p className="no-print text-[13px] text-[var(--text-muted)]">
                  {analysis.unresolvedAllergies > 0
                    ? 'Resolve or override the flagged allergy conflict above before sending.'
                    : `Confirming (click or Ctrl+Enter) will lock & send this prescription to ${patient.name}.`}
                </p>

                <div className="flex flex-wrap items-center justify-end gap-3 print:block">
                  <PrintableRx patient={patient} items={rxItems} />

                  <button
                    type="button"
                    data-testid="manual-lock-button"
                    disabled={!canApprove}
                    onClick={() => void handleApproveAndSend('tap')}
                    className="no-print btn-transition inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-6 text-[15px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    {isLocking ? 'Locking…' : 'Approve & Send to Patient'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
