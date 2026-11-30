// purpose: Unit tests for anonymous real-time backend dashboard -> doctor queue PatientRecord mapping & sorting.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClinicalBrief, SessionSnapshot } from '@vani/api-client';
import {
  buildAllergyAlertsFromBrief,
  deriveQueuePatientStatus,
  mapDashboardRowToPatientRecord,
  sortQueuePatients,
  type DashboardSessionRow,
} from '../queueSync';

test('mapDashboardRowToPatientRecord maps anonymous awaiting session cleanly without mock PII', () => {
  const row: DashboardSessionRow = {
    sessionId: 'sess_live_01',
    patientLabel: '',
    status: 'open',
    rxVersion: 0,
    flaggedCount: 0,
    intakeBadge: null,
    urgentFlagCount: 0,
    createdAt: 1796040000,
  };

  const rec = mapDashboardRowToPatientRecord({ row, index: 0 });
  assert.equal(rec.id, 'sess_live_01');
  assert.equal(rec.name, 'Anonymous Patient');
  assert.equal(rec.age, 0);
  assert.equal(rec.contact, 'sess_live_01');
  assert.equal(rec.status, 'waiting');
  assert.equal(rec.chiefComplaint.summary, 'Awaiting patient intake submission');
  assert.deepEqual(rec.allergies, []);
});

test('mapDashboardRowToPatientRecord updates complaint, allergies, and status in real time when patient submits intake', () => {
  const row: DashboardSessionRow = {
    sessionId: 'sess_live_02',
    patientLabel: 'Anonymous Patient',
    status: 'open',
    rxVersion: 0,
    flaggedCount: 0,
    intakeBadge: 'confirmed',
    urgentFlagCount: 1,
    createdAt: 1796040100,
  };

  const brief: ClinicalBrief = {
    sessionId: 'sess_live_02',
    chiefComplaint: 'ताप',
    duration: '2 days',
    fever: 'yes',
    allergy: 'Penicillin',
    currentMeds: null,
    transcriptMr: 'मला दोन दिवसांपासून ताप आणि अ‍ॅलर्जी',
    briefText: 'ताप (2 days)',
    translated: true,
    translationLabel: 'Translated via Google Cloud Translation',
    patientReportedDisclaimer: 'Patient reported symptoms',
    createdAt: 1796040100,
    rev: 2,
    state: 'confirmed',
    retries: 0,
    badge: 'confirmed',
    cleanMr: 'दोन दिवसांपासून ताप आणि अ‍ॅलर्जी',
    briefEn: 'High fever for 2 days; allergy to Penicillin.',
    translateStatus: 'ready',
    chips: [],
    urgentFlags: [
      { category: 'severe_pain', matchedTerm: 'ताप', sourceLang: 'mr', reviewStatus: 'NEEDS_CLINICAL_REVIEW' },
    ],
    fields: {
      complaint: 'ताप',
      duration_text: '2 days',
      duration_days: 2,
      severity: null,
      associated: [],
      negatives: [],
      allergies: ['Penicillin', 'नाही'],
      current_meds: [],
      other: null,
    },
  };

  const snap: SessionSnapshot = {
    sessionId: 'sess_live_02',
    clinicId: 'clinic_demo_pune',
    doctorId: 'doc_demo',
    patientLabel: 'Anonymous Patient',
    lang: 'mr-IN',
    status: 'open',
    createdAt: 1796040100,
    expiresAt: 1796126500,
    consentVersion: 'v2.0-mr',
    consentAt: 1796040050,
    dictionaryVersion: '1.0.0',
    templateVersion: '1.0.0-mr',
    intakeState: 'delivered',
    intakeRev: 2,
    brief,
    latestRx: null,
    teachbackResults: [],
  };

  const rec = mapDashboardRowToPatientRecord({
    row,
    index: 0,
    snapshot: snap,
    liveBrief: brief,
  });

  assert.equal(rec.status, 'in_consult');
  assert.equal(rec.chiefComplaint.summary, 'High fever for 2 days; allergy to Penicillin.');
  assert.equal(rec.intakeBadge, 'confirmed');
  assert.equal(rec.urgentFlagCount, 1);
  assert.equal(rec.allergies.length, 1);
  assert.equal(rec.allergies[0]?.allergen, 'Penicillin');
  assert.equal(buildAllergyAlertsFromBrief(brief).length, 1);
});

test('deriveQueuePatientStatus transitions to done when Rx locked or session closed and sortQueuePatients keeps newest first', () => {
  assert.equal(
    deriveQueuePatientStatus({
      sessionStatus: 'locked',
      rxVersion: 1,
      hasBrief: true,
    }),
    'done'
  );

  const older = mapDashboardRowToPatientRecord({
    row: {
      sessionId: 'sess_old',
      patientLabel: 'Patient A',
      status: 'open',
      rxVersion: 0,
      flaggedCount: 0,
      createdAt: 1000,
    },
    index: 1,
  });
  const newer = mapDashboardRowToPatientRecord({
    row: {
      sessionId: 'sess_new',
      patientLabel: 'Patient B',
      status: 'open',
      rxVersion: 0,
      flaggedCount: 0,
      createdAt: 2000,
    },
    index: 0,
  });

  const sorted = sortQueuePatients([older, newer]);
  assert.deepEqual(sorted.map((p) => p.id), ['sess_new', 'sess_old']);
});
