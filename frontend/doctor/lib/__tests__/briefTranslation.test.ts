// purpose: Unit tests for clinical brief translation state mapping and live intake.translation_ready queue/snapshot updates.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClinicalBrief, SessionSnapshot, WsEvent } from '@vani/api-client';
import {
  applyIntakeTranslationEventToSnapshot,
  applyTranslationReadyToBrief,
  applyWsEventToQueueBriefState,
  mergeFresherClinicalBrief,
  resolveBriefTranslationView,
  type QueueBriefSyncState,
} from '../briefTranslation';

function makeBrief(overrides: Partial<ClinicalBrief> = {}): ClinicalBrief {
  return {
    sessionId: 'sess_01',
    chiefComplaint: 'दोन दिवसांपासून ताप आहे',
    duration: '2 days',
    fever: 'yes',
    allergy: null,
    currentMeds: null,
    transcriptMr: 'मला दोन दिवसांपासून ताप आहे.',
    cleanMr: 'दोन दिवसांपासून ताप आहे.',
    cleanSource: 'rules',
    briefText:
      'English translation pending: दोन दिवसांपासून ताप आहे | Duration: 2 days | Fever: yes | Allergies/Meds (patient-reported, unverified): none reported',
    translated: false,
    translationLabel: 'English translation pending',
    patientReportedDisclaimer:
      'Patient-reported, unverified. Machine brief — not a diagnosis.',
    createdAt: 1700000000,
    state: 'confirmed',
    rev: 1,
    retries: 0,
    badge: 'confirmed',
    briefEn: null,
    translateStatus: 'pending',
    translateProvider: 'mock',
    ...overrides,
  };
}

function makeSnapshot(brief: ClinicalBrief | null): SessionSnapshot {
  return {
    sessionId: 'sess_01',
    clinicId: 'clinic_demo_pune',
    doctorId: 'doc_demo',
    patientLabel: 'Meera Deshmukh',
    lang: 'mr-IN',
    status: 'open',
    consentVersion: 'v1',
    consentAt: 1700000000,
    dictionaryVersion: 'dict-v1',
    templateVersion: 'tpl-v1',
    createdAt: 1700000000,
    expiresAt: 1700003600,
    brief,
    latestRx: null,
    teachbackResults: [],
    intakeState: brief?.state ?? 'confirmed',
    intakeRev: brief?.rev ?? 1,
  };
}

test('resolveBriefTranslationView maps all 4 translation states accurately and never leaks mismatched English', () => {
  // 1. pending
  const pendingView = resolveBriefTranslationView(
    makeBrief({ translateStatus: 'pending', briefEn: null })
  );
  assert.equal(pendingView.status, 'pending');
  assert.equal(pendingView.marathiText, 'दोन दिवसांपासून ताप आहे.');
  assert.equal(pendingView.englishText, null);
  assert.equal(pendingView.showEnglishBesideMarathi, false);
  assert.equal(pendingView.badgeLabel, 'English translation pending');
  assert.equal(pendingView.testId, 'translation-pending-badge');

  // 2. ready — displays English beside Marathi with Machine-translated label and zero "pending" text
  const readyView = resolveBriefTranslationView(
    makeBrief({
      translateStatus: 'ready',
      translated: true,
      translationLabel: 'Machine-translated',
      briefEn: 'Fever for 2 days.',
      briefText:
        'Machine-translated: Fever for 2 days. | Duration: 2 days | Fever: yes | Allergies/Meds (patient-reported, unverified): none reported',
    })
  );
  assert.equal(readyView.status, 'ready');
  assert.equal(readyView.marathiText, 'दोन दिवसांपासून ताप आहे.');
  assert.equal(readyView.englishText, 'Fever for 2 days.');
  assert.equal(readyView.showEnglishBesideMarathi, true);
  assert.equal(readyView.badgeLabel, 'Machine-translated');
  assert.equal(readyView.testId, 'translation-ready-badge');
  assert.equal(/pending/i.test(readyView.badgeLabel), false);
  assert.equal(/pending/i.test(readyView.translationLabel), false);

  // 3. unavailable_mismatch — never displays mismatched briefEn even if populated
  const mismatchView = resolveBriefTranslationView(
    makeBrief({
      translateStatus: 'unavailable_mismatch',
      briefEn: 'Fever for 99 days.',
      translated: false,
      translationLabel: 'Translation unavailable (entity mismatch)',
    })
  );
  assert.equal(mismatchView.status, 'unavailable_mismatch');
  assert.equal(mismatchView.marathiText, 'दोन दिवसांपासून ताप आहे.');
  assert.equal(mismatchView.englishText, null);
  assert.equal(mismatchView.showEnglishBesideMarathi, false);
  assert.equal(mismatchView.testId, 'translation-mismatch-warning');
  assert.ok(mismatchView.warningText?.includes('Numbers or drug names'));

  // 4. unavailable — shows Marathi + non-blocking warning
  const unavailableView = resolveBriefTranslationView(
    makeBrief({
      translateStatus: 'unavailable',
      briefEn: null,
      translated: false,
      translationLabel: 'Translation unavailable',
    })
  );
  assert.equal(unavailableView.status, 'unavailable');
  assert.equal(unavailableView.marathiText, 'दोन दिवसांपासून ताप आहे.');
  assert.equal(unavailableView.englishText, null);
  assert.equal(unavailableView.showEnglishBesideMarathi, false);
  assert.equal(unavailableView.badgeLabel, 'Translation unavailable');
  assert.equal(unavailableView.testId, 'translation-unavailable-warning');
  assert.ok(
    unavailableView.warningText?.toLowerCase().includes('translation unavailable')
  );

  // 5. Defensive fallback: ready without briefEn degrades safely to unavailable
  const emptyReadyView = resolveBriefTranslationView(
    makeBrief({ translateStatus: 'ready', briefEn: '   ' })
  );
  assert.equal(emptyReadyView.status, 'unavailable');
  assert.equal(emptyReadyView.englishText, null);
});

