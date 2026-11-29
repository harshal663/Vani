// purpose: Unit tests for doctor Safety Lock voice prohibition, spoken edit diff+undo, and red-flag/warning lock gating.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VOICE_LOCK_BLOCKED_MESSAGE,
  createDebouncedPrescriptionParser,
  detectVoiceApprovalCommand,
  evaluateSafetyLockState,
  parsedCardsToMedicationItems,
  processDictationText,
  undoSpokenEditCards,
  validateMedicationItemsWithParser,
  type ParsePrescriptionResult,
} from '../dictationSource';

test('voice lock commands trigger VOICE_LOCK_PROHIBITED and never produce lockable output', () => {
  const prohibitedCommands = [
    'confirm and send',
    'approve and send',
    'lock prescription',
    'lock rx',
    'send prescription',
    'approve prescription',
    'confirm and approve',
    'submit prescription',
    'sign and send',
    'approve kardo',
    'lock kardo',
  ];

  let lockCalled = false;
  const neverLock = () => {
    lockCalled = true;
  };

  for (const phrase of prohibitedCommands) {
    assert.equal(
      detectVoiceApprovalCommand(phrase),
      true,
      `Expected detectVoiceApprovalCommand("${phrase}") to be true`
    );

    const outcome = processDictationText(phrase, []);
    assert.equal(outcome.blockedVoiceLock, true, `Expected blockedVoiceLock for "${phrase}"`);
    assert.ok(
      outcome.voiceLockMessage?.includes('VOICE_LOCK_PROHIBITED'),
      `Expected VOICE_LOCK_PROHIBITED in message for "${phrase}"`
    );
    assert.ok(
      outcome.voiceLockMessage?.includes('Ctrl+Enter'),
      `Expected Ctrl+Enter guidance in message for "${phrase}"`
    );
    assert.equal(outcome.voiceLockMessage, VOICE_LOCK_BLOCKED_MESSAGE);
    assert.equal(outcome.parseResult, null);
    assert.equal(outcome.editResult, null);

    const captured: ParsePrescriptionResult[] = [];
    const debounced = createDebouncedPrescriptionParser((res) => {
      captured.push(res);
      if (!res.isVoiceApprovalAttempt && res.canLock) {
        neverLock();
      }
    });
    const flushed = debounced.flush(phrase);
    assert.equal(flushed.isVoiceApprovalAttempt, true);
    assert.equal(flushed.cards.length, 0);
    assert.equal(captured[0]?.isVoiceApprovalAttempt, true);
  }

  assert.equal(lockCalled, false);
  assert.equal(
    detectVoiceApprovalCommand('Paracetamol 500mg 1-0-1 after food 5 days'),
    false
  );
});

test('spoken edit produces diff chip and undo reverts prescription cards', () => {
  const initial = processDictationText(
    'Paracetamol 500mg 1-0-1 after food 5 days',
    []
  );
  assert.equal(initial.blockedVoiceLock, false);
  assert.ok(initial.parseResult);
  assert.equal(initial.parseResult.cards.length, 1);
  assert.equal(initial.parseResult.cards[0]?.days, 5);

  const initialCards = initial.parseResult.cards;
  const initialMeds = parsedCardsToMedicationItems(initialCards);

  const edited = processDictationText(
    'Vani, change paracetamol to 3 days',
    initialCards
  );
  assert.equal(edited.blockedVoiceLock, false);
  assert.ok(edited.editResult);
  assert.equal(edited.editResult.applied, true);
  assert.ok(edited.editResult.diffChip);
  assert.match(edited.editResult.diffChip.drugName, /Paracetamol/i);
  assert.match(edited.editResult.diffChip.summary, /5.*3d/);
  assert.equal(edited.editResult.cards[0]?.days, 3);

  const editedMeds = parsedCardsToMedicationItems(
    edited.editResult.cards,
    initialMeds
  );
  assert.equal(editedMeds[0]?.duration, '3 days');

  const reverted = undoSpokenEditCards(edited.editResult.undoSnapshot, editedMeds);
  assert.ok(reverted);
  assert.equal(reverted.cards[0]?.days, 5);
  assert.equal(reverted.items[0]?.duration, '5 days');
});

