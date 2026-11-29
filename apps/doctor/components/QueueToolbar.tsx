// purpose: Queue search bar, status filter pills, and walk-in session trigger toolbar.
'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ListFilter,
  Search,
  Stethoscope,
  UserPlus,
  X,
} from 'lucide-react';

export type QueueFilter =
  | 'all'
  | 'waiting'
  | 'in_consult'
  | 'done'
  | 'needs_followup';

export interface QueueToolbarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  activeFilter: QueueFilter;
  onFilterChange: (filter: QueueFilter) => void;
  counts: Record<QueueFilter, number>;
  onOpenWalkIn: () => void;
}

interface FilterOption {
  key: QueueFilter;
  label: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

const FILTER_OPTIONS: FilterOption[] = [
  { key: 'all', label: 'All', Icon: ListFilter },
  { key: 'waiting', label: 'Waiting', Icon: Clock },
  { key: 'in_consult', label: 'In Consult', Icon: Stethoscope },
  { key: 'done', label: 'Done', Icon: CheckCircle2 },
  { key: 'needs_followup', label: 'Needs Follow-up', Icon: AlertTriangle },
];

export function QueueToolbar({
  searchQuery,
  onSearchChange,
  activeFilter,
  onFilterChange,
  counts,
  onOpenWalkIn,
}: QueueToolbarProps) {
  return (
    <section
      aria-label="Queue search, status filters, and walk-in registration"
      className="flex flex-col gap-3.5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Search Input */}
        <div className="relative w-full sm:max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden={true}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search patient name or phone..."
            aria-label="Search patient name or phone"
            className="h-11 w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] pr-9 pl-10 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-muted)] btn-transition focus:border-[#2d62ff] focus:outline-none focus:ring-2 focus:ring-[#2d62ff]"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--canvas-deep)] hover:text-[var(--ink)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden={true} />
            </button>
          )}
        </div>

        {/* Walk-in Patient Action */}
        <button
          type="button"
          data-testid="new-session-btn"
          onClick={onOpenWalkIn}
          className="btn-transition inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-4 text-[14px] font-medium text-[var(--on-brand)] hover:bg-[var(--brand-hover)]"
        >
          <UserPlus className="h-4 w-4 shrink-0" aria-hidden={true} />
          <span>+ Walk-in Patient</span>
        </button>
      </div>

      {/* Status Filter Pills */}
      <div
        role="group"
        aria-label="Filter queue by status"
        className="flex flex-wrap items-center gap-2"
      >
        {FILTER_OPTIONS.map(({ key, label, Icon }) => {
          const count = counts[key] ?? 0;
          const isActive = activeFilter === key;
          const isFollowUpAlert = key === 'needs_followup' && (count > 0 || isActive);

          let pillClasses =
            'bg-[var(--white)] text-[var(--ink)] border-[var(--border-soft)] hover:border-[var(--border)]';
          let badgeClasses =
            'bg-[var(--canvas)] text-[var(--ink)] border-[var(--border-soft)]';

          if (isFollowUpAlert) {
            pillClasses = isActive
              ? 'bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger)] font-semibold'
              : 'bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger)]/35 hover:border-[var(--danger)]';
            badgeClasses =
              'bg-[var(--white)] text-[var(--danger)] border-[var(--danger)]/25';
          } else if (isActive) {
            pillClasses =
              'bg-[var(--canvas-deep)] text-[var(--ink)] border-[var(--border-strong)] font-semibold';
            badgeClasses =
              'bg-[var(--white)] text-[var(--ink)] border-[var(--border-soft)]';
          }

          return (
            <button
              key={key}
              type="button"
              aria-pressed={isActive}
              onClick={() => onFilterChange(key)}
              className={`btn-transition inline-flex h-9 items-center gap-1.5 rounded-[9999px] border px-3 text-[13px] leading-none whitespace-nowrap ${pillClasses}`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
              <span>{label}</span>
              <span
                className={`font-data ml-0.5 inline-flex min-w-[20px] items-center justify-center rounded-[9999px] border px-1.5 py-0.5 text-[11px] font-medium leading-none ${badgeClasses}`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
