'use client';

import { RefreshCw, WifiOff } from 'lucide-react';

export interface SyncBannerProps {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}

export function SyncBanner({ message, retryLabel, onRetry }: SyncBannerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        backgroundColor: 'var(--warning-bg)',
        color: 'var(--warning)',
        border: '1.5px solid var(--warning)',
        borderRadius: 'var(--r-xl)',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 'var(--s-3)',
        flexWrap: 'wrap',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          minWidth: 0,
          flex: '1 1 200px',
        }}
      >
        <WifiOff
          size={20}
          strokeWidth={2}
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        />
        <span
          style={{
            fontSize: '16px',
            fontWeight: 600,
            lineHeight: 1.45,
            color: 'var(--warning)',
          }}
        >
          {message}
        </span>
      </div>

      <button
        type="button"
        onClick={onRetry}
        style={{
          minHeight: '44px',
          padding: '8px 16px',
          borderRadius: '12px',
          backgroundColor: 'var(--canvas)',
          color: 'var(--ink)',
          border: '1px solid var(--warning)',
          fontFamily: 'var(--font-marathi), var(--font-body)',
          fontSize: '16px',
          fontWeight: 600,
          lineHeight: 1.3,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          flexShrink: 0,
        }}
      >
        <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
        <span>{retryLabel}</span>
      </button>
    </div>
  );
}

export default SyncBanner;
