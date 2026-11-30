// purpose: Real-time clinic metrics dashboard displaying live D1 KPIs, patient intake briefs, and CSV export.
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, RefreshCw } from 'lucide-react';
import type { DashboardResponse } from '@vani/api-client';
import { buildRxSummary } from '@vani/funnel';
import { useQueue } from '@/context/QueueContext';
import {
  exportClinicDashboardCsv,
  fetchClinicDashboard,
  fetchLatestSessionRx,
  getAllLockedRxSummaries,
  isVaniApiError,
  saveLockedRxSummary,
} from '@/lib/backendTransport';

export default function ClinicDashboardPage() {
  const {
    patients,
    dashboardData,
    teachbackStatusById,
    clinicalBriefById,
    intakeStatusById,
    backendConnected,
    lastSyncedAt,
    refreshSync,
    showToast,
  } = useQueue();
  const [data, setData] = useState<DashboardResponse | null>(dashboardData);
  const [loading, setLoading] = useState(dashboardData === null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [summariesBySessionId, setSummariesBySessionId] = useState<
    Record<string, string>
  >({});

  const hydrateMissingRxSummaries = useCallback(
    async (dashboard: DashboardResponse) => {
      const stored = getAllLockedRxSummaries();
      const initialSummaries: Record<string, string> = {};
      for (const [key, item] of Object.entries(stored)) {
        initialSummaries[key] = item.summary400;
        if (item.sessionId) {
          initialSummaries[item.sessionId] = item.summary400;
        }
      }
      setSummariesBySessionId((prev) => ({ ...prev, ...initialSummaries }));

      const missingRxRows = dashboard.sessions.filter(
        (row) => row.rxVersion > 0 && !initialSummaries[row.sessionId]
      );
      if (missingRxRows.length === 0) return;

      const resolved = await Promise.all(
        missingRxRows.slice(0, 12).map(async (row) => {
          const rx = await fetchLatestSessionRx(row.sessionId);
          if (!rx) return null;
          const summary400 = rx.summary400 || buildRxSummary(rx.items).summary400;
          saveLockedRxSummary([row.sessionId], {
            sessionId: row.sessionId,
            version: rx.version,
            lockedAt: rx.lockedAt,
            summary400,
            summarySource: rx.summarySource ?? 'deterministic',
            dictationRaw: rx.dictationRaw,
          });
          return { sessionId: row.sessionId, summary400 };
        })
      );

      const updates: Record<string, string> = {};
      for (const item of resolved) {
        if (item) updates[item.sessionId] = item.summary400;
      }
      if (Object.keys(updates).length > 0) {
        setSummariesBySessionId((prev) => ({ ...prev, ...updates }));
      }
    },
    []
  );

  const loadDashboard = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetchClinicDashboard();
        setData(res);
        void hydrateMissingRxSummaries(res);
      } catch (err) {
        if (isVaniApiError(err)) {
          setError(err.detail);
        } else {
          setError('Worker API is offline. Showing local queue summary.');
        }
      } finally {
        if (!opts?.silent) {
          setLoading(false);
        }
      }
    },
    [hydrateMissingRxSummaries]
  );

  // Sync from shared QueueContext real-time backend updates immediately
  useEffect(() => {
    if (!dashboardData) return;
    setData(dashboardData);
    setLoading(false);
    setError(null);
    void hydrateMissingRxSummaries(dashboardData);
  }, [dashboardData, hydrateMissingRxSummaries]);

  useEffect(() => {
    void loadDashboard({ silent: Boolean(dashboardData) });
    const interval = setInterval(() => {
      void refreshSync();
    }, 4000);
    return () => clearInterval(interval);
  }, [dashboardData, loadDashboard, refreshSync]);

  const handleManualRefresh = async () => {
    await refreshSync();
    await loadDashboard();
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const csv = await exportClinicDashboardCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vani-dashboard-${data?.clinicId || 'clinic'}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Dashboard CSV exported.');
    } catch (err) {
      const msg = isVaniApiError(err)
        ? err.detail
        : 'Unable to export CSV while Worker API is offline.';
      showToast(msg);
    } finally {
      setExporting(false);
    }
  };

  const fallbackCompleted = patients.filter((p) => p.status === 'done').length;
  const fallbackFlagged = Object.values(teachbackStatusById).filter(
    (s) => s.status === 'needs_followup'
  ).length;

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <header className="border-b border-[var(--border-soft)] bg-[var(--canvas)]">
        <div className="mx-auto flex min-h-[64px] max-w-[1280px] flex-wrap items-center justify-between gap-3 px-6 py-2">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="btn-transition inline-flex items-center gap-2 rounded-[12px] border border-[var(--border)] bg-transparent px-3.5 py-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]/60"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Queue
            </Link>
            <span className="font-display text-[22px] text-[var(--ink-darkest)]">
              Vani <span className="italic">Metrics</span>
            </span>
            {backendConnected && (
              <span
                data-testid="dashboard-live-badge"
                className="font-data inline-flex items-center gap-1 rounded-[9999px] border border-[var(--border-soft)] bg-[var(--success-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]"
              >
                ● Real-time{lastSyncedAt ? ` · ${new Date(lastSyncedAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              className="btn-transition inline-flex items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-[var(--white)] px-3.5 py-2 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--canvas-deep)]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportCsv()}
              className="btn-transition inline-flex items-center gap-1.5 rounded-[12px] border border-[var(--border)] bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-6 py-8">
        <div className="mb-6">
          <p className="overline-label text-[var(--text-muted)]">
            {data ? `Clinic · ${data.clinicId}` : 'Outpatient Clinic Summary'}
          </p>
          <h1 className="heading-h1 mt-1">
            Teach-Back <span className="italic">Dashboard</span>
          </h1>
        </div>

        {error && (
          <div
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--warning)]/25 bg-[var(--warning-bg)] px-4 py-3 text-[13px] font-medium text-[var(--warning)]"
          >
            <span>{error}</span>
            <Link
              href="/login"
              className="underline underline-offset-2 hover:opacity-80"
            >
              Clinic Sign In
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] p-5">
            <p className="overline-label text-[var(--text-muted)]">Total Visits</p>
            <p className="font-data mt-2 text-[32px] font-medium text-[var(--ink-darkest)]">
              {loading ? '—' : data ? data.visits : patients.length}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] p-5">
            <p className="overline-label text-[var(--text-muted)]">
              Locked Prescriptions
            </p>
            <p className="font-data mt-2 text-[32px] font-medium text-[var(--ink-darkest)]">
              {loading ? '—' : data ? data.lockedPrescriptions : fallbackCompleted}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] p-5">
            <p className="overline-label text-[var(--text-muted)]">
              Teach-Back Pass Rate
            </p>
            <p className="font-data mt-2 text-[32px] font-medium text-[var(--success)]">
              {loading
                ? '—'
                : data
                  ? `${Math.round(data.teachback.passRate * 100)}%`
                  : '—'}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-soft)] bg-[var(--white)] p-5">
            <p className="overline-label text-[var(--text-muted)]">
              Flagged Follow-Ups
            </p>
            <p className="font-data mt-2 text-[32px] font-medium text-[var(--danger)]">
              {loading ? '—' : data ? data.teachback.flagged : fallbackFlagged}
            </p>
          </div>
        </div>

        <section
          data-testid="dashboard-session-log"
          className="mt-8 rounded-[16px] border border-[var(--border-soft)] bg-[var(--white)] p-6"
        >
          <h2 className="font-display text-[24px] font-medium text-[var(--ink-darkest)]">
            Session Log
          </h2>
          {data && data.sessions.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[var(--border-soft)] text-[var(--text-muted)]">
                    <th className="py-2 pr-4 font-semibold">Session</th>
                    <th className="py-2 pr-4 font-semibold">Patient</th>
                    <th className="py-2 pr-4 font-semibold">Submitted Intake Brief</th>
                    <th className="py-2 pr-4 font-semibold">Status</th>
                    <th className="py-2 pr-4 font-semibold">Rx Ver</th>
                    <th className="py-2 pr-4 font-semibold">Rx Summary</th>
                    <th className="py-2 pr-4 font-semibold">Flagged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-soft)]">
                  {data.sessions.map((row) => {
                    const liveBrief = clinicalBriefById[row.sessionId];
                    const liveIntake = intakeStatusById[row.sessionId];
                    const briefPreview =
                      liveBrief?.briefEn?.trim() ||
                      liveBrief?.cleanMr?.trim() ||
                      liveBrief?.transcriptMr?.trim() ||
                      (liveIntake?.state === 'awaiting_confirm'
                        ? 'Patient confirming…'
                        : '—');
                    return (
                      <tr key={row.sessionId} data-testid={`dashboard-row-${row.sessionId}`}>
                        <td className="font-data py-2.5 pr-4">
                          <Link
                            href={`/patient/${encodeURIComponent(row.sessionId)}`}
                            className="underline underline-offset-2 hover:text-[var(--ink-darkest)]"
                          >
                            {row.sessionId}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-4 font-medium">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{row.patientLabel || 'Anonymous Patient'}</span>
                            {(liveBrief?.badge ?? row.intakeBadge) && (
                              <span className="rounded-[9999px] border border-[var(--border-soft)] bg-[var(--canvas)] px-2 py-0.5 text-[11px] font-medium capitalize text-[var(--ink)]">
                                {liveBrief?.badge ?? row.intakeBadge}
                              </span>
                            )}
                            {(row.urgentFlagCount ?? 0) > 0 && (
                              <span className="rounded-[9999px] border border-[var(--danger)]/35 bg-[var(--danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)]">
                                {row.urgentFlagCount} urgent
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          data-testid={`dashboard-brief-${row.sessionId}`}
                          className="max-w-xs py-2.5 pr-4 text-[12px] text-[var(--ink)]"
                        >
                          {briefPreview}
                        </td>
                        <td className="font-data py-2.5 pr-4">{row.status}</td>
                        <td className="font-data py-2.5 pr-4">v{row.rxVersion}</td>
                        <td
                          data-testid={`dashboard-summary-${row.sessionId}`}
                          className="max-w-md py-2.5 pr-4 text-[12px] text-[var(--ink)]"
                        >
                          {row.rxVersion > 0
                            ? summariesBySessionId[row.sessionId] || '—'
                            : '—'}
                        </td>
                        <td className="font-data py-2.5 pr-4">{row.flaggedCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-[14px] text-[var(--text-muted)]">
              {loading
                ? 'Loading clinic sessions…'
                : 'No Worker sessions recorded yet.'}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
