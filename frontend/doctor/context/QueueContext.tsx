// purpose: Doctor queue state provider syncing Worker /v1 dashboard & sessions with seamless local fallback.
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
  type IntakeState,
  type WsEvent,
} from '@vani/api-client';
import {
  INITIAL_PATIENTS,
  MedicationItem,
  PatientRecord,
  PatientStatus,
} from '@/lib/mockPatients';
import {
  clearDoctorDraft,
  createDoctorApiClient,
  fetchClinicDashboard,
  getAllSessionMappings,
  getConfiguredApiBase,
  getStoredDoctorAuth,
  isBackendEnabled,
  type StoredDoctorAuth,
} from '@/lib/backendTransport';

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
  prescriptionsByPatient: Record<string, MedicationItem[]>;
  teachbackStatusById: Record<string, TeachbackStatusInfo>;
  intakeStatusById: Record<string, IntakeStatusInfo>;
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
  const [patients, setPatients] = useState<PatientRecord[]>(INITIAL_PATIENTS);
  const [prescriptionsByPatient, setPrescriptionsByPatient] = useState<
    Record<string, MedicationItem[]>
  >({});
  const [teachbackStatusById, setTeachbackStatusById] = useState<
    Record<string, TeachbackStatusInfo>
  >({});
  const [intakeStatusById, setIntakeStatusById] = useState<
    Record<string, IntakeStatusInfo>
  >({});
  const [syncError, setSyncError] = useState<boolean>(false);
  const [backendConnected, setBackendConnected] = useState<boolean>(false);
  const [doctorAuth, setDoctorAuth] = useState<StoredDoctorAuth | null>(null);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const queueSocketsRef = useRef<Map<string, VaniSessionSocket>>(new Map());

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const updateIntakeStatus = useCallback(
    (id: string, status: IntakeStatusInfo | null) => {
      const mappings = getAllSessionMappings();
      const relatedIds = new Set<string>([id]);
      if (mappings[id]?.sessionId) {
        relatedIds.add(mappings[id].sessionId);
      }
      for (const [patientId, info] of Object.entries(mappings)) {
        if (info.sessionId === id) {
          relatedIds.add(patientId);
        }
      }

      setIntakeStatusById((prev) => {
        const next = { ...prev };
        for (const key of relatedIds) {
          if (status === null) {
            delete next[key];
          } else {
            next[key] = status;
          }
        }
        return next;
      });
    },
    []
  );

  const syncQueueSockets = useCallback(
    (openSessionIds: string[], auth: StoredDoctorAuth | null) => {
      const sockets = queueSocketsRef.current;
      if (!isBackendEnabled() || !auth) {
        for (const [sid, sock] of sockets.entries()) {
          sock.disconnect();
          sockets.delete(sid);
        }
        return;
      }

      const desired = new Set(openSessionIds.slice(0, 5));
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
            } else if (evt.event === 'session.state') {
              const snap = evt.payload;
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
            }
          },
        });
        sockets.set(sid, sock);
        sock.connect();
      }
    },
    [updateIntakeStatus]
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
        setBackendConnected(true);
        syncedFromWorker = true;

        const mappings = getAllSessionMappings();
        const sessionToPatientId = new Map<string, string>();
        for (const [patientId, info] of Object.entries(mappings)) {
          sessionToPatientId.set(info.sessionId, patientId);
        }

        const openSessionIds: string[] = [];
        for (const row of dashboard.sessions) {
          if (row.status === 'open') {
            openSessionIds.push(row.sessionId);
          }
          const info: TeachbackStatusInfo = {
            status:
              row.flaggedCount > 0
                ? 'needs_followup'
                : row.status === 'closed'
                  ? 'passed'
                  : 'pending',
            missedCount: row.flaggedCount,
          };
          nextMap[row.sessionId] = info;
          const mappedPatientId = sessionToPatientId.get(row.sessionId);
          if (mappedPatientId) {
            nextMap[mappedPatientId] = info;
          }
        }
        syncQueueSockets(openSessionIds, storedAuth);
      } catch {
        if (mountedRef.current) {
          setBackendConnected(false);
          setDoctorAuth(getStoredDoctorAuth());
        }
      }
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
        setSyncError(false);
        return;
      }
    } catch {
      // Fall through to check whether Worker sync succeeded
    }

    if (!mountedRef.current) return;
    if (syncedFromWorker) {
      setTeachbackStatusById(nextMap);
      setSyncError(false);
    } else {
      setSyncError(true);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setIsHydrated(true);
    setDoctorAuth(getStoredDoctorAuth());

    void refreshSync();
    const interval = setInterval(() => {
      void refreshSync();
    }, 5000);

    const sockets = queueSocketsRef.current;
    return () => {
      mountedRef.current = false;
      clearInterval(interval);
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
      setPatients((prev) =>
        [...prev, patient].sort((a, b) =>
          a.appointmentTime.localeCompare(b.appointmentTime)
        )
      );
      showToast(
        `Walk-in patient ${patient.name} added to queue (#${patient.queueNumber}).`
      );
    },
    [showToast]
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

      void fetch('/api/sessions/' + encodeURIComponent(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
        .then((res) => {
          if (!res.ok && !options?.alreadyLockedOnWorker && mountedRef.current) {
            setSyncError(true);
          } else if (res.ok) {
            void refreshSync();
          }
        })
        .catch(() => {
          if (!options?.alreadyLockedOnWorker && mountedRef.current) {
            setSyncError(true);
          }
        });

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
      prescriptionsByPatient,
      teachbackStatusById,
      intakeStatusById,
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
      addWalkInPatient,
      savePatientPrescription,
      completeConsultation,
      refreshSync,
    }),
    [
      patients,
      prescriptionsByPatient,
      teachbackStatusById,
      intakeStatusById,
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
