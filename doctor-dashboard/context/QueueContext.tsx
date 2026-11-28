'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  INITIAL_PATIENTS,
  MedicationItem,
  PatientRecord,
  PatientStatus,
} from '@/lib/mockPatients';

interface QueueContextValue {
  patients: PatientRecord[];
  prescriptionsByPatient: Record<string, MedicationItem[]>;
  toastMessage: string | null;
  dismissToast: () => void;
  showToast: (message: string) => void;
  getPatientById: (id: string) => PatientRecord | undefined;
  updatePatientStatus: (id: string, status: PatientStatus) => void;
  savePatientPrescription: (id: string, items: MedicationItem[]) => void;
  completeConsultation: (id: string, items: MedicationItem[]) => void;
}

const QueueContext = createContext<QueueContextValue | null>(null);

export function QueueProvider({ children }: { children: React.ReactNode }) {
  const [patients, setPatients] = useState<PatientRecord[]>(INITIAL_PATIENTS);
  const [prescriptionsByPatient, setPrescriptionsByPatient] = useState<
    Record<string, MedicationItem[]>
  >({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const getPatientById = useCallback(
    (id: string) => patients.find((patient) => patient.id === id),
    [patients]
  );

  const updatePatientStatus = useCallback((id: string, status: PatientStatus) => {
    setPatients((prev) =>
      prev.map((patient) => (patient.id === id ? { ...patient, status } : patient))
    );
  }, []);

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
      if (target) {
        showToast(
          `Prescription approved & sent to ${target.name} (${items.length} item${items.length === 1 ? '' : 's'}).`
        );
      }
    },
    [patients, showToast]
  );

  const value = useMemo(
    () => ({
      patients,
      prescriptionsByPatient,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
      savePatientPrescription,
      completeConsultation,
    }),
    [
      patients,
      prescriptionsByPatient,
      toastMessage,
      dismissToast,
      showToast,
      getPatientById,
      updatePatientStatus,
      savePatientPrescription,
      completeConsultation,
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
