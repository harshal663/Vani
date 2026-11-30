// purpose: Doctor queue state provider syncing real-time Worker /v1 dashboard, session snapshots, and WS events with offline fallback.
'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  VaniSessionSocket,
  type ClinicalBrief,
  type DashboardResponse,
  type IntakeState,
  type SessionSnapshot,
  type WsEvent,
} from '@vani/api-client';
import {
  INITIAL_PATIENTS,
  MedicationItem,
  PatientRecord,
  PatientStatus,
} from '@/lib/mockPatients';
import {
  applyTranslationReadyToBrief,
  clearDoctorDraft,
  createDoctorApiClient,
  deriveTeachbackSummaryFromWorkerResults,
  ensureDoctorAuth,
  fetchClinicDashboard,
  getAllSessionMappings,
  getConfiguredApiBase,
  getStoredDoctorAuth,
  isBackendEnabled,
  resolveBriefTranslateStatus,
  resolveRelatedSessionKeys,
  saveMappedBackendSession,
  type IntakeTranslationReadyPayload,
  type StoredDoctorAuth,
} from '@/lib/backendTransport';
import {
  mapDashboardRowToPatientRecord,
  sortQueuePatients,
} from '@/lib/queueSync';

export interface TeachbackMissedMedicine {
  medicineName: string;
  attempts: number;
  lastAnswer?: string;
  reason?: string;
}

export interface TeachbackStatusInfo {
  status: 'pending' | 'passed' | 'needs_followup';
  missedCount: number;
  missedMedicines?: TeachbackMissedMedicine[];
}

export interface IntakeStatusInfo {
  state: IntakeState;
  rev: number;
  retries: number;
  message?: string;
}

interface SessionsApiResponse {
  sessions?: Record<
    string,
    {
      status?: 'pending' | 'passed' | 'needs_followup';
      needsFollowUp?: boolean;
      missedCount?: number;
      missedMedicines?: TeachbackMissedMedicine[];
    }
  >;
}

export interface CompleteConsultationOptions {
  alreadyLockedOnWorker?: boolean;
}

interface QueueContextValue {
  patients: PatientRecord[];
  dashboardData: DashboardResponse | null;
  lastSyncedAt: number | null;
  prescriptionsByPatient: Record<string, MedicationItem[]>;
  teachbackStatusById: Record<string, TeachbackStatusInfo>;
  intakeStatusById: Record<string, IntakeStatusInfo>;
  clinicalBriefById: Record<string, ClinicalBrief>;
  translationById: Record<string, IntakeTranslationReadyPayload>;
  syncError: boolean;
  backendConnected: boolean;
  doctorAuth: StoredDoctorAuth | null;
  isHydrated: boolean;
  toastMessage: string | null;
  dismissToast: () => void;
  showToast: (message: string) => void;
  getPatientById: (id: string) => PatientRecord | undefined;
  updatePatientStatus: (id: string, status: PatientStatus) => void;
  updateIntakeStatus: (id: string, status: IntakeStatusInfo | null) => void;
  updateClinicalBrief: (id: string, brief: ClinicalBrief | null) => void;
  applyIntakeTranslationReady: (
    sessionId: string,
    payload: IntakeTranslationReadyPayload
  ) => void;
  addWalkInPatient: (patient: PatientRecord) => void;
  savePatientPrescription: (id: string, items: MedicationItem[]) => void;
  completeConsultation: (
    id: string,
    items: MedicationItem[],
    options?: CompleteConsultationOptions
  ) => void;
  refreshSync: () => Promise<void>;
}

const QueueContext = createContext<QueueContextValue | null>(null);

