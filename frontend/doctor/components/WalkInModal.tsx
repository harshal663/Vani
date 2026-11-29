// purpose: Modal form for registering walk-in patients into the outpatient queue.
'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, UserPlus, X } from 'lucide-react';
import type { AllergyAlert, PatientRecord } from '@/lib/mockPatients';

export interface WalkInModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddPatient: (patient: PatientRecord) => void;
  nextQueueNumber: string;
}

const AVATAR_SWATCHES: Array<{ bg: string; tone: string }> = [
  { bg: '#e4e4d0', tone: '#1a1a1a' },
  { bg: '#f0d7ff', tone: '#1a1a1a' },
  { bg: '#fcf8d8', tone: '#5e5515' },
  { bg: '#cef5ca', tone: '#114e0b' },
];

const KNOWN_ALLERGY_KEYWORDS: Array<{ match: RegExp; keywords: string[] }> = [
  {
    match: /penicillin|amox/i,
    keywords: ['penicillin', 'amoxicillin', 'ampicillin', 'augmentin', 'amoxyclav'],
  },
  {
    match: /aspirin|salicylate/i,
    keywords: ['aspirin', 'ecosprin', 'disprin'],
  },
  {
    match: /ibuprofen|nsaid/i,
    keywords: ['ibuprofen', 'brufen', 'combiflam', 'naproxen', 'ketorolac'],
  },
  {
    match: /sulfa/i,
    keywords: ['sulfa', 'septran', 'bactrim', 'sulfamethoxazole', 'cotrimoxazole'],
  },
];

function computeInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'WI';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatTimeDisplay(time24: string): string {
  const [rawHour, rawMinute] = time24.split(':').map(Number);
  if (Number.isNaN(rawHour) || Number.isNaN(rawMinute)) return '11:45 AM';
  const period = rawHour >= 12 ? 'PM' : 'AM';
  const hour12 = rawHour % 12 === 0 ? 12 : rawHour % 12;
  return `${String(hour12).padStart(2, '0')}:${String(rawMinute).padStart(2, '0')} ${period}`;
}

function parseAllergies(raw: string): AllergyAlert[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((allergen) => {
      const known = KNOWN_ALLERGY_KEYWORDS.find((k) => k.match.test(allergen));
      const baseKeyword = allergen.toLowerCase();
      const conflictKeywords = known
        ? Array.from(new Set([baseKeyword, ...known.keywords]))
        : [baseKeyword];

      return {
        allergen,
        reaction: 'Documented at walk-in registration',
        conflictKeywords,
      };
    });
}

