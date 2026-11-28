'use client';

import React from 'react';
import { AlertTriangle, Printer, ShieldCheck } from 'lucide-react';
import type { MedicationItem, PatientRecord } from '@/lib/mockPatients';

export interface PrintableRxProps {
  patient: PatientRecord;
  items: MedicationItem[];
  followUpNote?: string;
}

export function PrintableRx({
  patient,
  items,
  followUpNote,
}: PrintableRxProps) {
  return (
    <>
      <button
        type="button"
        onClick={() => window.print()}
        className="btn-transition inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-transparent px-4 text-[14px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)] print:hidden"
      >
        <Printer className="h-4 w-4 shrink-0" aria-hidden={true} />
        <span>Print / Save PDF</span>
      </button>

      {/* Print-only prescription sheet */}
      <article className="printable-rx hidden bg-[#ffffff] p-8 text-[#111111] print:block">
        {/* Clinic Header */}
        <header className="flex items-start justify-between border-b border-[#1a1a1a] pb-4">
          <div>
            <h1 className="font-display text-[30px] leading-tight font-medium text-[#111111]">
              Vani Clinic
            </h1>
            <p className="mt-0.5 text-[12px] text-[#1a1a1a]">
              Outpatient Consultation &amp; Voice-Verified Prescription
            </p>
            <p className="text-[11px] text-[#666666]">
              Sadashiv Peth, Pune · Reg. No. MMC-2019/4182
            </p>
          </div>

          <div className="text-right text-[12px]">
            <p className="font-data font-medium text-[#111111]">
              Date: 29 Nov 2026
            </p>
            <p className="font-data mt-0.5 text-[#1a1a1a]">
              Queue #{patient.queueNumber}
            </p>
            <p className="mt-0.5 text-[#666666]">
              Slot: {patient.appointmentDisplay}
            </p>
          </div>
        </header>

        {/* Patient Demographics */}
        <section className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 border-b border-[#1a1a1a]/30 pb-4 text-[13px]">
          <div>
            <span className="text-[#666666]">Patient: </span>
            <span className="font-semibold text-[#111111]">{patient.name}</span>
          </div>
          <div>
            <span className="text-[#666666]">Age / Gender: </span>
            <span className="font-medium text-[#111111]">
              {patient.age} yrs · {patient.gender}
            </span>
          </div>
          <div>
            <span className="text-[#666666]">Contact: </span>
            <span className="font-data text-[#111111]">{patient.contact}</span>
          </div>
          <div>
            <span className="text-[#666666]">Location: </span>
            <span className="text-[#111111]">{patient.location}</span>
          </div>
          {patient.chiefComplaint.summary && (
            <div className="col-span-2 mt-1">
              <span className="text-[#666666]">Chief Complaint: </span>
              <span className="text-[#111111]">
                {patient.chiefComplaint.summary}
              </span>
            </div>
          )}
        </section>

        {/* Documented Allergies Strip */}
        <section
          aria-label="Documented allergies"
          className="mt-4 flex items-start gap-2 rounded-[6px] border border-[#1a1a1a]/40 px-3 py-2 text-[12px]"
        >
          {patient.allergies.length > 0 ? (
            <>
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[#7f1c34]"
                aria-hidden={true}
              />
              <div>
                <span className="font-semibold text-[#7f1c34]">
                  Documented Allergies:{' '}
                </span>
                <span className="text-[#111111]">
                  {patient.allergies
                    .map((a) => `${a.allergen} (${a.reaction})`)
                    .join('; ')}
                </span>
              </div>
            </>
          ) : (
            <>
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-[#114e0b]"
                aria-hidden={true}
              />
              <div>
                <span className="font-semibold text-[#114e0b]">
                  Documented Allergies:{' '}
                </span>
                <span className="text-[#111111]">
                  No known drug allergies (NKDA)
                </span>
              </div>
            </>
          )}
        </section>

        {/* Structured Medication Table */}
        <section className="mt-5">
          <h2 className="mb-2 text-[11px] font-semibold tracking-wider text-[#1a1a1a] uppercase">
            Rx — Prescribed Medications
          </h2>

          <table className="w-full border-collapse border border-[#1a1a1a]/40 text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#1a1a1a]/50 bg-[#ffffeb]">
                <th className="px-3 py-2 font-semibold text-[#111111]">
                  Medicine
                </th>
                <th className="px-3 py-2 font-semibold text-[#111111]">
                  Dosage
                </th>
                <th className="px-3 py-2 font-semibold text-[#111111]">
                  Frequency
                </th>
                <th className="px-3 py-2 font-semibold text-[#111111]">
                  Duration
                </th>
                <th className="px-3 py-2 font-semibold text-[#111111]">
                  Instructions
                </th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-3 py-4 text-center text-[#666666]"
                  >
                    No medications added to this prescription.
                  </td>
                </tr>
              ) : (
                items.map((item, idx) => (
                  <tr
                    key={item.id || `${item.medicineName}-${idx}`}
                    className="border-b border-[#1a1a1a]/25 align-top"
                  >
                    <td className="px-3 py-2 font-medium text-[#111111]">
                      {idx + 1}. {item.medicineName || '—'}
                    </td>
                    <td className="font-data px-3 py-2 text-[#111111]">
                      {item.dosage || '—'}
                    </td>
                    <td className="font-data px-3 py-2 text-[#111111]">
                      {item.frequency || '—'}
                    </td>
                    <td className="font-data px-3 py-2 text-[#111111]">
                      {item.duration || '—'}
                    </td>
                    <td className="px-3 py-2 text-[#1a1a1a]">
                      {item.specialNotes || 'As directed'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>

        {/* Follow-up Notes */}
        <section className="mt-5 border-t border-[#1a1a1a]/25 pt-3 text-[12px]">
          <h3 className="text-[11px] font-semibold tracking-wider text-[#1a1a1a] uppercase">
            Follow-up Notes
          </h3>
          <p className="mt-1 leading-relaxed text-[#111111]">
            {followUpNote?.trim()
              ? followUpNote.trim()
              : 'Review in clinic if symptoms persist or worsen. Bring current prescription on next visit.'}
          </p>
        </section>

        {/* Doctor Signature Line */}
        <footer className="mt-12 flex items-end justify-between pt-4 text-[12px]">
          <p className="text-[#666666]">
            Generated via Vani Clinical · Patient ID: {patient.id}
          </p>
          <div className="w-52 text-center">
            <div className="mb-1.5 border-b border-[#1a1a1a]" />
            <p className="font-medium text-[#111111]">Consulting Physician</p>
            <p className="text-[11px] text-[#666666]">Vani Clinic, Pune</p>
          </div>
        </footer>
      </article>
    </>
  );
}
