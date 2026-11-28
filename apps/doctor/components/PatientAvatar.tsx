'use client';

import React from 'react';

interface PatientAvatarProps {
  initials: string;
  name: string;
  bg: string;
  tone: string;
  size?: 'sm' | 'lg';
}

export function PatientAvatar({
  initials,
  name,
  bg,
  tone,
  size = 'sm',
}: PatientAvatarProps) {
  const dimensions = size === 'lg' ? 'h-14 w-14 text-[18px]' : 'h-9 w-9 text-[12px]';

  return (
    <div
      role="img"
      aria-label={`${name} avatar`}
      style={{ backgroundColor: bg, color: tone }}
      className={`relative flex shrink-0 items-center justify-center rounded-full border border-[var(--border-soft)] font-semibold tracking-tight select-none ${dimensions}`}
    >
      <span>{initials}</span>
    </div>
  );
}