export function QueueProvider({ children }: { children: React.ReactNode }) {
  const [patients, setPatients] = useState<PatientRecord[]>(() =>
    isBackendEnabled() ? [] : INITIAL_PATIENTS
  );
  const [dashboardData, setDashboardData] = useState<DashboardResponse | null>(
    null
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [prescriptionsByPatient, setPrescriptionsByPatient] = useState<
    Record<string, MedicationItem[]>
  >({});
  const [teachbackStatusById, setTeachbackStatusById] = useState<
    Record<string, TeachbackStatusInfo>
  >({});
  const [intakeStatusById, setIntakeStatusById] = useState<
    Record<string, IntakeStatusInfo>
  >({});
  const [clinicalBriefById, setClinicalBriefById] = useState<
    Record<string, ClinicalBrief>
  >({});
  const [translationById, setTranslationById] = useState<
    Record<string, IntakeTranslationReadyPayload>
  >({});
  const [syncError, setSyncError] = useState<boolean>(false);
  const [backendConnected, setBackendConnected] = useState<boolean>(false);
  const [doctorAuth, setDoctorAuth] = useState<StoredDoctorAuth | null>(null);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  const queueSocketsRef = useRef<Map<string, VaniSessionSocket>>(new Map());
  const snapshotsRef = useRef<
    Map<string, { metaKey: string; snapshot: SessionSnapshot }>
  >(new Map());
  const dashboardRef = useRef<DashboardResponse | null>(null);
  const patientsRef = useRef<PatientRecord[]>(patients);
  const clinicalBriefRef = useRef<Record<string, ClinicalBrief>>(clinicalBriefById);
  const intakeStatusRef = useRef<Record<string, IntakeStatusInfo>>(intakeStatusById);
  const wsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    patientsRef.current = patients;
  }, [patients]);

  useEffect(() => {
    clinicalBriefRef.current = clinicalBriefById;
  }, [clinicalBriefById]);

  useEffect(() => {
    intakeStatusRef.current = intakeStatusById;
  }, [intakeStatusById]);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const rebuildPatientsFromDashboard = useCallback(
    (
      dashboard: DashboardResponse,
      briefs: Record<string, ClinicalBrief>,
      intakeStatuses: Record<string, IntakeStatusInfo>
    ) => {
      const existingById = new Map(patientsRef.current.map((p) => [p.id, p]));
      const mapped = dashboard.sessions.map((row, idx) => {
        const cached = snapshotsRef.current.get(row.sessionId)?.snapshot ?? null;
        return mapDashboardRowToPatientRecord({
          row,
          index: idx,
          snapshot: cached,
          liveBrief: briefs[row.sessionId] ?? null,
          intakeStatus: intakeStatuses[row.sessionId] ?? null,
          existing: existingById.get(row.sessionId),
        });
      });
      setPatients(sortQueuePatients(mapped));
    },
    []
  );

  const updateIntakeStatus = useCallback(
    (id: string, status: IntakeStatusInfo | null) => {
      const relatedIds = resolveRelatedSessionKeys(id, getAllSessionMappings());

      setIntakeStatusById((prev) => {
        const next = { ...prev };
        for (const key of relatedIds) {
          if (status === null) {
            delete next[key];
          } else {
            next[key] = status;
          }
        }
        intakeStatusRef.current = next;
        if (dashboardRef.current) {
          rebuildPatientsFromDashboard(
            dashboardRef.current,
            clinicalBriefRef.current,
            next
          );
        }
        return next;
      });
    },
    [rebuildPatientsFromDashboard]
  );

  const updateClinicalBrief = useCallback(
    (id: string, brief: ClinicalBrief | null) => {
      const relatedIds = resolveRelatedSessionKeys(id, getAllSessionMappings());

      setClinicalBriefById((prev) => {
        const next = { ...prev };
        for (const key of relatedIds) {
          if (brief === null) {
            delete next[key];
          } else {
            const existing = prev[key];
            const shouldKeepExistingTranslation =
              existing &&
              (existing.rev ?? 0) === (brief.rev ?? 0) &&
              resolveBriefTranslateStatus(brief) === 'pending' &&
              resolveBriefTranslateStatus(existing) !== 'pending';
            next[key] = shouldKeepExistingTranslation
              ? applyTranslationReadyToBrief(brief, {
                  briefEn: existing.briefEn ?? null,
                  translateStatus: resolveBriefTranslateStatus(existing),
                  translateProvider: existing.translateProvider ?? null,
                })
              : brief;
          }
        }
        clinicalBriefRef.current = next;
        if (dashboardRef.current) {
          rebuildPatientsFromDashboard(
            dashboardRef.current,
            next,
            intakeStatusRef.current
          );
        }
        return next;
      });

      if (brief && resolveBriefTranslateStatus(brief) !== 'pending') {
        const patch: IntakeTranslationReadyPayload = {
          briefEn: brief.briefEn ?? null,
          translateStatus: resolveBriefTranslateStatus(brief),
          translateProvider: brief.translateProvider ?? null,
        };
        setTranslationById((prev) => {
          const next = { ...prev };
          for (const key of relatedIds) {
            next[key] = patch;
          }
          return next;
        });
      }
    },
    [rebuildPatientsFromDashboard]
  );

  const applyIntakeTranslationReady = useCallback(
    (sessionId: string, payload: IntakeTranslationReadyPayload) => {
      const relatedIds = resolveRelatedSessionKeys(
        sessionId,
        getAllSessionMappings()
      );

      setTranslationById((prev) => {
        const next = { ...prev };
        for (const key of relatedIds) {
          next[key] = payload;
        }
        return next;
      });

      setClinicalBriefById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const key of relatedIds) {
          const existing = prev[key];
          if (existing) {
            next[key] = applyTranslationReadyToBrief(existing, payload);
            changed = true;
          }
        }
        if (changed) {
          clinicalBriefRef.current = next;
          if (dashboardRef.current) {
            rebuildPatientsFromDashboard(
              dashboardRef.current,
              next,
              intakeStatusRef.current
            );
          }
        }
        return changed ? next : prev;
      });
    },
    [rebuildPatientsFromDashboard]
  );

  const refreshSyncRef = useRef<() => Promise<void>>(async () => {});
  const scheduleLiveRefresh = useCallback(() => {
    if (wsRefreshTimerRef.current !== null) return;
    wsRefreshTimerRef.current = setTimeout(() => {
      wsRefreshTimerRef.current = null;
      void refreshSyncRef.current();
    }, 150);
  }, []);

  const syncQueueSockets = useCallback(
    (activeSessionIds: string[], auth: StoredDoctorAuth | null) => {
      const sockets = queueSocketsRef.current;
      if (!isBackendEnabled() || !auth) {
        for (const [sid, sock] of sockets.entries()) {
          sock.disconnect();
          sockets.delete(sid);
        }
        return;
      }

      const desired = new Set(activeSessionIds.slice(0, 20));
      for (const [sid, sock] of sockets.entries()) {
        if (!desired.has(sid)) {
          sock.disconnect();
          sockets.delete(sid);
        }
      }

      const baseUrl = getConfiguredApiBase() ?? undefined;
      for (const sid of desired) {
        if (sockets.has(sid)) continue;
        const client = createDoctorApiClient();
        const sock = new VaniSessionSocket(sid, 'doctor', {
          client,
          baseUrl,
          token: auth.token,
          onEvent: (evt: WsEvent) => {
            if (!mountedRef.current) return;
            if (evt.event === 'intake.state') {
              updateIntakeStatus(evt.sessionId, evt.payload);
            } else if (evt.event === 'intake.brief') {
              updateIntakeStatus(evt.sessionId, {
                state: evt.payload.state ?? 'delivered',
                rev: evt.payload.rev ?? 1,
                retries: evt.payload.retries ?? 0,
              });
              updateClinicalBrief(evt.sessionId, evt.payload);
              scheduleLiveRefresh();
            } else if (evt.event === 'intake.translation_ready') {
              applyIntakeTranslationReady(evt.sessionId, evt.payload);
            } else if (evt.event === 'rx.locked') {
              const relatedIds = resolveRelatedSessionKeys(
                evt.sessionId,
                getAllSessionMappings()
              );
              const mappedItems = evt.payload.items.map((item, idx) => ({
                id: `${evt.sessionId}-v${evt.payload.version}-${idx}`,
                medicineName: item.drugName,
                dosage: item.strength,
                frequency: `${item.slots.includes('M') ? 1 : 0}-${item.slots.includes('A') ? 1 : 0}-${item.slots.includes('N') ? 1 : 0}`,
                duration: item.days ? `${item.days} days` : 'PRN',
                specialNotes: `${item.food} food`,
              }));
              setPrescriptionsByPatient((prev) => {
                const next = { ...prev };
                for (const key of relatedIds) {
                  next[key] = mappedItems;
                }
                return next;
              });
              scheduleLiveRefresh();
            } else if (evt.event === 'teachback.result') {
              const cached = snapshotsRef.current.get(evt.sessionId);
              if (cached) {
                snapshotsRef.current.delete(evt.sessionId);
              }
              scheduleLiveRefresh();
            } else if (evt.event === 'session.state') {
              const snap = evt.payload;
              if (snap.brief) {
                updateClinicalBrief(snap.sessionId, snap.brief);
              }
              if (snap.intakeState) {
                updateIntakeStatus(snap.sessionId, {
                  state: snap.intakeState,
                  rev: snap.intakeRev ?? 0,
                  retries: 0,
                });
              } else if (snap.brief) {
                updateIntakeStatus(snap.sessionId, {
                  state: snap.brief.state ?? 'delivered',
                  rev: snap.brief.rev ?? 1,
                  retries: snap.brief.retries ?? 0,
                });
              }
            } else if (evt.event === 'session.closed') {
              updateIntakeStatus(evt.sessionId, null);
              const closedSock = sockets.get(evt.sessionId);
              if (closedSock) {
                closedSock.disconnect();
                sockets.delete(evt.sessionId);
              }
              scheduleLiveRefresh();
            }
          },
        });
        sockets.set(sid, sock);
        sock.connect();
      }
    },
    [
      applyIntakeTranslationReady,
      scheduleLiveRefresh,
      updateClinicalBrief,
      updateIntakeStatus,
    ]
  );

  const refreshSync = useCallback(async () => {
    const nextMap: Record<string, TeachbackStatusInfo> = {};
    let syncedFromWorker = false;

    if (isBackendEnabled()) {
      try {
        const dashboard = await fetchClinicDashboard();
        if (!mountedRef.current) return;

        const storedAuth = getStoredDoctorAuth();
        setDoctorAuth(storedAuth);
        dashboardRef.current = dashboard;
        setBackendConnected(true);
        syncedFromWorker = true;

        const mappings = getAllSessionMappings();
        const sessionToPatientId = new Map<string, string>();
        for (const [patientId, info] of Object.entries(mappings)) {
          sessionToPatientId.set(info.sessionId, patientId);
        }

        // Hydrate full SessionSnapshot for recent sessions whose metadata changed or lacks cached snapshot.
        const client = createDoctorApiClient();
        if (storedAuth?.token) {
          client.setDoctorToken(storedAuth.token);
        }
        const rowsToFetch = dashboard.sessions.slice(0, 15).filter((row) => {
          const metaKey = `${row.status}:${row.rxVersion}:${row.flaggedCount}:${row.intakeBadge ?? ''}:${row.urgentFlagCount ?? 0}`;
          return snapshotsRef.current.get(row.sessionId)?.metaKey !== metaKey;
        });

        if (rowsToFetch.length > 0 && storedAuth?.token) {
          await Promise.allSettled(
            rowsToFetch.map(async (row) => {
              const snap = await client.getSession(row.sessionId);
              const metaKey = `${row.status}:${row.rxVersion}:${row.flaggedCount}:${row.intakeBadge ?? ''}:${row.urgentFlagCount ?? 0}`;
              snapshotsRef.current.set(row.sessionId, { metaKey, snapshot: snap });
            })
          );
          if (!mountedRef.current) return;
        }

        const mergedBriefs = { ...clinicalBriefRef.current };
        const mergedIntake = { ...intakeStatusRef.current };
        const activeSocketSessionIds: string[] = [];

        for (const row of dashboard.sessions) {
          if (row.status !== 'closed') {
            activeSocketSessionIds.push(row.sessionId);
          }
          const snap = snapshotsRef.current.get(row.sessionId)?.snapshot;
          if (snap?.brief) {
            const existing = mergedBriefs[row.sessionId];
            mergedBriefs[row.sessionId] = existing
              ? existing.rev !== snap.brief.rev ||
                (resolveBriefTranslateStatus(existing) === 'pending' &&
                  resolveBriefTranslateStatus(snap.brief) !== 'pending')
                ? snap.brief
                : existing
              : snap.brief;
          }
          if (snap?.intakeState) {
            mergedIntake[row.sessionId] = {
              state: snap.intakeState,
              rev: snap.intakeRev ?? 0,
              retries: snap.brief?.retries ?? 0,
            };
          } else if (snap?.brief?.state) {
            mergedIntake[row.sessionId] = {
              state: snap.brief.state,
              rev: snap.brief.rev ?? 1,
              retries: snap.brief.retries ?? 0,
            };
          }

          let info: TeachbackStatusInfo = {
            status:
              row.flaggedCount > 0
                ? 'needs_followup'
                : row.status === 'closed'
                  ? 'passed'
                  : 'pending',
            missedCount: row.flaggedCount,
          };
          if (snap && snap.teachbackResults.length > 0) {
            const summary = deriveTeachbackSummaryFromWorkerResults(
              snap.teachbackResults
            );
            info = {
              status: summary.status,
              missedCount: summary.missedMedicines.length,
              missedMedicines: summary.missedMedicines,
            };
          }

          nextMap[row.sessionId] = info;
          const mappedPatientId = sessionToPatientId.get(row.sessionId);
          if (mappedPatientId) {
            nextMap[mappedPatientId] = info;
            if (mergedBriefs[row.sessionId]) {
              mergedBriefs[mappedPatientId] = mergedBriefs[row.sessionId]!;
            }
            if (mergedIntake[row.sessionId]) {
              mergedIntake[mappedPatientId] = mergedIntake[row.sessionId]!;
            }
          }
        }

        clinicalBriefRef.current = mergedBriefs;
        intakeStatusRef.current = mergedIntake;
        setDashboardData(dashboard);
        setClinicalBriefById(mergedBriefs);
        setIntakeStatusById(mergedIntake);
        setTeachbackStatusById(nextMap);
        rebuildPatientsFromDashboard(dashboard, mergedBriefs, mergedIntake);
        setLastSyncedAt(Math.floor(Date.now() / 1000));
        setSyncError(false);
        setIsHydrated(true);

        syncQueueSockets(activeSocketSessionIds, storedAuth);
        return;
      } catch {
        if (mountedRef.current) {
          setBackendConnected(false);
          setDoctorAuth(getStoredDoctorAuth());
        }
      }
    }

    // Offline / non-backend fallback: preserve INITIAL_PATIENTS + /api/sessions
    if (mountedRef.current && patientsRef.current.length === 0) {
      setPatients(INITIAL_PATIENTS);
    }

    try {
      const res = await fetch('/api/sessions', { cache: 'no-store' });
      if (res.ok && mountedRef.current) {
        const data = (await res.json()) as SessionsApiResponse;
        const sessions = data.sessions ?? {};

        for (const [id, summary] of Object.entries(sessions)) {
          if (!summary || typeof summary !== 'object') continue;
          const missedMedicines = Array.isArray(summary.missedMedicines)
            ? summary.missedMedicines
            : [];
          const missedCount =
            typeof summary.missedCount === 'number'
              ? summary.missedCount
              : missedMedicines.length;
          const resolvedStatus: TeachbackStatusInfo['status'] =
            summary.status === 'needs_followup' ||
            summary.needsFollowUp ||
            missedCount > 0
              ? 'needs_followup'
              : summary.status === 'passed'
                ? 'passed'
                : 'pending';

          if (!nextMap[id]) {
            nextMap[id] = {
              status: resolvedStatus,
              missedCount,
              missedMedicines,
            };
          }
        }

        setTeachbackStatusById(nextMap);
        setSyncError(isBackendEnabled() && !syncedFromWorker);
        setIsHydrated(true);
        return;
      }
    } catch {
      // Fall through
    }

    if (!mountedRef.current) return;
    setSyncError(!syncedFromWorker);
    setIsHydrated(true);
  }, [rebuildPatientsFromDashboard, syncQueueSockets]);

  useEffect(() => {
    refreshSyncRef.current = refreshSync;
  }, [refreshSync]);

  useEffect(() => {
    mountedRef.current = true;
    setDoctorAuth(getStoredDoctorAuth());

    void refreshSync();
    const interval = setInterval(() => {
      void refreshSync();
    }, 3000);

    const sockets = queueSocketsRef.current;
    return () => {
      mountedRef.current = false;
      clearInterval(interval);
      if (wsRefreshTimerRef.current !== null) {
        clearTimeout(wsRefreshTimerRef.current);
        wsRefreshTimerRef.current = null;
      }
      for (const sock of sockets.values()) {
        sock.disconnect();
      }
      sockets.clear();
    };
  }, [refreshSync]);

  const getPatientById = useCallback(
    (id: string) => patients.find((patient) => patient.id === id),
    [patients]
  );

  const updatePatientStatus = useCallback((id: string, status: PatientStatus) => {
    setPatients((prev) =>
      prev.map((patient) => (patient.id === id ? { ...patient, status } : patient))
    );
  }, []);

  const addWalkInPatient = useCallback(
    (patient: PatientRecord) => {
      if (isBackendEnabled()) {
        void (async () => {
          try {
            const client = createDoctorApiClient();
            const auth = await ensureDoctorAuth(client);
            if (!auth) {
              throw new Error('Auth unavailable');
            }
            const created = await client.createSession({
              patientLabel: patient.name.trim() || 'Anonymous Patient',
              lang: 'mr-IN',
            });
            saveMappedBackendSession(created.sessionId, created);
            showToast(
              `Live anonymous session ${created.sessionId} created — open or copy patient link to submit intake.`
            );
            await refreshSync();
            return;
          } catch {
            if (mountedRef.current) {
              setPatients((prev) => sortQueuePatients([...prev, patient]));
              showToast(
                `Walk-in patient ${patient.name} added locally (#${patient.queueNumber}).`
              );
            }
          }
        })();
        return;
      }

      setPatients((prev) => sortQueuePatients([...prev, patient]));
      showToast(
        `Walk-in patient ${patient.name} added to queue (#${patient.queueNumber}).`
      );
    },
    [refreshSync, showToast]
  );

  const savePatientPrescription = useCallback((id: string, items: MedicationItem[]) => {
    setPrescriptionsByPatient((prev) => ({
      ...prev,
      [id]: items,
    }));
  }, []);

  const completeConsultation = useCallback(
    (
      id: string,
      items: MedicationItem[],
      options?: CompleteConsultationOptions
    ) => {
      const target = patients.find((p) => p.id === id);
      setPrescriptionsByPatient((prev) => ({
        ...prev,
        [id]: items,
      }));
      setPatients((prev) =>
        prev.map((patient) =>
          patient.id === id ? { ...patient, status: 'done' } : patient
        )
      );
      clearDoctorDraft(id);

      if (options?.alreadyLockedOnWorker) {
        void refreshSync();
      } else {
        void fetch('/api/sessions/' + encodeURIComponent(id), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        })
          .then((res) => {
            if (!res.ok && mountedRef.current) {
              setSyncError(true);
            } else if (res.ok) {
              void refreshSync();
            }
          })
          .catch(() => {
            if (mountedRef.current) {
              setSyncError(true);
            }
          });
      }

      if (target) {
        showToast(
          `Prescription approved & sent to ${target.name} (${items.length} item${items.length === 1 ? '' : 's'}).`
        );
      }
    },
    [patients, refreshSync, showToast]
  );

  const value = useMemo(
    () => ({
      patients,
      dashboardData,
      lastSyncedAt,
      prescriptionsByPatient,
      teachbackStatusById,
      intakeStatusById,
      clinicalBriefById,
      translationById,
      syncError,
      backendConnected,
      doctorAuth,
      isHydrated,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
      updateIntakeStatus,
      updateClinicalBrief,
      applyIntakeTranslationReady,
      addWalkInPatient,
      savePatientPrescription,
      completeConsultation,
      refreshSync,
    }),
    [
      patients,
      dashboardData,
      lastSyncedAt,
      prescriptionsByPatient,
      teachbackStatusById,
      intakeStatusById,
      clinicalBriefById,
      translationById,
      syncError,
      backendConnected,
      doctorAuth,
      isHydrated,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
      updateIntakeStatus,
      updateClinicalBrief,
      applyIntakeTranslationReady,
      addWalkInPatient,
      savePatientPrescription,
      completeConsultation,
      refreshSync,
    ]
  );

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useQueue(): QueueContextValue {
  const ctx = useContext(QueueContext);
  if (!ctx) {
    throw new Error('useQueue must be used within a QueueProvider');
  }
  return ctx;
}
