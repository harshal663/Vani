import { describe, expect, it } from 'vitest';
import {
  applyPatientImprovement,
  interpretPatientTranscript,
} from '@vani/patient-intelligence';
import { parsePrescription } from '@vani/parser';
import {
  computeTeachbackProgress,
  evaluateTeachbackAnswer,
  generateTeachbackQuestions,
} from '@vani/teachback';
import { renderApprovedPrescriptionSummaryMarathi } from '@vani/templates';

describe('Patient Information Intelligence Engine', () => {
  it('preserves symptoms, negation, duration, allergies, and marks missing fields unknown without fabricating', () => {
    const res = interpretPatientTranscript(
      'मला २ दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही. पेनिसिलिनची अ‍ॅलर्जी आहे.'
    );
    expect(res.explicitlyReportedDuration).toBe('2 दिवसांपासून');
    expect(res.explicitlyReportedSymptoms.some((s) => s.normalizedKey === 'fever' && !s.negated)).toBe(true);
    expect(res.explicitlyReportedSymptoms.some((s) => s.normalizedKey === 'headache' && !s.negated)).toBe(true);
    expect(res.explicitlyReportedSymptoms.some((s) => s.normalizedKey === 'nausea_vomiting' && s.negated)).toBe(true);
    expect(res.patientReportedAllergies).toContain('पेनिसिलिन');
    expect(res.unknownFields).toContain('patientReportedCurrentMedicines');
    expect(res.draftStatus).toBe('READY_FOR_APPROVAL');
  });

  it('preserves uncertainty without turning uncertain statements into confirmed facts', () => {
    const res = interpretPatientTranscript('कदाचित मला खोकला वाटतोय, नक्की माहित नाही.');
    const cough = res.explicitlyReportedSymptoms.find((s) => s.normalizedKey === 'cough');
    expect(cough?.uncertain).toBe(true);
    expect(res.interpretationWarnings.length).toBeGreaterThan(0);
    expect(res.unknownFields).toContain('explicitlyReportedDuration');
  });

  it('never silently merges contradictory IMPROVE corrections and asks for clarification', () => {
    const initial = interpretPatientTranscript('मला तीन दिवसांपासून ताप आहे.');
    const improved = applyPatientImprovement(initial, 'मला ताप नाही.', 'APPEND');
    expect(improved.needsClarification).toBe(true);
    expect(improved.clarificationPromptMarathi).toBeTruthy();
    expect(improved.interpretation.draftStatus).toBe('NEEDS_CLARIFICATION');
  });

  it('allows explicit REPLACE_ALL to resolve contradictions cleanly', () => {
    const initial = interpretPatientTranscript('मला तीन दिवसांपासून ताप आहे.');
    const replaced = applyPatientImprovement(initial, 'मला चार दिवसांपासून फक्त खोकला आहे, ताप नाही.', 'REPLACE_ALL');
    expect(replaced.needsClarification).toBe(false);
    expect(replaced.interpretation.draftStatus).toBe('READY_FOR_APPROVAL');
    expect(replaced.interpretation.explicitlyReportedDuration).toBe('चार दिवसांपासून');
  });
});

