// purpose: Clinic passcode login route handler backed by D1 clinic/doctor lookup and HMAC-SHA256 tokens.
import { Hono } from 'hono';
import { ClinicLoginRequestSchema } from '@vani/schema';
import {
  sha256Hex,
  signDoctorToken,
  timingSafeEqualHex,
  timingSafeEqualSecret,
} from '../middleware/auth.js';
import type { AppEnv } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import { getRepo, nowEpochSec, parseJsonBody } from './utils.js';

export const clinicRoutes = new Hono<AppEnv>();

clinicRoutes.post('/clinics/login', async (c) => {
  const body = await parseJsonBody(c, ClinicLoginRequestSchema);
  const sessionSecret = c.env?.SESSION_SECRET;
  if (!sessionSecret) {
    throw new ApiError({
      code: 'INTERNAL_ERROR',
      title: 'Server Misconfigured',
      detail: 'SESSION_SECRET is not configured.',
    });
  }

  const repo = getRepo(c.env);
  const clinic = await repo.getClinicById(body.clinicId);
  if (!clinic) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Clinic Not Found',
      detail: `Clinic "${body.clinicId}" was not found.`,
    });
  }

  const candidateHash = await sha256Hex(body.passcode);
  const matchesDbHash = timingSafeEqualHex(candidateHash, clinic.passcodeHash.toLowerCase());
  const demoPasscode = c.env?.CLINIC_DEMO_PASSCODE;
  const matchesDemoOverride =
    clinic.id.startsWith('clinic_demo_') && demoPasscode
      ? await timingSafeEqualSecret(body.passcode, demoPasscode)
      : false;

  if (!matchesDbHash && !matchesDemoOverride) {
    throw new ApiError({
      code: 'UNAUTHORIZED',
      title: 'Invalid Passcode',
      detail: 'Clinic passcode is incorrect.',
    });
  }

  const doctor = await repo.resolveDoctorForClinic(clinic.id, body.doctorId);
  if (!doctor) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Doctor Not Found',
      detail: body.doctorId
        ? `Doctor "${body.doctorId}" was not found in clinic "${clinic.id}".`
        : `No doctor is registered for clinic "${clinic.id}".`,
    });
  }

  const { token, expiresAt } = await signDoctorToken(
    {
      clinicId: clinic.id,
      doctorId: doctor.id,
      displayName: doctor.displayName,
    },
    sessionSecret
  );

  await repo.writeAudit({
    clinicId: clinic.id,
    actorRole: 'doctor',
    actorId: doctor.id,
    event: 'clinic.login',
    at: nowEpochSec(),
  });

  return c.json(
    {
      token,
      clinicId: clinic.id,
      doctorId: doctor.id,
      displayName: doctor.displayName,
      expiresAt,
    },
    200
  );
});
