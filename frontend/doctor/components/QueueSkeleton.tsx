'use client';

import React from 'react';

const SKELETON_ROWS = [0, 1, 2, 3, 4];

export function QueueSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading queue"
      className="flex flex-col gap-3"
    >
      <span className="sr-only">Loading queue</span>

      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          className="motion-safe:animate-pulse grid grid-cols-1 items-center gap-3 rounded-[12px] border border-[var(--border-soft)] bg-[var(--canvas-deep)] px-4 py-3.5 md:grid-cols-[76px_minmax(200px,1.5fr)_170px_140px_minmax(220px,1.2fr)] md:gap-4"
        >
          {/* Queue # */}
          <div className="h-5 w-10 rounded-[4px] bg-[var(--ink)]/12" />

          {/* Patient Avatar + Name */}
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 rounded-full bg-[var(--ink)]/12" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="h-4 w-36 rounded-[4px] bg-[var(--ink)]/14" />
              <div className="h-3 w-24 rounded-[4px] bg-[var(--ink)]/10" />
            </div>
          </div>

          {/* Appointment Time */}
          <div className="h-4 w-24 rounded-[4px] bg-[var(--ink)]/12" />

          {/* Status Pill */}
          <div className="h-6 w-24 rounded-[9999px] bg-[var(--ink)]/12" />

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-2">
            <div className="h-9 w-24 rounded-[8px] bg-[var(--ink)]/12" />
            <div className="h-9 w-28 rounded-[8px] bg-[var(--ink)]/14" />
          </div>
        </div>
      ))}
    </div>
  );
}