test('red flag and unacknowledged warnings block Safety Lock', () => {
  // 1. Incomplete drug (missing strength, frequency, food, duration) -> red flag blocks lock
  const incomplete = validateMedicationItemsWithParser([
    {
      id: 'med-1',
      medicineName: 'Paracetamol',
      dosage: '',
      frequency: '',
      duration: '',
      specialNotes: '',
    },
  ]);
  const incompleteSafety = evaluateSafetyLockState({
    cards: incomplete.cards,
    rxItemsCount: incomplete.rxItems.length,
    namedItemCount: 1,
    unresolvedAllergies: 0,
    acknowledgedDuplicateDrugIds: {},
  });
  assert.equal(incompleteSafety.hasRedFlags, true);
  assert.equal(incompleteSafety.canLock, false);

  // 2. Unknown drug -> red flag blocks lock
  const unknown = validateMedicationItemsWithParser([
    {
      id: 'med-2',
      medicineName: 'XyzUnknownDrug',
      dosage: '500 mg',
      frequency: '1-0-1',
      duration: '5 days',
      specialNotes: 'After food',
    },
  ]);
  const unknownSafety = evaluateSafetyLockState({
    cards: unknown.cards,
    rxItemsCount: unknown.rxItems.length,
    namedItemCount: 1,
    unresolvedAllergies: 0,
    acknowledgedDuplicateDrugIds: {},
  });
  assert.equal(unknownSafety.hasRedFlags, true);
  assert.equal(unknownSafety.canLock, false);

  // 3. Valid complete item -> canLock true
  const valid = validateMedicationItemsWithParser([
    {
      id: 'med-3',
      medicineName: 'Paracetamol',
      dosage: '500 mg',
      frequency: '1-0-1',
      duration: '5 days',
      specialNotes: 'After food',
    },
  ]);
  const validSafety = evaluateSafetyLockState({
    cards: valid.cards,
    rxItemsCount: valid.rxItems.length,
    namedItemCount: 1,
    unresolvedAllergies: 0,
    acknowledgedDuplicateDrugIds: {},
  });
  assert.equal(validSafety.hasRedFlags, false);
  assert.equal(validSafety.canLock, true);

  // 4. Unresolved allergy -> blocks lock
  const allergyBlocked = evaluateSafetyLockState({
    cards: valid.cards,
    rxItemsCount: valid.rxItems.length,
    namedItemCount: 1,
    unresolvedAllergies: 1,
    acknowledgedDuplicateDrugIds: {},
  });
  assert.equal(allergyBlocked.hasUnacknowledgedWarnings, true);
  assert.equal(allergyBlocked.canLock, false);

  // 5. Duplicate drug warning -> blocks lock until acknowledged
  const duplicate = validateMedicationItemsWithParser([
    {
      id: 'med-4a',
      medicineName: 'Paracetamol',
      dosage: '500 mg',
      frequency: '1-0-1',
      duration: '5 days',
      specialNotes: 'After food',
    },
    {
      id: 'med-4b',
      medicineName: 'Paracetamol',
      dosage: '500 mg',
      frequency: '0-0-1',
      duration: '3 days',
      specialNotes: 'After food',
    },
  ]);
  const dupUnack = evaluateSafetyLockState({
    cards: duplicate.cards,
    rxItemsCount: duplicate.rxItems.length,
    namedItemCount: 2,
    unresolvedAllergies: 0,
    acknowledgedDuplicateDrugIds: {},
  });
  assert.equal(dupUnack.unacknowledgedDuplicateDrugIds.length, 1);
  assert.equal(dupUnack.hasUnacknowledgedWarnings, true);
  assert.equal(dupUnack.canLock, false);

  const dupDrugId = dupUnack.unacknowledgedDuplicateDrugIds[0]!;
  const dupAcked = evaluateSafetyLockState({
    cards: duplicate.cards,
    rxItemsCount: duplicate.rxItems.length,
    namedItemCount: 2,
    unresolvedAllergies: 0,
    acknowledgedDuplicateDrugIds: { [dupDrugId]: true },
  });
  assert.equal(dupAcked.unacknowledgedDuplicateDrugIds.length, 0);
  assert.equal(dupAcked.canLock, true);
});
