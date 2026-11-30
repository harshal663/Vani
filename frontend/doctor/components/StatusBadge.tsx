// purpose: Consultation queue status, follow-up, and live patient-confirming badges.
'use client';

import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Languages,
  Smartphone,
  Stethoscope,
} from 'lucide-react';
import type { TranslateStatus } from '@vani/api-client';
import { PatientStatus } from '@/lib/mockPatients';

interface StatusBadgeProps {
  status: PatientStatus;
}

const STATUS_CONFIG: Record<
  PatientStatus,
  {
    label: string;
    bg: string;
    text: string;
    border: string;
    Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  }
> = {
  waiting: {
    label: 'Waiting',
    bg: 'bg-[var(--warning-bg)]',
    text: 'text-[var(--warning)]',
    border: 'border-[var(--border-soft)]',
    Icon: Clock,
  },
  in_consult: {
    label: 'In Consult',
    bg: 'bg-[var(--brand)]',
    text: 'text-[var(--on-brand)]',
    border: 'border-[var(--border)]',
    Icon: Stethoscope,
  },
  done: {
    label: 'Done',
    bg: 'bg-[var(--success-bg)]',
    text: 'text-[var(--success)]',
    border: 'border-[var(--border-soft)]',
    Icon: CheckCircle2,
  },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const { label, bg, text, border, Icon } = STATUS_CONFIG[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[9999px] border px-3 py-1 text-[12px] font-medium leading-none whitespace-nowrap ${bg} ${text} ${border}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>{label}</span>
    </span>
  );
}

export function FollowUpBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-3 py-1 text-[12px] font-medium leading-none whitespace-nowrap text-[var(--danger)]">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>Needs Follow-up</span>
    </span>
  );
}

export function PatientConfirmingBadge({ message }: { message?: string }) {
  return (
    <span
      data-testid="patient-confirming-badge"
      className="inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--warning)]/35 bg-[var(--warning-bg)] px-3 py-1 text-[12px] font-medium leading-none whitespace-nowrap text-[var(--warning)]"
    >
      <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>{message?.trim() || 'patient is confirming'}</span>
    </span>
  );
}

const TRANSLATION_BADGE_CONFIG: Record<
  TranslateStatus,
  {
    label: string;
    defaultTestId: string;
    bg: string;
    text: string;
    border: string;
    role: 'status' | 'alert';
    Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  }
> = {
  pending: {
    label: 'English translation pending',
    defaultTestId: 'translation-pending-badge',
    bg: 'bg-[var(--canvas-deep)]/60',
    text: 'text-[var(--text-muted)]',
    border: 'border-[var(--border-soft)]',
    role: 'status',
    Icon: Clock,
  },
  ready: {
    label: 'Machine-translated',
    defaultTestId: 'translation-ready-badge',
    bg: 'bg-[var(--success-bg)]',
    text: 'text-[var(--success)]',
    border: 'border-[var(--border-soft)]',
    role: 'status',
    Icon: Languages,
  },
  unavailable_mismatch: {
    label: 'Translation mismatch warning',
    defaultTestId: 'translation-mismatch-badge',
    bg: 'bg-[var(--warning-bg)]',
    text: 'text-[var(--warning)]',
    border: 'border-[var(--warning)]/35',
    role: 'alert',
    Icon: AlertTriangle,
  },
  unavailable: {
    label: 'Translation unavailable',
    defaultTestId: 'translation-unavailable-badge',
    bg: 'bg-[var(--warning-bg)]',
    text: 'text-[var(--warning)]',
    border: 'border-[var(--warning)]/35',
    role: 'status',
    Icon: AlertCircle,
  },
};

export function TranslationStatusBadge({
  status,
  label,
  testId,
}: {
  status: TranslateStatus;
  label?: string;
  testId?: string;
}) {
  const {
    label: defaultLabel,
    defaultTestId,
    bg,
    text,
    border,
    role,
    Icon,
  } = TRANSLATION_BADGE_CONFIG[status];
  const resolvedLabel = label?.trim() || defaultLabel;

  return (
    <span
      data-testid={testId ?? defaultTestId}
      role={role}
      aria-label={resolvedLabel}
      className={`inline-flex items-center gap-1.5 rounded-[9999px] border px-2.5 py-0.5 text-[11px] font-medium leading-tight ${bg} ${text} ${border}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>{resolvedLabel}</span>
    </span>
  );
}
