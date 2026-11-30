// purpose: Doctor outpatient queue page with live intake confirmation badges and walk-in registration.
// data-testid hooks: patient-queue (main queue container), patient-row-<id> (pending patient row),
//   patient-confirming-badge (live "patient is confirming" pill rendered via PatientConfirmingBadge).
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from 'framer-motion';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  RotateCcw,
  SearchX,
  Sparkles,
} from 'lucide-react';
import { useQueue } from '@/context/QueueContext';
import { PatientRecord } from '@/lib/mockPatients';
import { sortQueuePatients } from '@/lib/queueSync';
import { getMappedBackendSession } from '@/lib/backendTransport';
import { FollowUpBadge, PatientConfirmingBadge, StatusBadge } from '@/components/StatusBadge';
import { PatientAvatar } from '@/components/PatientAvatar';
import { SyncBanner } from '@/components/SyncBanner';
import { QueueFilter, QueueToolbar } from '@/components/QueueToolbar';
import { WalkInModal } from '@/components/WalkInModal';
import { QueueSkeleton } from '@/components/QueueSkeleton';

const REORDER_TRANSITION = {
  duration: 0.32,
  ease: [0.2, 0, 0, 1] as const,
};

export default function PatientQueueDashboard() {
  const router = useRouter();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const {
    patients,
    teachbackStatusById,
    intakeStatusById,
    clinicalBriefById,
    backendConnected,
    syncError,
    isHydrated,
    updatePatientStatus,
    addWalkInPatient,
    refreshSync,
    showToast,
  } = useQueue();

  // Tracks rows in their 1.5-second "Marked Done + Undo" confirmation grace period
  const [confirmingIds, setConfirmingIds] = useState<Record<string, boolean>>({});
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [completedOpen, setCompletedOpen] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeFilter, setActiveFilter] = useState<QueueFilter>('all');
  const [walkInOpen, setWalkInOpen] = useState<boolean>(false);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const sortedPatients = useMemo(() => sortQueuePatients(patients), [patients]);

  const filterCounts = useMemo<Record<QueueFilter, number>>(() => {
    let waiting = 0;
    let inConsult = 0;
    let done = 0;
    let needsFollowUp = 0;

    for (const patient of sortedPatients) {
      if (patient.status === 'waiting') waiting += 1;
      else if (patient.status === 'in_consult') inConsult += 1;
      else if (patient.status === 'done') done += 1;

      if (teachbackStatusById[patient.id]?.status === 'needs_followup') {
        needsFollowUp += 1;
      }
    }

    return {
      all: sortedPatients.length,
      waiting,
      in_consult: inConsult,
      done,
      needs_followup: needsFollowUp,
    };
  }, [sortedPatients, teachbackStatusById]);

  const filteredPatients = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    const compactQuery = normalizedQuery.replace(/\s+/g, '');

    return sortedPatients.filter((patient) => {
      if (activeFilter === 'waiting' && patient.status !== 'waiting') {
        return false;
      }
      if (activeFilter === 'in_consult' && patient.status !== 'in_consult') {
        return false;
      }
      if (activeFilter === 'done' && patient.status !== 'done') {
        return false;
      }
      if (
        activeFilter === 'needs_followup' &&
        teachbackStatusById[patient.id]?.status !== 'needs_followup'
      ) {
        return false;
      }

      if (!normalizedQuery) return true;

      const nameMatch = patient.name.toLowerCase().includes(normalizedQuery);
      const phoneMatch =
        patient.contact.toLowerCase().includes(normalizedQuery) ||
        patient.contact.replace(/\s+/g, '').toLowerCase().includes(compactQuery);

      return nameMatch || phoneMatch;
    });
  }, [sortedPatients, searchQuery, activeFilter, teachbackStatusById]);

  const allPendingCount = useMemo(
    () => sortedPatients.filter((p) => p.status !== 'done').length,
    [sortedPatients]
  );

  const allCompletedCount = useMemo(
    () => sortedPatients.filter((p) => p.status === 'done').length,
    [sortedPatients]
  );

  const pendingPatients = useMemo(
    () => filteredPatients.filter((p) => p.status !== 'done'),
    [filteredPatients]
  );

  const completedPatients = useMemo(
    () => filteredPatients.filter((p) => p.status === 'done'),
    [filteredPatients]
  );

  const morningPending = useMemo(
    () => pendingPatients.filter((p) => p.slotGroup === 'morning'),
    [pendingPatients]
  );

  const afternoonPending = useMemo(
    () => pendingPatients.filter((p) => p.slotGroup === 'afternoon'),
    [pendingPatients]
  );

  const isFilteredView =
    searchQuery.trim().length > 0 || activeFilter !== 'all';
  const nextQueueNumber = String(patients.length + 1).padStart(2, '0');

  const handleClearFilters = () => {
    setSearchQuery('');
    setActiveFilter('all');
  };

  const handleMarkDone = (patientId: string) => {
    if (confirmingIds[patientId]) return;

    setConfirmingIds((prev) => ({ ...prev, [patientId]: true }));

    const timer = setTimeout(() => {
      updatePatientStatus(patientId, 'done');
      setConfirmingIds((prev) => {
        const next = { ...prev };
        delete next[patientId];
        return next;
      });
      delete timersRef.current[patientId];
    }, 1500);

    timersRef.current[patientId] = timer;
  };

  const handleUndoPendingConfirm = (patientId: string) => {
    const timer = timersRef.current[patientId];
    if (timer) {
      clearTimeout(timer);
      delete timersRef.current[patientId];
    }
    setConfirmingIds((prev) => {
      const next = { ...prev };
      delete next[patientId];
      return next;
    });
  };

  const handleReopenPatient = (patientId: string) => {
    updatePatientStatus(patientId, 'waiting');
  };

  const renderPendingRow = (patient: PatientRecord) => {
    const isConfirming = Boolean(confirmingIds[patient.id]);
    const needsFollowUp =
      teachbackStatusById[patient.id]?.status === 'needs_followup';
    const intakeStatus = intakeStatusById[patient.id];
    const liveBrief = clinicalBriefById[patient.id];
    const effectiveSummary =
      liveBrief?.briefEn?.trim() ||
      liveBrief?.cleanMr?.trim() ||
      liveBrief?.transcriptMr?.trim() ||
      patient.chiefComplaint.summary;
    const effectiveBadge = liveBrief?.badge ?? patient.intakeBadge ?? null;
    const effectiveUrgentCount = Math.max(
      patient.urgentFlagCount ?? 0,
      liveBrief?.urgentFlags?.length ?? 0
    );
    const mappedSession = getMappedBackendSession(patient.id);
    const isPatientConfirming =
      intakeStatus?.state === 'awaiting_confirm' ||
      intakeStatus?.state === 'refined' ||
      Boolean(
        intakeStatus?.message &&
          intakeStatus.message.toLowerCase().includes('confirming')
      );

    return (
      <motion.div
        key={patient.id}
        data-testid={`patient-row-${patient.id}`}
        layout={prefersReducedMotion ? false : 'position'}
        layoutId={prefersReducedMotion ? undefined : `patient-row-${patient.id}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.15 }
            : { layout: REORDER_TRANSITION, opacity: { duration: 0.2 } }
        }
        className={`row-elevation-hover group relative grid grid-cols-1 items-center gap-3 rounded-[12px] border bg-[var(--white)] px-4 py-3.5 transition-shadow duration-200 md:grid-cols-[76px_minmax(180px,1.4fr)_155px_120px_minmax(260px,1.35fr)] md:gap-4 ${
          isConfirming
            ? 'border-[var(--success)]/40 bg-[var(--success-bg)]/45'
            : 'border-[var(--border-soft)] hover:border-[var(--border)]'
        }`}
      >
        {/* 1. Queue # */}
        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--text-muted)] md:hidden">
            Queue
          </span>
          <Link
            href={`/patient/${patient.id}`}
            className="font-data inline-flex items-center rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas)] px-2 py-1 text-[13px] font-medium text-[var(--ink)]"
          >
            #{patient.queueNumber}
          </Link>
        </div>

        {/* 2. Patient Name + Avatar + Age/Gender */}
        <Link
          href={`/patient/${patient.id}`}
          className="flex min-w-0 items-center gap-3 rounded-[8px] py-0.5 focus-visible:outline-none"
        >
          <PatientAvatar
            initials={patient.avatarInitials}
            name={patient.name}
            bg={patient.avatarBg}
            tone={patient.avatarTone}
            size="sm"
          />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-[var(--ink-darkest)] decoration-[var(--border)] underline-offset-4 group-hover:underline">
              {patient.name}
            </p>
            <p className="text-[12px] font-medium text-[var(--text-muted)]">
              {patient.age > 0 ? `${patient.age} yrs · ${patient.gender}` : `Anonymous · ${patient.location}`}
              {patient.allergies.length > 0 ? (
                <span className="ml-2 inline-flex items-center text-[var(--danger)]">
                  · Allergy noted
                </span>
              ) : null}
            </p>
            {effectiveSummary && (
              <p
                data-testid={`patient-brief-preview-${patient.id}`}
                className="mt-0.5 truncate text-[12px] text-[var(--ink)]"
              >
                {effectiveSummary}
              </p>
            )}
          </div>
        </Link>

        {/* 3. Contact */}
        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--text-muted)] md:hidden">
            Contact
          </span>
          <Link
            href={`/patient/${patient.id}`}
            tabIndex={-1}
            className="font-data text-[13px] text-[var(--ink)]"
          >
            {patient.contact}
          </Link>
        </div>

        {/* 4. Appointment Time */}
        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--text-muted)] md:hidden">
            Time
          </span>
          <Link
            href={`/patient/${patient.id}`}
            tabIndex={-1}
            className="font-data text-[13px] font-medium text-[var(--ink)]"
          >
            {patient.appointmentDisplay}
          </Link>
        </div>

        {/* 5. Status & Action */}
        <div className="flex flex-wrap items-center justify-between gap-2 md:justify-end">
          {isConfirming ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--success)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Moving to Completed…
              </span>
              <button
                type="button"
                onClick={() => handleUndoPendingConfirm(patient.id)}
                className="font-semibold underline underline-offset-2 hover:opacity-80"
              >
                Undo
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {effectiveUrgentCount > 0 && (
                  <span className="rounded-[9999px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)]">
                    {effectiveUrgentCount} urgent
                  </span>
                )}
                {effectiveBadge && (
                  <span className="rounded-[9999px] border border-[var(--border-soft)] bg-[var(--canvas)] px-2 py-0.5 text-[11px] font-medium capitalize text-[var(--ink)]">
                    {effectiveBadge}
                  </span>
                )}
                {needsFollowUp && <FollowUpBadge />}
                {isPatientConfirming && (
                  <PatientConfirmingBadge message={intakeStatus?.message} />
                )}
                <StatusBadge status={patient.status} />
              </div>
              <div className="flex items-center gap-1.5">
                {mappedSession?.patientUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(mappedSession.patientUrl);
                      showToast('Copied live patient link.');
                    }}
                    className="btn-transition rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink)] hover:border-[var(--border)]"
                  >
                    Copy Link
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleMarkDone(patient.id)}
                  className="btn-transition rounded-[12px] border border-[var(--border)] bg-[var(--canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--brand)]"
                >
                  Mark Done
                </button>
                <button
                  type="button"
                  onClick={() => router.push(`/patient/${patient.id}`)}
                  aria-label={`Open consultation for ${patient.name}`}
                  className="btn-transition inline-flex h-8 w-8 items-center justify-center rounded-[12px] border border-[var(--border-soft)] bg-transparent text-[var(--ink)] hover:border-[var(--border)] hover:bg-[var(--canvas)]"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    );
  };

  const renderCompletedRow = (patient: PatientRecord) => {
    const needsFollowUp =
      teachbackStatusById[patient.id]?.status === 'needs_followup';

    return (
      <motion.div
        key={patient.id}
        layout={prefersReducedMotion ? false : 'position'}
        layoutId={prefersReducedMotion ? undefined : `patient-row-${patient.id}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.15 }
            : { layout: REORDER_TRANSITION, opacity: { duration: 0.2 } }
        }
        className="grid grid-cols-1 items-center gap-3 rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] px-4 py-3.5 text-[var(--ink)] md:grid-cols-[76px_minmax(180px,1.4fr)_155px_120px_minmax(260px,1.35fr)] md:gap-4"
      >
        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--ink)] md:hidden">
            Queue
          </span>
          <span className="font-data inline-flex items-center rounded-[4px] border border-[var(--border-soft)] bg-[var(--canvas)] px-2 py-1 text-[13px] font-medium text-[var(--ink)]">
            #{patient.queueNumber}
          </span>
        </div>

        <Link
          href={`/patient/${patient.id}`}
          className="flex min-w-0 items-center gap-3 rounded-[8px] py-0.5 decoration-[var(--border)] underline-offset-4 hover:underline"
        >
          <PatientAvatar
            initials={patient.avatarInitials}
            name={patient.name}
            bg={patient.avatarBg}
            tone={patient.avatarTone}
            size="sm"
          />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-[var(--ink-darkest)]">
              {patient.name}
            </p>
            <p className="text-[12px] font-medium text-[var(--ink)]">
              {patient.age > 0 ? `${patient.age} yrs · ${patient.gender}` : `Anonymous · ${patient.location}`}
            </p>
            {patient.chiefComplaint.summary && (
              <p className="mt-0.5 truncate text-[12px] text-[var(--text-muted)]">
                {patient.chiefComplaint.summary}
              </p>
            )}
          </div>
        </Link>

        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--ink)] md:hidden">
            Contact
          </span>
          <span className="font-data text-[13px] text-[var(--ink)]">
            {patient.contact}
          </span>
        </div>

        <div className="flex items-center justify-between md:block">
          <span className="overline-label text-[var(--ink)] md:hidden">
            Time
          </span>
          <span className="font-data text-[13px] font-medium text-[var(--ink)]">
            {patient.appointmentDisplay}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 md:justify-end">
          <div className="flex flex-wrap items-center gap-1.5">
            {needsFollowUp && <FollowUpBadge />}
            <StatusBadge status="done" />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleReopenPatient(patient.id)}
              className="btn-transition inline-flex items-center gap-1 rounded-[12px] border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--white)]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reopen
            </button>
            <Link
              href={`/patient/${patient.id}`}
              aria-label={`View record for ${patient.name}`}
              className="btn-transition inline-flex h-8 w-8 items-center justify-center rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas)] text-[var(--ink)] hover:border-[var(--border)]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </motion.div>
    );
  };

  const showPendingSection =
    !isFilteredView ||
    activeFilter === 'waiting' ||
    activeFilter === 'in_consult' ||
    pendingPatients.length > 0;

  const showCompletedSection =
    !isFilteredView ||
    activeFilter === 'done' ||
    completedPatients.length > 0;

  const isCompletedSectionExpanded =
    isFilteredView && completedPatients.length > 0 ? true : completedOpen;

  const completedFollowUpCount = completedPatients.filter(
    (p) => teachbackStatusById[p.id]?.status === 'needs_followup'
  ).length;

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      {/* Top Bar (64px height, max-width 1280px centered) */}
      <header className="border-b border-[var(--border-soft)] bg-[var(--canvas)]">
        <div className="mx-auto flex min-h-[64px] max-w-[1280px] flex-wrap items-center justify-between gap-3 px-6 py-2">
          <div className="flex items-baseline gap-4">
            <span className="font-display text-[26px] font-normal tracking-[-0.008em] text-[var(--ink-darkest)]">
              Vani <span className="italic">Clinic</span>
            </span>
            <span className="hidden h-4 w-px bg-[var(--border-soft)] sm:inline-block" />
            <span className="text-[13px] font-medium text-[var(--text-muted)]">
              {new Date().toLocaleDateString('en-IN', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
            </span>
            {backendConnected && (
              <span
                data-testid="doctor-live-badge"
                className="font-data inline-flex items-center gap-1 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]"
              >
                ● Live Backend
              </span>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-2"
            aria-label="Queue summary counts"
          >
            <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--white)] px-3 py-1 text-[12px] font-medium text-[var(--ink)]">
              Total{' '}
              <span className="font-data font-semibold">{patients.length}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border)] bg-[var(--brand)] px-3 py-1 text-[12px] font-medium text-[var(--on-brand)]">
              Pending{' '}
              <span className="font-data font-semibold">{allPendingCount}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-3 py-1 text-[12px] font-medium text-[var(--success)]">
              Completed{' '}
              <span className="font-data font-semibold">
                {allCompletedCount}
              </span>
            </span>
            <Link
              href="/dashboard"
              className="btn-transition inline-flex items-center rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] px-3 py-1 text-[12px] font-medium text-[var(--ink)] hover:border-[var(--border)] hover:bg-[var(--canvas-deep)]"
            >
              Metrics
            </Link>
            <Link
              href="/login"
              className="btn-transition inline-flex items-center rounded-[12px] border border-[var(--border-soft)] bg-transparent px-3 py-1 text-[12px] font-medium text-[var(--ink)] hover:border-[var(--border)] hover:bg-[var(--canvas-deep)]"
            >
              Clinic Auth
            </Link>
          </div>
        </div>
      </header>

      <main data-testid="patient-queue" className="mx-auto max-w-[1280px] px-6 py-8 md:py-10">
        {syncError && (
          <div className="mb-6">
            <SyncBanner onRefresh={() => void refreshSync()} />
          </div>
        )}

        {/* Editorial Page Title */}
        <div className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="overline-label mb-2 text-[var(--text-muted)]">
              Outpatient Schedule · General Medicine
            </p>
            <h1 className="heading-h1">
              Today’s <span className="italic">Patient Queue</span>
            </h1>
          </div>
          <p className="flex items-center gap-2 text-[14px] text-[var(--text-muted)]">
            <Sparkles
              className="h-4 w-4 text-[var(--fathom)]"
              aria-hidden="true"
            />
            Select any patient row to open clinical context and voice prescribing.
          </p>
        </div>

        {/* Queue Search, Filter Pills & Walk-In Trigger */}
        <div className="mb-6">
          <QueueToolbar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            activeFilter={activeFilter}
            onFilterChange={setActiveFilter}
            counts={filterCounts}
            onOpenWalkIn={() => setWalkInOpen(true)}
          />
        </div>

        {/* Queue Table Header (Desktop) */}
        <div
          className="hidden grid-cols-[76px_minmax(180px,1.4fr)_155px_120px_minmax(260px,1.35fr)] gap-4 border-b border-[var(--border-soft)] px-4 pb-2.5 md:grid"
          aria-hidden="true"
        >
          <span className="overline-label text-[var(--text-muted)]">Queue #</span>
          <span className="overline-label text-[var(--text-muted)]">
            Patient Name
          </span>
          <span className="overline-label text-[var(--text-muted)]">Contact</span>
          <span className="overline-label text-[var(--text-muted)]">
            Appointment
          </span>
          <span className="overline-label text-right text-[var(--text-muted)]">
            Status &amp; Action
          </span>
        </div>

        {!isHydrated ? (
          <div className="mt-4">
            <QueueSkeleton />
          </div>
        ) : filteredPatients.length === 0 ? (
          <div className="mt-6 rounded-[16px] border border-[var(--border-soft)] bg-[var(--white)] px-6 py-12 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-soft)] bg-[var(--canvas)] text-[var(--ink)]">
              <SearchX className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="font-display text-[24px] font-normal text-[var(--ink-darkest)]">
              {patients.length === 0
                ? 'No backend patient sessions yet'
                : 'No matching patients found'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-[14px] text-[var(--text-muted)]">
              {patients.length === 0
                ? 'Create an anonymous patient session or wait for a patient to submit intake from the Patient PWA.'
                : 'No queue records match your current search or filter criteria. Clear filters to return to today’s full outpatient schedule.'}
            </p>
            {patients.length === 0 ? (
              <button
                type="button"
                onClick={() => setWalkInOpen(true)}
                className="btn-transition mt-5 inline-flex h-10 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-4 text-[13px] font-medium text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
              >
                + New Anonymous Patient Session
              </button>
            ) : (
              <button
                type="button"
                onClick={handleClearFilters}
                className="btn-transition mt-5 inline-flex h-10 items-center justify-center rounded-[12px] border border-[var(--border)] bg-transparent px-4 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <LayoutGroup>
            {/* Pending Queue Grouped Chronologically */}
            {showPendingSection && (
              <section aria-label="Pending appointments" className="mt-4 space-y-8">
                {/* Morning Block */}
                {(!isFilteredView || morningPending.length > 0) && (
                  <div>
                    <div className="mb-3 flex items-center gap-3">
                      <h2 className="overline-label text-[var(--text-muted)]">
                        MORNING · 09:00 – 12:00
                      </h2>
                      <div className="h-px flex-1 bg-[var(--border-soft)]" />
                      <span className="font-data text-[12px] text-[var(--text-muted)]">
                        {morningPending.length} pending
                      </span>
                    </div>

                    {morningPending.length > 0 ? (
                      <div className="space-y-2.5">
                        {morningPending.map(renderPendingRow)}
                      </div>
                    ) : (
                      <div className="rounded-[12px] border border-dashed border-[var(--border-soft)] px-4 py-4 text-[14px] text-[var(--text-muted)]">
                        All morning consultations are complete.
                      </div>
                    )}
                  </div>
                )}

                {/* Afternoon Block */}
                {(!isFilteredView || afternoonPending.length > 0) && (
                  <div>
                    <div className="mb-3 flex items-center gap-3">
                      <h2 className="overline-label text-[var(--text-muted)]">
                        AFTERNOON · 12:00 – 16:00
                      </h2>
                      <div className="h-px flex-1 bg-[var(--border-soft)]" />
                      <span className="font-data text-[12px] text-[var(--text-muted)]">
                        {afternoonPending.length} pending
                      </span>
                    </div>

                    {afternoonPending.length > 0 ? (
                      <div className="space-y-2.5">
                        {afternoonPending.map(renderPendingRow)}
                      </div>
                    ) : (
                      <div className="rounded-[12px] border border-dashed border-[var(--border-soft)] px-4 py-4 text-[14px] text-[var(--text-muted)]">
                        No pending afternoon appointments remaining.
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Collapsible Completed Today Section */}
            {showCompletedSection && (
              <section
                aria-label="Completed appointments today"
                className={`${showPendingSection ? 'mt-10 border-t border-[var(--border-soft)] pt-6' : 'mt-6'}`}
              >
                <button
                  type="button"
                  onClick={() => setCompletedOpen((prev) => !prev)}
                  aria-expanded={isCompletedSectionExpanded}
                  className="btn-transition flex w-full items-center justify-between rounded-[12px] px-2 py-2 text-left hover:bg-[var(--canvas-deep)]/50"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="font-display text-[24px] font-medium text-[var(--ink-darkest)]">
                      Completed Today
                    </h2>
                    <span className="font-data inline-flex items-center rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--success)]">
                      {completedPatients.length}
                    </span>
                    {completedFollowUpCount > 0 && <FollowUpBadge />}
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink)]">
                    {isCompletedSectionExpanded ? (
                      <>
                        Collapse
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        Expand
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </>
                    )}
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {isCompletedSectionExpanded && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: prefersReducedMotion ? 0.01 : 0.2 }}
                      className="mt-3 space-y-2.5"
                    >
                      {completedPatients.length > 0 ? (
                        completedPatients.map(renderCompletedRow)
                      ) : (
                        <div className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] px-4 py-4 text-[14px] text-[var(--ink)]">
                          No consultations completed yet today.
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </section>
            )}
          </LayoutGroup>
        )}
      </main>

      <WalkInModal
        isOpen={walkInOpen}
        onClose={() => setWalkInOpen(false)}
        onAddPatient={addWalkInPatient}
        nextQueueNumber={nextQueueNumber}
      />
    </div>
  );
}
