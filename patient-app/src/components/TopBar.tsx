import type { SessionState } from "../types/vani.ts";

interface TopBarProps {
  state: SessionState;
}

const STEPS = [
  { id: 1, label: "१. संमती" },
  { id: 2, label: "२. त्रास" },
  { id: 3, label: "३. औषधे" },
  { id: 4, label: "४. तपासणी" },
] as const;

function getStepIndex(state: SessionState): number {
  switch (state) {
    case "consent":
      return 0;
    case "intake_chief":
    case "intake_q1":
    case "intake_q2":
    case "waiting":
      return 1;
    case "care_plan":
      return 2;
    case "teachback":
    case "summary":
      return 3;
  }
}

export function TopBar({ state }: TopBarProps) {
  const activeIdx = getStepIndex(state);

  return (
    <header className="top-bar">
      <div className="brand-mark" aria-label="Vani Patient वाणी">
        <span className="brand-en">
          Vani <span className="brand-en-italic">Patient</span>
        </span>
        <span className="brand-divider" aria-hidden="true" />
        <span className="brand-mr" style={{ fontSize: "17px" }}>
          वाणी
        </span>
      </div>

      <nav className="stepper" aria-label="टप्पे">
        <div className="stepper-dots" role="list">
          {STEPS.map((step, idx) => {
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
        <span
          className="stepper-label"
          style={{
            padding: "3px 10px",
            borderRadius: "var(--r-pill)",
            backgroundColor: "var(--white)",
            border: "1px solid var(--border-soft)",
          }}
        >
          {STEPS[activeIdx].label}
        </span>
      </nav>
    </header>
  );
}
