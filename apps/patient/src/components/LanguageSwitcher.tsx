'use client';

export type PatientLanguage = 'mr' | 'hi' | 'en';

export interface LanguageSwitcherProps {
  lang: PatientLanguage;
  onChange: (lang: PatientLanguage) => void;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: PatientLanguage;
  label: string;
}> = [
  { code: 'mr', label: 'मराठी' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'en', label: 'EN' },
];

export function LanguageSwitcher({ lang, onChange }: LanguageSwitcherProps) {
  return (
    <div
      role="group"
      aria-label="Language"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        padding: '3px',
        borderRadius: 'var(--r-pill)',
        backgroundColor: 'var(--canvas-deep)',
        border: '1px solid var(--border-soft)',
        flexShrink: 0,
      }}
    >
      {LANGUAGE_OPTIONS.map((option) => {
        const isActive = lang === option.code;
        return (
          <button
            key={option.code}
            type="button"
            lang={option.code}
            aria-pressed={isActive}
            onClick={() => onChange(option.code)}
            style={{
              minHeight: '44px',
              minWidth: '44px',
              padding: '0 12px',
              borderRadius: 'var(--r-pill)',
              border: isActive
                ? '1px solid var(--border)'
                : '1px solid transparent',
              backgroundColor: isActive ? 'var(--white)' : 'transparent',
              color: 'var(--ink)',
              boxShadow: isActive ? 'var(--shadow-1)' : 'none',
              fontFamily:
                option.code === 'en'
                  ? 'var(--font-body)'
                  : 'var(--font-marathi), var(--font-body)',
              fontSize: '14px',
              fontWeight: isActive ? 700 : 600,
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition:
                'background-color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease)',
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export default LanguageSwitcher;
