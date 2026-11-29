// purpose: Clinic passcode login page for @vani/doctor using VaniApiClient.clinicLogin.
'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useQueue } from '@/context/QueueContext';
import {
  clearDoctorAuth,
  getStoredDoctorAuth,
  isVaniApiError,
  loginClinic,
  type StoredDoctorAuth,
} from '@/lib/backendTransport';

export default function ClinicLoginPage() {
  const router = useRouter();
  const { refreshSync, showToast } = useQueue();

  const [clinicId, setClinicId] = useState('clinic_demo_pune');
  const [passcode, setPasscode] = useState('vani-demo-2026');
  const [doctorId, setDoctorId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentAuth, setCurrentAuth] = useState<StoredDoctorAuth | null>(null);

  useEffect(() => {
    setCurrentAuth(getStoredDoctorAuth());
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!passcode.trim()) {
      setError('Clinic passcode is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const auth = await loginClinic({
        clinicId,
        passcode,
        doctorId: doctorId.trim() || undefined,
      });
      setCurrentAuth({
        token: auth.token,
        clinicId: auth.clinicId,
        doctorId: auth.doctorId,
        displayName: auth.displayName,
        expiresAt: auth.expiresAt,
      });
      showToast(`Signed in as ${auth.displayName} (${auth.clinicId}).`);
      await refreshSync();
      router.push('/');
    } catch (err) {
      if (isVaniApiError(err)) {
        setError(err.detail);
      } else {
        setError(
          'Unable to reach Worker API. You can continue using the local offline queue.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = () => {
    clearDoctorAuth();
    setCurrentAuth(null);
    showToast('Signed out of clinic session.');
  };

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <header className="border-b border-[var(--border-soft)] bg-[var(--canvas)]">
        <div className="mx-auto flex min-h-[64px] max-w-[1280px] items-center justify-between gap-3 px-6 py-2">
          <Link
            href="/"
            className="btn-transition inline-flex items-center gap-2 rounded-[12px] border border-[var(--border)] bg-transparent px-3.5 py-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]/60"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Queue
          </Link>
          <span className="font-display text-[22px] text-[var(--ink-darkest)]">
            Vani <span className="italic">Clinic</span>
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-6 py-12">
        <div className="rounded-[16px] border border-[var(--border)] bg-[var(--white)] p-6 sm:p-8">
          <p className="overline-label text-[var(--text-muted)]">
            Clinic Authentication
          </p>
          <h1 className="heading-h2 mt-1">
            Doctor <span className="italic">Sign In</span>
          </h1>
          <p className="mt-2 text-[14px] text-[var(--text-muted)]">
            Authenticate with your clinic passcode to sync live patient sessions,
            lock prescriptions, and view dashboard metrics.
          </p>

          {currentAuth && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-3.5 py-2.5 text-[13px] text-[var(--success)]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Active: <strong>{currentAuth.displayName}</strong> ({currentAuth.clinicId})
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-soft)] bg-[var(--white)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--canvas)]"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-[10px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="login-clinic-id"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Clinic ID
              </label>
              <input
                id="login-clinic-id"
                data-testid="login-clinic-id"
                type="text"
                value={clinicId}
                onChange={(e) => setClinicId(e.target.value)}
                required
                className="h-11 w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 text-[14px] text-[var(--ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="login-passcode"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Clinic Passcode
              </label>
              <input
                id="login-passcode"
                data-testid="login-passcode"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                className="h-11 w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 text-[14px] text-[var(--ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="login-doctor-id"
                className="mb-1.5 block text-[13px] font-medium text-[var(--ink)]"
              >
                Doctor ID (optional)
              </label>
              <input
                id="login-doctor-id"
                type="text"
                value={doctorId}
                onChange={(e) => setDoctorId(e.target.value)}
                placeholder="doc_demo_1"
                className="h-11 w-full rounded-[8px] border border-[var(--border)] bg-[var(--white)] px-3 text-[14px] text-[var(--ink)] placeholder:text-[var(--text-soft)]"
              />
            </div>

            <button
              type="submit"
              data-testid="login-submit"
              disabled={submitting}
              className="btn-transition inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-5 text-[14px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Signing in…' : 'Sign In to Clinic'}
            </button>
          </form>

          <div className="mt-5 border-t border-[var(--border-soft)] pt-4 text-center">
            <Link
              href="/"
              className="text-[13px] font-medium text-[var(--text-muted)] underline underline-offset-2 hover:text-[var(--ink)]"
            >
              Continue with local offline queue
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
