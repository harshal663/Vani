// purpose: Top navigation bar displaying localized Vani Clinic brand, language switcher, and 4-step progress indicator.
import type { SessionState } from "../types/vani.ts";
import { TRANSLATIONS, type Language } from "../lib/i18n.ts";
import { toMarathiDigits } from "../lib/marathiTemplates.ts";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";

interface TopBarProps {
  state: SessionState;
  lang: Language;
  onChangeLanguage: (lang: Language) => void;
}

function getStepIndex(state: SessionState): number {
  switch (state) {
    case "consent":
      return 0;
    case "intake_chief":
    case "intake_q1":
    case "intake_q2":
    case "intake_confirm":
    case "waiting":
      return 1;
    case "care_plan":
      return 2;
    case "teachback":
    case "summary":
      return 3;
  }
}

function formatStepNumber(index: number, lang: Language): string {
  const num = index + 1;
  return lang === "mr" ? toMarathiDigits(num) : String(num);
}

export function TopBar({ state, lang, onChangeLanguage }: TopBarProps) {
  const activeIdx = getStepIndex(state);
  const t = TRANSLATIONS[lang].topBar;

  const steps = [
    { id: 1, label: `${formatStepNumber(0, lang)}. ${t.steps.consent}` },
    { id: 2, label: `${formatStepNumber(1, lang)}. ${t.steps.intake}` },
    { id: 3, label: `${formatStepNumber(2, lang)}. ${t.steps.carePlan}` },
    { id: 4, label: `${formatStepNumber(3, lang)}. ${t.steps.teachback}` },
  ] as const;

  return (
    <header className="top-bar">
      <div className="top-bar-row">
        <div className="brand-mark" aria-label={`${t.brandTitle} · Vani Clinic`}>
          <span className="brand-mr">{t.brandTitle}</span>
          <span className="brand-sep" aria-hidden="true">
            ·
          </span>
          <span className="brand-en">
            Vani <em>Clinic</em>
          </span>
        </div>

        <LanguageSwitcher lang={lang} onChange={onChangeLanguage} />
      </div>

      <nav className="stepper" aria-label={steps[activeIdx].label}>
        <div className="stepper-dots" role="list">
          {steps.map((step, idx) => {
            const isActive = idx === activeIdx;
            const isDone = idx < activeIdx;
            return (
              <span
                key={step.id}
                role="listitem"
                aria-label={step.label}
                aria-current={isActive ? "step" : undefined}
                title={step.label}
                className={`step-dot${isActive ? " is-active" : ""}${
                  isDone ? " is-done" : ""
                }`}
              />
            );
          })}
        </div>
        <span className="stepper-label">{steps[activeIdx].label}</span>
      </nav>
    </header>
  );
}
