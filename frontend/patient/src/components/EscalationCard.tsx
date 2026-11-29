// purpose: Pharmacist/doctor escalation card shown when one or more medicines need follow-up.
'use client';

import { AlertTriangle, Phone, Share2 } from 'lucide-react';

export interface MissedMedicineItem {
  medicineName: string;
  attempts: number;
  lastAnswer?: string;
}

export interface EscalationCardProps {
  missedMedicines: MissedMedicineItem[];
  badgeLabel: string;
  title: string;
  body: string;
  callClinicLabel: string;
  shareWhatsAppLabel: string;
  clinicPhone?: string;
  whatsappUrl: string;
  testId?: string;
}

function buildTelHref(clinicPhone?: string): string {
  if (!clinicPhone) return 'tel:';
  const trimmed = clinicPhone.trim();
  if (trimmed.toLowerCase().startsWith('tel:')) {
    return trimmed;
  }
  const normalized = trimmed.replace(/[^\d+]/g, '');
  return `tel:${normalized}`;
}

export function EscalationCard({
  missedMedicines,
  badgeLabel,
  title,
  body,
  callClinicLabel,
  shareWhatsAppLabel,
  clinicPhone,
  whatsappUrl,
  testId = 'teachback-escalation-card',
}: EscalationCardProps) {
  const telHref = buildTelHref(clinicPhone);

  return (
    <section
      aria-label={title}
      data-testid={testId}
      style={{
        backgroundColor: 'var(--white)',
        border: '1.5px solid var(--danger)',
        borderRadius: 'var(--r-xl)',
        overflow: 'hidden',
        color: 'var(--ink)',
      }}
    >
      {/* Danger Header Banner (icon + explicit text label) */}
      <div
        role="status"
        style={{
          backgroundColor: 'var(--danger-bg)',
          color: 'var(--danger)',
          borderBottom: '1px solid var(--danger)',
          padding: '14px 20px',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          fontWeight: 700,
          fontSize: '18px',
          lineHeight: 1.4,
        }}
      >
        <AlertTriangle size={22} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>{badgeLabel}</span>
      </div>

      {/* Calm Guidance & Missed Medicines List */}
      <div
        style={{
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-4)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
          <h2
            className="section-title-mr"
            style={{
              margin: 0,
              color: 'var(--ink-darkest)',
            }}
          >
            {title}
          </h2>
          <p
            className="body-mr"
            style={{
              margin: 0,
              color: 'var(--ink)',
            }}
          >
            {body}
          </p>
        </div>

        {missedMedicines.length > 0 && (
          <ul
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {missedMedicines.map((med, idx) => (
              <li
                key={`${med.medicineName}-${idx}`}
                style={{
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--r-lg)',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  color: 'var(--ink)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      fontSize: '18px',
                      fontWeight: 700,
                      color: 'var(--ink-darkest)',
                      lineHeight: 1.4,
                    }}
                  >
                    {med.medicineName}
                  </span>
                  <span
                    style={{
                      fontSize: '14px',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    ×{med.attempts}
                  </span>
                </div>
                {med.lastAnswer && (
                  <p
                    style={{
                      margin: 0,
                      fontSize: '16px',
                      lineHeight: 1.5,
                      color: 'var(--ink)',
                    }}
                  >
                    “{med.lastAnswer}”
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* Full-width Accessible CTAs */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
          }}
        >
          <a
            href={telHref}
            className="btn btn-primary btn-full"
            style={{
              minHeight: '48px',
              borderRadius: '12px',
              backgroundColor: 'var(--brand)',
              color: 'var(--on-brand)',
              border: '1px solid var(--border)',
            }}
          >
            <Phone size={20} strokeWidth={2} aria-hidden="true" />
            <span>{callClinicLabel}</span>
          </a>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-full"
            style={{
              minHeight: '48px',
              borderRadius: '12px',
              backgroundColor: 'transparent',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
          >
            <Share2 size={20} strokeWidth={2} aria-hidden="true" />
            <span>{shareWhatsAppLabel}</span>
          </a>
        </div>
      </div>
    </section>
  );
}

export default EscalationCard;
