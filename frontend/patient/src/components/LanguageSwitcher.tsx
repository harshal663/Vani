// purpose: Patient language switcher supporting mr-IN, hi-IN, and en-IN locales.
'use client';

import type { LangCode } from '@vani/schema';
import { fromLangCode, toLangCode, type Language } from '../lib/i18n.ts';

export type PatientLanguage = Language;

export interface LanguageSwitcherProps {
  lang: PatientLanguage | LangCode;
  onChange: (lang: PatientLanguage) => void;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: PatientLanguage;
  bcp47: LangCode;
  label: string;
}> = [
  { code: 'mr', bcp47: 'mr-IN', label: 'मराठी' },
  { code: 'hi', bcp47: 'hi-IN', label: 'हिन्दी' },
  { code: 'en', bcp47: 'en-IN', label: 'EN' },
];

export function LanguageSwitcher({ lang, onChange }: LanguageSwitcherProps) {
  const activeLang = fromLangCode(lang);
  const activeCode = toLangCode(activeLang);

  return (
    <div
      role="group"
      aria-label="Language"
      data-testid="language-switcher"
      data-active-lang={activeCode}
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
        const isActive = activeLang === option.code;
        return (
          <button
            key={option.code}
            type="button"
            lang={option.bcp47}
            data-lang={option.bcp47}
            data-testid={`lang-${option.bcp47}`}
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
