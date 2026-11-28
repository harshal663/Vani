'use client';

export interface SkeletonLoaderProps {
  label?: string;
}

const SKELETON_STYLES = `
@keyframes vaniSkeletonPulse {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}

.vani-skeleton-block {
  background-color: var(--canvas-deep);
  animation: vaniSkeletonPulse 1.5s var(--ease) infinite;
}

@media (prefers-reduced-motion: reduce) {
  .vani-skeleton-block {
    animation: none !important;
    opacity: 0.85;
  }
}
`;

export function SkeletonLoader({ label }: SkeletonLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label || 'Loading'}
      style={{
        backgroundColor: 'var(--canvas)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-4)',
        width: '100%',
      }}
    >
      <style>{SKELETON_STYLES}</style>

      {label && (
        <p
          style={{
            margin: 0,
            backgroundColor: 'var(--canvas)',
            color: 'var(--ink)',
            fontSize: '18px',
            fontWeight: 600,
            lineHeight: 1.5,
          }}
        >
          {label}
        </p>
      )}

      {/* Primary Skeleton Card */}
      <div
        aria-hidden="true"
        style={{
          backgroundColor: 'var(--canvas)',
          border: '1px solid var(--border-soft)',
          borderRadius: 'var(--r-xl)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-4)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            className="vani-skeleton-block"
            style={{
              width: '48px',
              height: '48px',
              borderRadius: 'var(--r-lg)',
              flexShrink: 0,
            }}
          />
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div
              className="vani-skeleton-block"
              style={{
                height: '20px',
                width: '68%',
                borderRadius: 'var(--r-md)',
              }}
            />
            <div
              className="vani-skeleton-block"
              style={{
                height: '14px',
                width: '42%',
                borderRadius: 'var(--r-sm)',
              }}
            />
          </div>
        </div>

        {/* 3-slot strip placeholder */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '8px',
          }}
        >
          <div
            className="vani-skeleton-block"
            style={{ height: '72px', borderRadius: 'var(--r-lg)' }}
          />
          <div
            className="vani-skeleton-block"
            style={{ height: '72px', borderRadius: 'var(--r-lg)' }}
          />
          <div
            className="vani-skeleton-block"
            style={{ height: '72px', borderRadius: 'var(--r-lg)' }}
          />
        </div>

        <div
          className="vani-skeleton-block"
          style={{
            height: '18px',
            width: '90%',
            borderRadius: 'var(--r-md)',
          }}
        />
      </div>

      {/* Secondary Skeleton Card */}
      <div
        aria-hidden="true"
        style={{
          backgroundColor: 'var(--canvas)',
          border: '1px solid var(--border-soft)',
          borderRadius: 'var(--r-xl)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-3)',
        }}
      >
        <div
          className="vani-skeleton-block"
          style={{
            height: '20px',
            width: '55%',
            borderRadius: 'var(--r-md)',
          }}
        />
        <div
          className="vani-skeleton-block"
          style={{
            height: '48px',
            width: '100%',
            borderRadius: 'var(--r-lg)',
          }}
        />
      </div>
    </div>
  );
}

export default SkeletonLoader;
