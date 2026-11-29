// purpose: Hono /v1 router assembly wiring CORS, error handling, and all 18 OpenAPI paths.
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/context.js';
import { corsMiddleware } from '../middleware/cors.js';
import { onApiError, onNotFound } from '../middleware/error.js';
import { catalogRoutes } from './catalog.js';
import { clinicRoutes } from './clinics.js';
import { dashboardRoutes } from './dashboard.js';
import { healthRoutes } from './health.js';
import { rxRoutes } from './rx.js';
import { sessionRoutes } from './sessions.js';
import { ttsRoutes } from './tts.js';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', corsMiddleware());
  app.onError(onApiError);
  app.notFound(onNotFound);

  const v1 = new Hono<AppEnv>();
  v1.route('/', healthRoutes);
  v1.route('/', clinicRoutes);
  v1.route('/', sessionRoutes);
  v1.route('/', rxRoutes);
  v1.route('/', catalogRoutes);
  v1.route('/', ttsRoutes);
  v1.route('/', dashboardRoutes);

  app.route('/v1', v1);
  return app;
}
