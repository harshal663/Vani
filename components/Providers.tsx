'use client';

import React from 'react';
import { MotionConfig } from 'framer-motion';
import { CheckCircle2, X } from 'lucide-react';
import { QueueProvider, useQueue } from '@/context/QueueContext';

function GlobalToast() {
  const { toastMessage, dismissToast } = useQueue();

  if (!toastMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 right-6 z-50 flex max-w-md items-center gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--success-bg)] px-4 py-3 text-[var(--success)] shadow-[0_4px_12px_2px_rgba(26,26,15,0.08)]"
    >
      <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="text-[14px] font-medium leading-snug">{toastMessage}</p>
      <button
        type="button"
        onClick={dismissToast}
        aria-label="Dismiss notification"
        className="btn-transition ml-1 rounded-[8px] p-1 hover:bg-[var(--canvas)]/60"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <QueueProvider>
        {children}
        <GlobalToast />
      </QueueProvider>
    </MotionConfig>
  );
}
