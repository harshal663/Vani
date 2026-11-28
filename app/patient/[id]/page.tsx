'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Mic,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useQueue } from '@/context/QueueContext';
import { AllergyAlert, MedicationItem } from '@/lib/mockPatients';
import { PatientAvatar } from '@/components/PatientAvatar';
import { StatusBadge } from '@/components/StatusBadge';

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

export default function PatientConsultationPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const {
    getPatientById,
    prescriptionsByPatient,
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

  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [copiedPrevNotice, setCopiedPrevNotice] = useState(false);

  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordIndexRef = useRef(0);

  // Clean up dictation interval on unmount
  useEffect(() => {
    return () => {
      if (streamTimerRef.current) {
        clearInterval(streamTimerRef.current);
      }
    };
  }, []);

  // Automatically set patient to "in_consult" when doctor opens a waiting chart
  useEffect(() => {
    if (patient && patient.status === 'waiting') {
      updatePatientStatus(patient.id, 'in_consult');
    }
  }, [patient, updatePatientStatus]);

  const stopRecordingAndCommit = (populateItems: boolean) => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setIsRecording(false);

    if (populateItems && patient) {
      setTranscript(patient.dictationDemo.transcript);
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

    if (isRecording) {
      stopRecordingAndCommit(true);
      return;
    }

    const words = patient.dictationDemo.transcript.split(' ');
    wordIndexRef.current = 0;
    setTranscript('');
    setIsRecording(true);

    streamTimerRef.current = setInterval(() => {
      wordIndexRef.current += 2;
      const nextCount = wordIndexRef.current;

      if (nextCount >= words.length) {
        stopRecordingAndCommit(true);
      } else {
        setTranscript(words.slice(0, nextCount).join(' '));
      }
    }, 95);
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

  const handleApproveAndSend = () => {
    if (!patient) return;
    const validItems = rxItems.filter((item) => item.medicineName.trim().length > 0);
    if (validItems.length === 0 || analysis.unresolvedAllergies > 0) return;

    completeConsultation(patient.id, validItems);
    router.push('/');
  };

  if (!patient) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] px-6 py-16 text-[var(--ink)]">
        <div className="mx-auto max-w-xl rounded-[16px] border border-[var(--border)] bg-[var(--white)] p-8 text-center">
          <h1 className="heading-h2 mb-3">Patient Record Not Found</h1>
          <p className="mb-6 text-[15px] text-[var(--text-muted)]">
            The requested consultation record could not be located in today’s queue.
          </p>
          <Link
            href="/"
            className="btn-transition inline-flex h-11 items-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-5 text-[14px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Queue
          </Link>
        </div>
      </div>
    );
  }

  const canApprove =
    analysis.namedItemCount > 0 && analysis.unresolvedAllergies === 0;

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      {/* Top Bar */}
      <header className="border-b border-[var(--border-soft)] bg-[var(--canvas)]">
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

          <div className="flex items-center gap-3">
            <span className="font-data hidden text-[13px] text-[var(--text-muted)] md:inline">
              {patient.contact}
            </span>
            <StatusBadge status={patient.status} />
          </div>
        </div>
      </header>

      {/* 40/60 Split-Screen Consultation Layout */}
      <main className="mx-auto max-w-[1280px] px-6 py-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[2fr_3fr]">
          {/* LEFT PANEL (40%): Patient Context in --canvas-deep (#e4e4d0) */}
          <aside
            aria-label="Patient clinical context"
            className="clinical-scroll rounded-[16px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] text-[var(--ink)] lg:sticky lg:top-6 lg:max-h-[calc(100vh-112px)] lg:overflow-y-auto"
          >
            {/* 1. Sticky Identity Header */}
            <div className="sticky top-0 z-10 flex items-center gap-4 border-b border-[var(--border-soft)] bg-[var(--canvas-deep)] px-6 py-5">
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

            <div className="space-y-4 p-6">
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
              className="rounded-[16px] border border-[var(--border-soft)] bg-[var(--fathom)] p-6 text-[var(--on-fathom)] md:p-8"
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

                <button
                  type="button"
                  onClick={startSimulatedDictation}
                  className="btn-transition inline-flex items-center gap-2 rounded-[12px] border border-[var(--on-fathom)]/35 bg-transparent px-4 py-2.5 text-[13px] font-medium text-[var(--on-fathom)] hover:bg-[var(--on-fathom)]/10"
                >
                  <Sparkles className="h-4 w-4 text-[var(--glow)]" aria-hidden="true" />
                  {isRecording ? 'Complete Dictation Now' : 'Simulate Dictation'}
                </button>
              </div>

              {/* Mic Control (64px) + Glow Waveform */}
              <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={startSimulatedDictation}
                  aria-pressed={isRecording}
                  aria-label={
                    isRecording
                      ? 'Stop voice dictation recording'
                      : 'Start voice dictation recording'
                  }
                  className={`btn-transition flex h-16 w-16 shrink-0 items-center justify-center rounded-full border ${
                    isRecording
                      ? 'border-[var(--glow)] bg-[var(--glow)] text-[var(--ink)]'
                      : 'border-[var(--on-fathom)]/40 bg-[var(--brand)] text-[var(--on-brand)] hover:bg-[var(--brand-hover)]'
                  }`}
                >
                  {isRecording ? (
                    <Square className="h-6 w-6 fill-current" aria-hidden="true" />
                  ) : (
                    <Mic className="h-7 w-7" aria-hidden="true" />
                  )}
                </button>

                <div className="flex-1">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[var(--on-fathom)]">
                      {isRecording
                        ? 'Listening & structuring medications…'
                        : transcript
                          ? 'Dictation captured into structured cards'
                          : 'Tap microphone or Simulate Dictation to dictate prescription'}
                    </span>
                    <span className="font-data text-[12px] text-[var(--glow)]">
                      {isRecording ? 'LIVE' : 'READY'}
                    </span>
                  </div>

                  {/* Animated --glow Waveform */}
                  <div
                    aria-hidden="true"
                    className="flex h-10 items-center gap-1.5 rounded-[8px] border border-[var(--on-fathom)]/15 bg-black/20 px-3"
                  >
                    {WAVEFORM_BARS.map((heightRatio, idx) => (
                      <motion.span
                        key={idx}
                        className="w-1.5 flex-1 rounded-full bg-[var(--glow)]"
                        animate={
                          isRecording
                            ? {
                                height: [
                                  `${Math.max(20, heightRatio * 28)}px`,
                                  `${Math.max(10, (1 - heightRatio) * 30)}px`,
                                  `${Math.max(18, heightRatio * 28)}px`,
                                ],
                                opacity: [0.8, 1, 0.85],
                              }
                            : {
                                height: '6px',
                                opacity: 0.4,
                              }
                        }
                        transition={
                          isRecording
                            ? {
                                duration: 0.7 + (idx % 4) * 0.15,
                                repeat: Infinity,
                                ease: 'easeInOut',
                              }
                            : { duration: 0.2 }
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Dictation Transcript Preview */}
              <div className="mt-5 rounded-[12px] border border-[var(--on-fathom)]/15 bg-black/20 p-4">
                <p className="overline-label mb-1.5 text-[var(--on-fathom)]/70">
                  Live Transcript Preview
                </p>
                <p
                  aria-live="polite"
                  className="min-h-[44px] text-[14px] leading-relaxed text-[var(--on-fathom)]"
                >
                  {transcript ? (
                    transcript
                  ) : (
                    <span className="text-[var(--on-fathom)]/65">
                      Dictated voice notes will stream here and automatically populate
                      medication cards below…
                    </span>
                  )}
                </p>
              </div>
            </section>

            {/* 2. Structured Prescription Builder */}
            <section aria-label="Structured prescription builder">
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
              className="rounded-[16px] border border-[var(--border)] bg-[var(--white)] p-6"
            >
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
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
                <ul className="mt-4 divide-y divide-[var(--border-soft)] rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] px-4">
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
                <p className="mt-3 text-[14px] text-[var(--text-muted)]">
                  Add or dictate at least one medication to enable final approval.
                </p>
              )}

              <div className="mt-5 flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
                <p className="text-[13px] text-[var(--text-muted)]">
                  {analysis.unresolvedAllergies > 0
                    ? 'Resolve or override the flagged allergy conflict above before sending.'
                    : `Confirming will send this prescription to ${patient.name} and mark their visit Done.`}
                </p>

                <button
                  type="button"
                  disabled={!canApprove}
                  onClick={handleApproveAndSend}
                  className="btn-transition inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-6 text-[15px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Approve &amp; Send to Patient
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
