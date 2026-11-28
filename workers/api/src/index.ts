import { Hono } from 'hono';
import { nowIso } from '@vani/shared';
import { API_PREFIX } from '@vani/schema';
import { SessionRoom } from '../../session-room/src/durable-object.js';
import { parseRuntimeConfig, type VaniEnv } from './config/env.js';
import { requestIdMiddleware, type AppVariables } from './middleware/context.js';
import { corsMiddleware } from './middleware/cors.js';
import { handleAppError } from './middleware/error-handler.js';
import { createBodyLimitMiddleware, createRateLimitMiddleware } from './middleware/limits.js';
import { VaniRepository } from './repositories/db.js';
import { createAgentRoutes } from './routes/agent.js';
import { createDoctorAndPrescriptionRoutes } from './routes/doctor.js';
import { createHealthAndAuthRoutes } from './routes/health-and-auth.js';
import { createPatientRoutes } from './routes/patient.js';
import { createSessionRoutes } from './routes/sessions.js';
import { createSupportingRoutes } from './routes/supporting.js';

export { SessionRoom };
export type { VaniEnv } from './config/env.js';

export interface CreateAppOptions {
  maxBodyBytes?: number;
  disableRateLimit?: boolean;
}

export function createVaniApp(options: CreateAppOptions = {}) {
  const app = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();

  app.use('*', requestIdMiddleware);
  app.use('*', async (c, next) => {
    c.set('config', parseRuntimeConfig(c.env));
    await next();
  });
  app.use('*', corsMiddleware);
  if (!options.disableRateLimit) {
    app.use('*', createRateLimitMiddleware());
  }
  app.use('*', createBodyLimitMiddleware(options.maxBodyBytes));

  const v1 = new Hono<{ Bindings: VaniEnv; Variables: AppVariables }>();
  v1.route('/', createHealthAndAuthRoutes());
  v1.route('/', createSessionRoutes());
  v1.route('/', createPatientRoutes());
  v1.route('/', createDoctorAndPrescriptionRoutes());
  v1.route('/', createAgentRoutes());
  v1.route('/', createSupportingRoutes());

  app.route(API_PREFIX, v1);

  app.notFound((c) => {
    return c.json(
      {
        success: false as const,
        error: {
          code: 'NOT_FOUND',
          message: `Route ${c.req.method} ${c.req.path} was not found.`,
          retryable: false,
          details: [],
        },
        meta: { requestId: c.get('requestId') ?? 'req_unknown' },
      },
      404
    );
  });

  app.onError(handleAppError);

  return app;
}

const defaultApp = createVaniApp();

export default {
  fetch(request: Request, env: VaniEnv, ctx?: unknown) {
    return defaultApp.fetch(request, env, ctx as never);
  },
  async scheduled(_controller: unknown, env: VaniEnv) {
    const repo = new VaniRepository(env.DB);
    await repo.cleanupExpiredRetention(nowIso());
  },
};
