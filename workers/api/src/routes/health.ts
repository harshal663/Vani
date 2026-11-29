// purpose: Liveness check route handler for GET /v1/health.
import { Hono } from 'hono';
import { EXAMPLE_RESPONSES, HealthResponseSchema } from '@vani/schema';
import type { AppEnv } from '../middleware/context.js';

export const healthRoutes = new Hono<AppEnv>();

function parseSttLanguages(raw: string | undefined): string[] {
  if (!raw) return [...EXAMPLE_RESPONSES.health.sttLanguages];
  const list = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return list.length > 0 ? list : [...EXAMPLE_RESPONSES.health.sttLanguages];
}

healthRoutes.get('/health', (c) => {
  const payload = HealthResponseSchema.parse({
    ok: true as const,
    sttProvider: c.env?.STT_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.sttProvider,
    refineProvider: c.env?.REFINE_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.refineProvider,
    ttsEnabled: c.env?.TTS_ENABLED === 'true',
    translateProvider: c.env?.TRANSLATE_PROVIDER?.trim() || EXAMPLE_RESPONSES.health.translateProvider,
    sttLanguages: parseSttLanguages(c.env?.STT_LANGUAGES),
    ts: Math.floor(Date.now() / 1000),
  });
  return c.json(payload, 200);
});
