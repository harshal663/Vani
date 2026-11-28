'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, UserX } from 'lucide-react';

export function PatientNotFound() {
  return (
    <main className="flex min-h-[75vh] items-center justify-center bg-[var(--canvas)] px-6 py-16">
      <div className="w-full max-w-lg rounded-[16px] border border-[var(--border)] bg-[var(--white)] p-8 text-center shadow-[var(--shadow-2)] sm:p-10">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full border border-[var(--border-soft)] bg-[var(--canvas-deep)] text-[var(--ink)]">
          <UserX className="h-6 w-6" aria-hidden={true} />
        </div>

        <p className="overline-label mb-2 text-[var(--text-muted)]">
          Chart Unavailable
        </p>

        <h1 className="heading-h2 mb-3 text-[var(--ink-darkest)]">
          Patient Record Not Found
        </h1>

        <p className="mb-8 text-[15px] leading-relaxed text-[var(--text-muted)]">
          We could not locate a consultation record matching this link. The
          patient may have been cleared from today&apos;s session or the URL may
          be incorrect.
        </p>

        <Link
          href="/"
          className="btn-transition inline-flex h-12 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-6 text-[15px] font-medium text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden={true} />
          <span>Return to Patient Queue</span>
        </Link>
      </div>
    </main>
  );
}
