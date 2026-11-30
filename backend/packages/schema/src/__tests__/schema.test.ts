// purpose: Unit tests verifying @vani/schema OpenAPI examples and problem+json error contracts.
import { describe, expect, it } from 'vitest';
import {
  buildOpenApiDocument,
  ClinicLoginResponseSchema,
  ConsentResponseSchema,
  CreateSessionResponseSchema,
  DashboardResponseSchema,
  DeleteSessionResponseSchema,
  DictionaryResponseSchema,
  EXAMPLE_RESPONSES,
  HealthResponseSchema,
  IntakeConfirmResponseSchema,
  IntakeOriginalResponseSchema,
  IntakeRefineResponseSchema,
  IntakeResponseSchema,
  PrescriptionVersionSchema,
  ProblemDetailsSchema,
  SessionSnapshotSchema,
  SttResponseSchema,
  TeachbackResultSchema,
  TemplateLibrarySchema,
} from '../index.js';

describe('@vani/schema contracts', () => {
  it('validates all canonical OpenAPI examples against their Zod schemas', () => {
    expect(ClinicLoginResponseSchema.parse(EXAMPLE_RESPONSES.clinicLogin).clinicId).toBe('clinic_demo_pune');
    expect(CreateSessionResponseSchema.parse(EXAMPLE_RESPONSES.createSession).sessionId).toBe('sess_demo_001');
    expect(SessionSnapshotSchema.parse(EXAMPLE_RESPONSES.sessionSnapshot).lang).toBe('mr-IN');
    expect(ConsentResponseSchema.parse(EXAMPLE_RESPONSES.consent).consentVersion).toBe('v1.0-mr');
    expect(SttResponseSchema.parse(EXAMPLE_RESPONSES.stt).provider).toBe('mock');
    expect(IntakeRefineResponseSchema.parse(EXAMPLE_RESPONSES.intakeRefine).state).toBe('awaiting_confirm');
    expect(IntakeConfirmResponseSchema.parse(EXAMPLE_RESPONSES.intakeConfirm).translateStatus).toBe('pending');
    expect(IntakeOriginalResponseSchema.parse(EXAMPLE_RESPONSES.intakeOriginal).sessionId).toBe('sess_demo_001');
    expect(IntakeResponseSchema.parse(EXAMPLE_RESPONSES.intake).brief.translated).toBe(false);
    expect(PrescriptionVersionSchema.parse(EXAMPLE_RESPONSES.rxLatest).summarySource).toBe('deterministic');
    expect(TeachbackResultSchema.parse(EXAMPLE_RESPONSES.teachback).pass).toBe(true);
    expect(DictionaryResponseSchema.parse(EXAMPLE_RESPONSES.dictionary).drugs.length).toBeGreaterThan(0);
    expect(TemplateLibrarySchema.parse(EXAMPLE_RESPONSES.templates).lang).toBe('mr-IN');
    expect(ProblemDetailsSchema.parse(EXAMPLE_RESPONSES.ttsNotIntegrated).status).toBe(501);
    expect(DashboardResponseSchema.parse(EXAMPLE_RESPONSES.dashboard).visits).toBe(1);
    expect(DeleteSessionResponseSchema.parse(EXAMPLE_RESPONSES.deleteSession).deleted).toBe(true);
    expect(HealthResponseSchema.parse(EXAMPLE_RESPONSES.health).ok).toBe(true);
  });

  it('builds OpenAPI 3.1 document with all 19 v2 endpoints', () => {
    const doc = buildOpenApiDocument();
    expect(Object.keys(doc.paths)).toHaveLength(19);
  });
});
