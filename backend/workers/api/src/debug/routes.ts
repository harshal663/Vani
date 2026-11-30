// purpose: Dev-only GET /dev/trace/:sessionId route gated by DEBUG_TRACE==='true' and doctor auth.
import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import { getRepo } from '../routes/utils.js';
import { getSessionTrace, isDebugTraceEnabled } from './trace.js';

export const devTraceRoutes = new Hono<AppEnv>();

const runDoctorAuth = requireAuth(['doctor']);

devTraceRoutes.get('/trace/:sessionId', async (c) => {
  if (!isDebugTraceEnabled(c.env)) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Not Found',
      detail: `Route ${c.req.method} ${c.req.path} was not found.`,
    });
  }

  await runDoctorAuth(c, async () => undefined);
  const auth = c.get('auth');
  if (!auth || auth.role !== 'doctor') {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Doctor role is required to access dev pipeline traces.',
    });
  }

  const sessionId = c.req.param('sessionId');
  let sessionClinicId: string | null = null;
  let sessionExists = false;

  if (c.env?.DB && typeof c.env.DB.prepare === 'function') {
    const session = await getRepo(c.env).getSessionById(sessionId);
    if (session) {
      sessionExists = true;
      sessionClinicId = session.clinicId;
      if (session.clinicId !== auth.clinicId) {
        throw new ApiError({
          code: 'FORBIDDEN',
          title: 'Forbidden',
          detail: 'Cross-clinic access to session trace is prohibited.',
        });
      }
    }
  }

  const trace = getSessionTrace(c.env, sessionId, sessionExists ? sessionClinicId : null);
  if (trace?.clinicId && trace.clinicId !== auth.clinicId) {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Cross-clinic access to session trace is prohibited.',
    });
  }

  if (!trace) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Trace Not Found',
      detail: `Session "${sessionId}" was not found.`,
    });
  }

  return c.json(trace, 200, {
    'Cache-Control': 'no-store',
  });
});