describe('Deterministic Teach-Back Engine & Marathi Templates', () => {
  const approvedItem = parsePrescription('Tab Paracetamol 500mg 1 tablet 1-0-1 after food for 5 days').items[0]!;

  it('renders Marathi instructions strictly from approved structured prescription items', () => {
    const rendered = renderApprovedPrescriptionSummaryMarathi([approvedItem]);
    expect(rendered.instructions).toHaveLength(1);
    expect(rendered.instructions[0]!.marathiText).toContain('पॅरासिटामॉल');
    expect(rendered.instructions[0]!.marathiText).toContain('जेवणानंतर');
    expect(rendered.instructions[0]!.marathiText).toContain('5 दिवस');
  });

  it('generates teach-back questions exclusively from approved fields', () => {
    const questions = generateTeachbackQuestions([approvedItem]);
    const categories = questions.map((q) => q.category);
    expect(categories).toEqual(['PRESCRIBED_QUANTITY', 'TIMING', 'FOOD_RELATION', 'DURATION']);
    expect(questions.every((q) => q.touchOptions.length >= 2)).toBe(true);
  });

  it('evaluates Marathi synonyms, Devanagari digits, negation, contradiction, incomplete timing, and uncertain STT deterministically', () => {
    const questions = generateTeachbackQuestions([approvedItem]);
    const qtyQ = questions.find((q) => q.category === 'PRESCRIBED_QUANTITY')!;
    const timingQ = questions.find((q) => q.category === 'TIMING')!;
    const foodQ = questions.find((q) => q.category === 'FOOD_RELATION')!;
    const durationQ = questions.find((q) => q.category === 'DURATION')!;

    // Correct Marathi word for quantity
    const qtyOk = evaluateTeachbackAnswer({
      expectedAnswer: qtyQ.expectedAnswer,
      approvedInstructionMarathi: qtyQ.approvedInstructionMarathi,
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: 'एक गोळी',
      recognitionConfidence: 0.95,
    });
    expect(qtyOk.outcome).toBe('CORRECT_FIRST_ATTEMPT');

    // Incomplete timing (only morning when morning + night required) -> NOT correct
    const timingIncomplete = evaluateTeachbackAnswer({
      expectedAnswer: timingQ.expectedAnswer,
      approvedInstructionMarathi: timingQ.approvedInstructionMarathi,
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: 'सकाळी',
      recognitionConfidence: 0.92,
    });
    expect(timingIncomplete.outcome).toBe('INCORRECT_RETRY');

    // Complete Marathi timing -> verified after explanation
    const timingOk = evaluateTeachbackAnswer({
      expectedAnswer: timingQ.expectedAnswer,
      approvedInstructionMarathi: timingQ.approvedInstructionMarathi,
      currentAttemptCount: 1,
      inputMode: 'voice',
      rawAnswerText: 'सकाळी आणि रात्री',
      recognitionConfidence: 0.94,
    });
    expect(timingOk.outcome).toBe('CORRECT_AFTER_EXPLANATION');

    // Contradictory food answer -> rejected
    const foodContradict = evaluateTeachbackAnswer({
      expectedAnswer: foodQ.expectedAnswer,
      approvedInstructionMarathi: foodQ.approvedInstructionMarathi,
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: 'जेवणापूर्वी आणि जेवणानंतर',
      recognitionConfidence: 0.9,
    });
    expect(foodContradict.outcome).toBe('INCORRECT_RETRY');

    // Negated food answer -> rejected
    const foodNegated = evaluateTeachbackAnswer({
      expectedAnswer: foodQ.expectedAnswer,
      approvedInstructionMarathi: foodQ.approvedInstructionMarathi,
      currentAttemptCount: 1,
      inputMode: 'voice',
      rawAnswerText: 'जेवणानंतर नाही',
      recognitionConfidence: 0.9,
    });
    expect(foodNegated.outcome).toBe('HUMAN_ASSISTANCE_REQUIRED');
    expect(foodNegated.contactClinicianOffer).toBe(true);

    // Uncertain STT confidence (< 0.6) -> UNCERTAIN_RECOGNITION without incrementing misunderstanding attempt count
    const uncertain = evaluateTeachbackAnswer({
      expectedAnswer: durationQ.expectedAnswer,
      approvedInstructionMarathi: durationQ.approvedInstructionMarathi,
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: '५ दिवस',
      recognitionConfidence: 0.42,
    });
    expect(uncertain.outcome).toBe('UNCERTAIN_RECOGNITION');
    expect(uncertain.newAttemptCount).toBe(0);

    // Devanagari digit duration -> correct
    const durOk = evaluateTeachbackAnswer({
      expectedAnswer: durationQ.expectedAnswer,
      approvedInstructionMarathi: durationQ.approvedInstructionMarathi,
      currentAttemptCount: 0,
      inputMode: 'voice',
      rawAnswerText: '५ दिवस',
      recognitionConfidence: 0.95,
    });
    expect(durOk.outcome).toBe('CORRECT_FIRST_ATTEMPT');
  });

  it('never declares full understanding while any question remains unresolved or needs human assistance', () => {
    const partial = computeTeachbackProgress([
      'VERIFIED_FIRST_ATTEMPT',
      'VERIFIED_AFTER_EXPLANATION',
      'HUMAN_ASSISTANCE_REQUIRED',
      'VERIFIED_FIRST_ATTEMPT',
    ]);
    expect(partial.fullyUnderstood).toBe(false);
    expect(partial.humanAssistanceRequired).toBe(1);

    const complete = computeTeachbackProgress([
      'VERIFIED_FIRST_ATTEMPT',
      'VERIFIED_AFTER_EXPLANATION',
    ]);
    expect(complete.fullyUnderstood).toBe(true);
    expect(complete.percentVerified).toBe(100);
  });
});