export function WalkInModal({
  isOpen,
  onClose,
  onAddPatient,
  nextQueueNumber,
}: WalkInModalProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<'Female' | 'Male' | 'Other'>('Female');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [slotGroup, setSlotGroup] = useState<'morning' | 'afternoon'>('morning');
  const [appointmentTime, setAppointmentTime] = useState('11:45');
  const [allergiesText, setAllergiesText] = useState('');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    setError(null);
    const frame = requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const resetForm = () => {
    setName('');
    setAge('');
    setGender('Female');
    setPhone('');
    setLocation('');
    setSlotGroup('morning');
    setAppointmentTime('11:45');
    setAllergiesText('');
    setChiefComplaint('');
    setError(null);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSlotChange = (nextSlot: 'morning' | 'afternoon') => {
    setSlotGroup(nextSlot);
    if (nextSlot === 'morning' && appointmentTime >= '12:00') {
      setAppointmentTime('11:45');
    } else if (nextSlot === 'afternoon' && appointmentTime < '12:00') {
      setAppointmentTime('15:00');
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();

    if (!trimmedName || !trimmedPhone) {
      setError('Full Name and Phone Number are required to register a walk-in.');
      if (!trimmedName) {
        nameInputRef.current?.focus();
      }
      return;
    }

    const parsedAge = Number.parseInt(age, 10);
    const safeAge =
      Number.isNaN(parsedAge) || parsedAge < 1
        ? 34
        : Math.min(parsedAge, 120);

    const swatchIndex = Number.parseInt(nextQueueNumber, 10) || 0;
    const swatch = AVATAR_SWATCHES[swatchIndex % AVATAR_SWATCHES.length];
    const complaintSummary =
      chiefComplaint.trim() || 'Walk-in outpatient consultation.';

    const newPatient: PatientRecord = {
      id: `walkin-${Date.now()}`,
      queueNumber: nextQueueNumber,
      name: trimmedName,
      age: safeAge,
      gender,
      location: location.trim() || 'Pune (Walk-in)',
      contact: trimmedPhone,
      appointmentTime,
      appointmentDisplay: formatTimeDisplay(appointmentTime),
      slotGroup,
      status: 'waiting',
      avatarBg: swatch.bg,
      avatarTone: swatch.tone,
      avatarInitials: computeInitials(trimmedName),
      allergies: parseAllergies(allergiesText),
      chronicConditions: [],
      chiefComplaint: {
        summary: complaintSummary,
        vitals: {
          bp: '122/78 mmHg',
          pulse: '76 bpm',
          temp: '98.6 °F',
          spo2: '98%',
        },
        onset: 'Today (Walk-in)',
      },
      lastVisit: {
        date: 'Walk-in Registration',
        diagnosis: 'New Same-Day Consultation',
        notes: 'Registered at reception desk for immediate clinical review.',
      },
      previousPrescription: [],
      dictationDemo: {
        transcript:
          'Prescribe Paracetamol 500 mg twice daily after meals for 3 days as needed for fever or body ache, and advise adequate hydration.',
        items: [
          {
            medicineName: 'Paracetamol',
            dosage: '500 mg',
            frequency: '1-0-1',
            duration: '3 days',
            specialNotes: 'Take after meals; maintain hydration',
          },
        ],
      },
    };

    onAddPatient(newPatient);
    resetForm();
    onClose();
  };

  const inputClass =
    'h-11 w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-muted)] btn-transition focus:border-[#2d62ff] focus:outline-none focus:ring-2 focus:ring-[#2d62ff]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(17,17,10,0.50)] p-4"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="walkin-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[16px] border border-[var(--border)] bg-[var(--canvas)] p-6 shadow-[0_12px_24px_8px_rgba(26,26,15,0.10),0_4px_8px_2px_rgba(26,26,15,0.05)] sm:p-7"
      >
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-[var(--border-soft)] pb-4">
          <div>
            <p className="overline-label text-[var(--text-muted)]">
              Queue #{nextQueueNumber} · Walk-in Intake
            </p>
            <h2
              id="walkin-modal-title"
              className="heading-h3 mt-1 text-[var(--ink-darkest)]"
            >
              Register Walk-in Patient
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close walk-in modal"
            className="btn-transition flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-soft)] bg-[var(--white)] text-[var(--ink)] hover:border-[var(--border)]"
          >
            <X className="h-4 w-4" aria-hidden={true} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2.5 rounded-[10px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden={true} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor="walkin-name"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Full Name <span className="text-[var(--danger)]">*</span>
              </label>
              <input
                ref={nameInputRef}
                id="walkin-name"
                type="text"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. Rohan Deshpande"
                aria-invalid={Boolean(error && !name.trim())}
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="walkin-age"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Age
              </label>
              <input
                id="walkin-age"
                type="number"
                min={1}
                max={120}
                value={age}
                onChange={(e) => setAge(e.target.value)}
                placeholder="e.g. 38"
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="walkin-gender"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Gender
              </label>
              <select
                id="walkin-gender"
                value={gender}
                onChange={(e) =>
                  setGender(e.target.value as 'Female' | 'Male' | 'Other')
                }
                className={inputClass}
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="walkin-phone"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Phone <span className="text-[var(--danger)]">*</span>
              </label>
              <input
                id="walkin-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="+91 98230 00000"
                aria-invalid={Boolean(error && !phone.trim())}
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="walkin-location"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Location
              </label>
              <input
                id="walkin-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Kothrud, Pune"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]">
                Time Slot
              </span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_160px]">
                <div
                  role="group"
                  aria-label="Session slot"
                  className="grid h-11 grid-cols-2 gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--white)] p-1"
                >
                  <button
                    type="button"
                    aria-pressed={slotGroup === 'morning'}
                    onClick={() => handleSlotChange('morning')}
                    className={`btn-transition rounded-[6px] text-[13px] font-medium ${
                      slotGroup === 'morning'
                        ? 'bg-[var(--canvas-deep)] text-[var(--ink)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Morning
                  </button>
                  <button
                    type="button"
                    aria-pressed={slotGroup === 'afternoon'}
                    onClick={() => handleSlotChange('afternoon')}
                    className={`btn-transition rounded-[6px] text-[13px] font-medium ${
                      slotGroup === 'afternoon'
                        ? 'bg-[var(--canvas-deep)] text-[var(--ink)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    Afternoon
                  </button>
                </div>

                <input
                  id="walkin-time"
                  type="time"
                  aria-label="Appointment time"
                  value={appointmentTime}
                  onChange={(e) => {
                    const nextTime = e.target.value;
                    setAppointmentTime(nextTime);
                    if (nextTime) {
                      setSlotGroup(nextTime < '12:00' ? 'morning' : 'afternoon');
                    }
                  }}
                  className={`font-data ${inputClass}`}
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="walkin-allergies"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Allergies (comma-separated)
              </label>
              <input
                id="walkin-allergies"
                type="text"
                value={allergiesText}
                onChange={(e) => setAllergiesText(e.target.value)}
                placeholder="e.g. Penicillin, Ibuprofen (leave blank if none)"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="walkin-complaint"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Chief Complaint
              </label>
              <textarea
                id="walkin-complaint"
                rows={2}
                value={chiefComplaint}
                onChange={(e) => setChiefComplaint(e.target.value)}
                placeholder="Brief presenting symptoms and duration..."
                className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 py-2.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-muted)] btn-transition focus:border-[#2d62ff] focus:outline-none focus:ring-2 focus:ring-[#2d62ff]"
              />
            </div>
          </div>

          <div className="mt-2 flex items-center justify-end gap-3 border-t border-[var(--border-soft)] pt-4">
            <button
              type="button"
              onClick={handleClose}
              className="btn-transition h-11 rounded-[12px] border border-[var(--border)] bg-[var(--white)] px-4 text-[14px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="walkin-submit-btn"
              className="btn-transition inline-flex h-11 items-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-5 text-[14px] font-medium text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
            >
              <UserPlus className="h-4 w-4 shrink-0" aria-hidden={true} />
              <span>Add to Queue</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
