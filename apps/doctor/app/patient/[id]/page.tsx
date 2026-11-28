'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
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
} from 'lucide-react';
import { useQueue } from '@/context/QueueContext';
import { AllergyAlert, MedicationItem } from '@/lib/mockPatients';
import type {
  PatientIntakePayload,
  TeachbackRecord,
  TeachbackSummary,
} from '@/lib/sessionBridge';
import { PatientAvatar } from '@/components/PatientAvatar';
import { FollowUpBadge, StatusBadge } from '@/components/StatusBadge';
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
  const router = useRouter();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const {
    getPatientById,
    prescriptionsByPatient,
    teachbackStatusById,
    completeConsultation,
    updatePatientStatus,
    showToast,
  } = useQueue();

  const patient = getPatientById(params.id);

  const [rxItems, setRxItems] = useState<MedicationItem[]>(() => {
    if (!params.id) return [];
    return prescriptionsByPatient[params.id] ?? [];
  });

  const [overriddenAllergyIds, setOverriddenAllergyIds] = useState<
    Record<string, boolean>
  >({});

  const [isSimulating, setIsSimulating] = useState(false);
  const [simTranscript, setSimTranscript] = useState('');
  const [copiedPrevNotice, setCopiedPrevNotice] = useState(false);
  const [mobileSync, setMobileSync] = useState<SessionSyncSnapshot | null>(null);
  const [voiceConfirmEnabled, setVoiceConfirmEnabled] = useState(false);
  const [isContextExpanded, setIsContextExpanded] = useState(false);

  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordIndexRef = useRef(0);
  const voiceCommandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const canApprove =
    analysis.namedItemCount > 0 && analysis.unresolvedAllergies === 0;

  const handleApproveAndSend = useCallback(() => {
    if (!patient) return;
    const validItems = rxItems.filter(
      (item) => item.medicineName.trim().length > 0
    );
    if (validItems.length === 0 || analysis.unresolvedAllergies > 0) return;

    completeConsultation(patient.id, validItems);
    router.push('/');
  }, [patient, rxItems, analysis.unresolvedAllergies, completeConsultation, router]);

  const canApproveRef = useRef(canApprove);
  const handleApproveAndSendRef = useRef(handleApproveAndSend);

  useEffect(() => {
    canApproveRef.current = canApprove;
  }, [canApprove]);

  useEffect(() => {
    handleApproveAndSendRef.current = handleApproveAndSend;
  }, [handleApproveAndSend]);

  const {
    levels: waveformLevels,
    isActive: isWaveformActive,
    error: waveformError,
    start: startWaveform,
    stop: stopWaveform,
  } = useAudioWaveform(18);

  const handleVoiceFinalResult = useCallback((spokenText: string) => {
    const parsedItems = parseSpokenMedications(spokenText);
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
  }, []);

  const handleVoiceCommand = useCallback(
    (cmd: VoiceCommand) => {
      if (cmd === 'STOP') {
        stopWaveform();
        showToast('Voice dictation paused.');
        return;
      }

      if (cmd === 'CONFIRM_AND_SEND') {
        stopWaveform();
        if (canApproveRef.current) {
          showToast('Voice command detected: Confirming & sending prescription…');
          if (voiceCommandTimerRef.current) {
            clearTimeout(voiceCommandTimerRef.current);
          }
          voiceCommandTimerRef.current = setTimeout(() => {
            voiceCommandTimerRef.current = null;
            handleApproveAndSendRef.current();
          }, 350);
        } else {
          showToast(
            'Voice command heard — add medications and resolve any allergy conflicts before sending.'
          );
        }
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

  // Clean up dictation and voice command timers on unmount
  useEffect(() => {
    return () => {
      if (streamTimerRef.current) {
        clearInterval(streamTimerRef.current);
      }
      if (voiceCommandTimerRef.current) {
        clearTimeout(voiceCommandTimerRef.current);
      }
    };
  }, []);

  // Poll session bridge for live patient mobile intake & teach-back updates
  useEffect(() => {
    if (!patient?.id) return;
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
  }, [patient?.id]);

  // Automatically set patient to "in_consult" when doctor opens a waiting chart
  useEffect(() => {
    if (patient && patient.status === 'waiting') {
      updatePatientStatus(patient.id, 'in_consult');
    }
  }, [patient, updatePatientStatus]);

  const stopSimulationAndCommit = (populateItems: boolean) => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setIsSimulating(false);

    if (populateItems && patient) {
      setSimTranscript(patient.dictationDemo.transcript);
      const generated: MedicationItem[] = patient.dictationDemo.items.map(
        (item, index) => ({
          ...item,
          id: `dict-${Date.now()}-${index}`,
        })
      );
      setRxItems(generated);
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
    resetTranscript();
    setSimTranscript('');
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
  const hasFlaggedTeachback = mobileTeachback.some(
    (entry) => entry.outcome === 'flagged'
  );
  const needsTeachbackFollowUp =
    teachbackSummary?.status === 'needs_followup' ||
    queueTeachback?.status === 'needs_followup' ||
    hasFlaggedTeachback ||
    missedMedicines.length > 0;
  const hasMobileFeedback =
    Boolean(mobileIntake) ||
    mobileTeachback.length > 0 ||
    needsTeachbackFollowUp ||
    teachbackSummary?.status === 'passed';

  const isAnyRecording = isListening || isSimulating;
  const combinedTranscript = [voiceTranscript, simTranscript]
    .filter(Boolean)
    .join(' ');
  const voiceGuidance = getVoiceGuidanceMessage(
    voiceError,
    waveformError,
    isSpeechSupported
  );
  const isCommandModeActive = canApprove || voiceConfirmEnabled;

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

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-data hidden text-[13px] text-[var(--text-muted)] md:inline">
              {patient.contact}
            </span>
            <a
              href={`${process.env.NEXT_PUBLIC_PATIENT_APP_URL || 'http://localhost:5173'}/?s=${encodeURIComponent(patient.id)}&sync=1`}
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
                      {patient.age} yrs · {patient.gender} · {patient.location}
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
                    needsTeachbackFollowUp
                      ? 'rounded-[12px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] p-4 text-[var(--danger)]'
                      : 'rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] p-4 text-[var(--ink)]'
                  }
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <h2 className="overline-label">Patient Mobile Sync</h2>
                    </div>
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

                  {mobileIntake && (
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
                  )}

                  {missedMedicines.length > 0 && (
                    <div
                      className={
                        mobileIntake
                          ? 'mt-3 border-t border-[var(--danger)]/20 pt-2.5 text-[13px]'
                          : 'text-[13px]'
                      }
                    >
                      <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        Missed Teach-Back Medicines ({missedMedicines.length})
                      </p>
                      <ul className="space-y-2">
                        {missedMedicines.map((missed, index) => (
                          <li
                            key={`${missed.medicineName}-${index}`}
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
                    <div
                      className={
                        mobileIntake || missedMedicines.length > 0
                          ? 'mt-3 border-t border-[var(--border-soft)] pt-2.5 text-[13px]'
                          : 'text-[13px]'
                      }
                    >
                      <p className="mb-1.5 font-semibold">Teach-Back Check</p>
                      <ul className="space-y-1.5">
                        {mobileTeachback.map((entry) => (
                          <li
                            key={entry.rxId}
                            className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                          >
                            <span className="font-medium">{entry.drug}</span>
                            <span
                              className={
                                entry.outcome === 'flagged'
                                  ? 'font-data rounded-[4px] border border-[var(--danger)]/35 bg-[var(--white)] px-1.5 py-0.5 font-semibold text-[var(--danger)]'
                                  : 'font-data rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas-deep)]/65 px-1.5 py-0.5 text-[var(--ink)]'
                              }
                            >
                              {formatTeachbackOutcomeLabel(entry.outcome)}
                            </span>
                          </li>
                        ))}
                      </ul>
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
                      Voice Confirm:{' '}
                      {isCommandModeActive ? 'Active' : 'Standby'}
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
                        ? 'Listening via browser mic (en-IN) — say "confirm and send" when ready…'
                        : isSimulating
                          ? 'Simulating dictation & structuring medications…'
                          : combinedTranscript
                            ? 'Dictation captured into structured cards'
                            : 'Tap microphone for live speech or Simulate Dictation'}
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

              {/* Live Dictation Transcript Preview */}
              <div className="mt-5 rounded-[12px] border border-[var(--on-fathom)]/15 bg-black/20 p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="overline-label text-[var(--on-fathom)]/70">
                    Live Transcript Preview
                  </p>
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
                <p
                  aria-live="polite"
                  className="min-h-[44px] text-[14px] leading-relaxed text-[var(--on-fathom)]"
                >
                  {combinedTranscript || interimTranscript ? (
                    <>
                      {combinedTranscript}
                      {interimTranscript ? (
                        <span className="italic text-[var(--on-fathom)]/75">
                          {combinedTranscript ? ' ' : ''}
                          {interimTranscript}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-[var(--on-fathom)]/65">
                      Dictated voice notes will stream here and automatically populate
                      medication cards below…
                    </span>
                  )}
                </p>
              </div>

              {isCommandModeActive && (
                <p className="mt-3 text-[12px] text-[var(--on-fathom)]/75">
                  Voice command ready: say{' '}
                  <span className="font-semibold text-[var(--glow)]">
                    “confirm and send”
                  </span>
                  ,{' '}
                  <span className="font-semibold text-[var(--glow)]">
                    “approve and send”
                  </span>
                  , or{' '}
                  <span className="font-semibold text-[var(--glow)]">
                    “send prescription”
                  </span>{' '}
                  to dispatch.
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

                    return (
                      <div
                        key={item.id}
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

                {analysis.unresolvedAllergies > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--danger)]/30 bg-[var(--danger-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--danger)]">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    {analysis.unresolvedAllergies} Allergy Conflict
                  </span>
                ) : analysis.ambiguityCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--warning)]/25 bg-[var(--warning-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--warning)]">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    {analysis.ambiguityCount} Item Needs Clarification
                  </span>
                ) : analysis.namedItemCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--success)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Cross-Check Passed
                  </span>
                ) : null}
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

              <div className="mt-5 flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center print:mt-0 print:block">
                <p className="no-print text-[13px] text-[var(--text-muted)]">
                  {analysis.unresolvedAllergies > 0
                    ? 'Resolve or override the flagged allergy conflict above before sending.'
                    : `Confirming will send this prescription to ${patient.name} and mark their visit Done.`}
                </p>

                <div className="flex flex-wrap items-center justify-end gap-3 print:block">
                  <PrintableRx patient={patient} items={rxItems} />

                  <button
                    type="button"
                    disabled={!canApprove}
                    onClick={handleApproveAndSend}
                    className="no-print btn-transition inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-6 text-[15px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    Approve &amp; Send to Patient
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