test('applyTranslationReadyToBrief refreshes briefEn, translateStatus, translationLabel, and briefText', () => {
  const initial = makeBrief({
    translateStatus: 'pending',
    briefEn: null,
    translated: false,
  });

  const readyBrief = applyTranslationReadyToBrief(initial, {
    briefEn: 'Fever for 2 days.',
    translateStatus: 'ready',
    translateProvider: 'mock-translate',
  });
  assert.equal(readyBrief.translateStatus, 'ready');
  assert.equal(readyBrief.translated, true);
  assert.equal(readyBrief.briefEn, 'Fever for 2 days.');
  assert.equal(readyBrief.translateProvider, 'mock-translate');
  assert.equal(readyBrief.translationLabel, 'Machine-translated');
  assert.match(readyBrief.briefText, /^Machine-translated: Fever for 2 days\./);
  assert.equal(/pending/i.test(readyBrief.briefText), false);
  assert.equal(/pending/i.test(readyBrief.translationLabel), false);

  const mismatchBrief = applyTranslationReadyToBrief(readyBrief, {
    briefEn: 'Fever for 500 days.',
    translateStatus: 'unavailable_mismatch',
    translateProvider: 'mock-translate',
  });
  assert.equal(mismatchBrief.translateStatus, 'unavailable_mismatch');
  assert.equal(mismatchBrief.translated, false);
  assert.equal(mismatchBrief.briefEn, null);
  assert.equal(
    mismatchBrief.translationLabel,
    'Translation unavailable (entity mismatch)'
  );
  assert.equal(mismatchBrief.briefText.includes('500 days'), false);

  const unavailableBrief = applyTranslationReadyToBrief(initial, {
    briefEn: null,
    translateStatus: 'unavailable',
    translateProvider: 'pending',
  });
  assert.equal(unavailableBrief.translateStatus, 'unavailable');
  assert.equal(unavailableBrief.translated, false);
  assert.equal(unavailableBrief.briefEn, null);
  assert.equal(unavailableBrief.translationLabel, 'Translation unavailable');
  assert.match(unavailableBrief.briefText, /^Translation unavailable:/);
});

test('applyIntakeTranslationEventToSnapshot and QueueContext WS state update both session and mapped patient live', () => {
  const pendingBrief = makeBrief({ translateStatus: 'pending', briefEn: null });
  const initialSnap = makeSnapshot(pendingBrief);

  const translationEvent: WsEvent = {
    event: 'intake.translation_ready',
    sessionId: 'sess_01',
    ts: 1700000010,
    payload: {
      briefEn: 'Fever for 2 days.',
      translateStatus: 'ready',
      translateProvider: 'mock-translate',
    },
  };

  const updatedSnap = applyIntakeTranslationEventToSnapshot(
    initialSnap,
    translationEvent
  );
  assert.ok(updatedSnap.brief);
  assert.equal(updatedSnap.brief.translateStatus, 'ready');
  assert.equal(updatedSnap.brief.briefEn, 'Fever for 2 days.');
  assert.equal(updatedSnap.brief.translationLabel, 'Machine-translated');

  const emptySnapUpdated = applyIntakeTranslationEventToSnapshot(
    makeSnapshot(null),
    translationEvent
  );
  assert.equal(emptySnapUpdated.brief, null);

  // QueueContext WS state update across both sessionId and mapped patientId
  const mappings = { 'pt-meera': { sessionId: 'sess_01' } };
  let queueState: QueueBriefSyncState = {
    briefById: {},
    intakeStatusById: {},
    translationById: {},
  };

  queueState = applyWsEventToQueueBriefState(
    queueState,
    {
      event: 'intake.brief',
      sessionId: 'sess_01',
      ts: 1700000005,
      payload: pendingBrief,
    },
    mappings
  );
  assert.equal(queueState.briefById['sess_01']?.translateStatus, 'pending');
  assert.equal(queueState.briefById['pt-meera']?.translateStatus, 'pending');

  queueState = applyWsEventToQueueBriefState(
    queueState,
    translationEvent,
    mappings
  );
  assert.equal(queueState.briefById['sess_01']?.translateStatus, 'ready');
  assert.equal(queueState.briefById['pt-meera']?.translateStatus, 'ready');
  assert.equal(queueState.briefById['pt-meera']?.briefEn, 'Fever for 2 days.');
  assert.equal(
    queueState.briefById['pt-meera']?.translationLabel,
    'Machine-translated'
  );

  // mergeFresherClinicalBrief upgrades a local pending brief from QueueContext immediately
  const merged = mergeFresherClinicalBrief(
    pendingBrief,
    queueState.briefById['pt-meera']
  );
  assert.equal(merged?.translateStatus, 'ready');
  assert.equal(merged?.briefEn, 'Fever for 2 days.');

  // New intake.brief rev clears stale translation patch
  const rev2Pending = makeBrief({ rev: 2, translateStatus: 'pending', briefEn: null });
  queueState = applyWsEventToQueueBriefState(
    queueState,
    {
      event: 'intake.brief',
      sessionId: 'sess_01',
      ts: 1700000020,
      payload: rev2Pending,
    },
    mappings
  );
  assert.equal(queueState.briefById['pt-meera']?.rev, 2);
  assert.equal(queueState.briefById['pt-meera']?.translateStatus, 'pending');
  assert.equal(queueState.translationById['pt-meera'], undefined);
});
