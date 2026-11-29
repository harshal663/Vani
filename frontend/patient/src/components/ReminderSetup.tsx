// purpose: Post-teach-back daily dose schedule reminder setup with browser notifications and ICS export.
'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarPlus,
  CheckCircle2,
  Clock,
} from 'lucide-react';

export interface ReminderSetupProps {
  title: string;
  subtitle: string;
  scheduleHeading: string;
  enableAlertsLabel: string;
  alertsEnabledLabel: string;
  alertsDeniedLabel: string;
  alertsUnsupportedLabel: string;
  addCalendarLabel: string;
  scheduleLines: string[];
  onDownloadCalendar: () => void;
  testId?: string;
}

type AlertStatus = 'idle' | 'granted' | 'denied' | 'unsupported';

export function ReminderSetup({
  title,
  subtitle,
  scheduleHeading,
  enableAlertsLabel,
  alertsEnabledLabel,
  alertsDeniedLabel,
  alertsUnsupportedLabel,
  addCalendarLabel,
  scheduleLines,
  onDownloadCalendar,
  testId = 'teachback-reminder-setup',
}: ReminderSetupProps) {
  const [alertStatus, setAlertStatus] = useState<AlertStatus>('idle');

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      typeof Notification.requestPermission !== 'function'
    ) {
      setAlertStatus('unsupported');
      return;
    }

    if (Notification.permission === 'granted') {
      setAlertStatus('granted');
    } else if (Notification.permission === 'denied') {
      setAlertStatus('denied');
    }
  }, []);

  async function handleRequestAlerts() {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      typeof Notification.requestPermission !== 'function'
    ) {
      setAlertStatus('unsupported');
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setAlertStatus('granted');
      } else if (permission === 'denied') {
        setAlertStatus('denied');
      } else {
        setAlertStatus('idle');
      }
    } catch {
      setAlertStatus('denied');
    }
  }

  return (
    <section
      aria-label={title}
      data-testid={testId}
      style={{
        backgroundColor: 'var(--white)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--r-xl)',
        overflow: 'hidden',
        color: 'var(--ink)',
      }}
    >
      {/* Confirmation Banner (--success-bg + --success + CheckCircle2) */}
      <div
        className="semantic-success"
        style={{
          backgroundColor: 'var(--success-bg)',
          color: 'var(--success)',
          borderBottom: '1px solid var(--success)',
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 'var(--s-3)',
        }}
      >
        <CheckCircle2
          size={24}
          strokeWidth={2}
          aria-hidden="true"
          style={{ flexShrink: 0, marginTop: '2px' }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h2
            style={{
              margin: 0,
              fontSize: '20px',
              fontWeight: 700,
              lineHeight: 1.4,
              color: 'var(--success)',
            }}
          >
            {title}
          </h2>
          <p
            style={{
              margin: 0,
              fontSize: '16px',
              fontWeight: 500,
              lineHeight: 1.5,
              color: 'var(--success)',
            }}
          >
            {subtitle}
          </p>
        </div>
      </div>

      {/* Daily Scheduled Dose Times & Actions */}
      <div
        style={{
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-4)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          <h3
            style={{
              margin: 0,
              fontSize: '18px',
              fontWeight: 700,
              lineHeight: 1.4,
              color: 'var(--ink-darkest)',
            }}
          >
            {scheduleHeading}
          </h3>

          {scheduleLines.length > 0 && (
            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              {scheduleLines.map((line, index) => (
                <li
                  key={`${line}-${index}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 14px',
                    borderRadius: 'var(--r-lg)',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--border-soft)',
                    fontSize: '17px',
                    fontWeight: 600,
                    lineHeight: 1.45,
                    color: 'var(--ink)',
                  }}
                >
                  <Clock
                    size={18}
                    strokeWidth={2}
                    aria-hidden="true"
                    style={{ flexShrink: 0, color: 'var(--ink)' }}
                  />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Status Feedback Banner */}
        {alertStatus !== 'idle' && (
          <div
            role="status"
            aria-live="polite"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px 14px',
              borderRadius: 'var(--r-lg)',
              border: '1.5px solid currentColor',
              backgroundColor:
                alertStatus === 'granted'
                  ? 'var(--success-bg)'
                  : 'var(--warning-bg)',
              color:
                alertStatus === 'granted' ? 'var(--success)' : 'var(--warning)',
              fontSize: '16px',
              fontWeight: 600,
              lineHeight: 1.45,
            }}
          >
            {alertStatus === 'granted' ? (
              <CheckCircle2 size={20} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : (
              <AlertTriangle size={20} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
            )}
            <span>
              {alertStatus === 'granted'
                ? alertsEnabledLabel
                : alertStatus === 'denied'
                  ? alertsDeniedLabel
                  : alertsUnsupportedLabel}
            </span>
          </div>
        )}

        {/* Two Accessible Action Buttons */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
          }}
        >
          <button
            type="button"
            className="btn btn-ghost btn-full"
            onClick={handleRequestAlerts}
            style={{
              minHeight: '48px',
              borderRadius: '12px',
              backgroundColor: 'transparent',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
          >
            <Bell size={20} strokeWidth={2} aria-hidden="true" />
            <span>
              {alertStatus === 'granted' ? alertsEnabledLabel : enableAlertsLabel}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={onDownloadCalendar}
            style={{
              minHeight: '48px',
              borderRadius: '12px',
              backgroundColor: 'var(--brand)',
              color: 'var(--on-brand)',
              border: '1px solid var(--border)',
            }}
          >
            <CalendarPlus size={20} strokeWidth={2} aria-hidden="true" />
            <span>{addCalendarLabel}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export default ReminderSetup;
