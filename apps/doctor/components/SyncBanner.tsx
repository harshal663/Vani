'use client';

import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

export interface SyncBannerProps {
  message?: string;
  onRefresh: () => void;
}

export function SyncBanner({
  message = 'Live patient intake sync is currently offline. Showing local queue state.',
  onRefresh,
}: SyncBannerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--warning)]/25 bg-[var(--warning-bg)] px-4 py-2.5 text-[var(--warning)]"
    >
      <div className="flex items-center gap-2.5 text-[13px] font-medium">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden={true} />
        <span>{message}</span>
      </div>

      <button
        type="button"
        onClick={onRefresh}
        className="btn-transition inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--warning)]/35 bg-[var(--white)] px-3 text-[12px] font-medium text-[var(--warning)] hover:bg-[var(--canvas)]"
      >
        <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
        <span>Refresh</span>
      </button>
    </div>
  );
}
