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
  INITIAL_PATIENTS,
  MedicationItem,
  PatientRecord,
  PatientStatus,
} from '@/lib/mockPatients';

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

interface QueueContextValue {
  patients: PatientRecord[];
  prescriptionsByPatient: Record<string, MedicationItem[]>;
  teachbackStatusById: Record<string, TeachbackStatusInfo>;
  syncError: boolean;
  isHydrated: boolean;
  toastMessage: string | null;
  dismissToast: () => void;
  showToast: (message: string) => void;
  getPatientById: (id: string) => PatientRecord | undefined;
  updatePatientStatus: (id: string, status: PatientStatus) => void;
  addWalkInPatient: (patient: PatientRecord) => void;
  savePatientPrescription: (id: string, items: MedicationItem[]) => void;
  completeConsultation: (id: string, items: MedicationItem[]) => void;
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
  const [syncError, setSyncError] = useState<boolean>(false);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const refreshSync = useCallback(async () => {
    try {
      const res = await fetch('/api/sessions', { cache: 'no-store' });
      if (!res.ok) {
        if (mountedRef.current) setSyncError(true);
        return;
      }

      const data = (await res.json()) as SessionsApiResponse;
      if (!mountedRef.current) return;

      const nextMap: Record<string, TeachbackStatusInfo> = {};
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

        nextMap[id] = {
          status: resolvedStatus,
          missedCount,
          missedMedicines,
        };
      }

      setTeachbackStatusById(nextMap);
      setSyncError(false);
    } catch {
      if (mountedRef.current) {
        setSyncError(true);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setIsHydrated(true);

    void refreshSync();
    const interval = setInterval(() => {
      void refreshSync();
    }, 5000);

    return () => {
      mountedRef.current = false;
      clearInterval(interval);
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
    (id: string, items: MedicationItem[]) => {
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
      syncError,
      isHydrated,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
      addWalkInPatient,
      savePatientPrescription,
      completeConsultation,
      refreshSync,
    }),
    [
      patients,
      prescriptionsByPatient,
      teachbackStatusById,
      syncError,
      isHydrated,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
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
