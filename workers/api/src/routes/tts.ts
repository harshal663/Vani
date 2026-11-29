// purpose: Deferred TTS endpoint returning 501 NOT_INTEGRATED application/problem+json.
import { Hono } from 'hono';
import { EXAMPLE_RESPONSES } from '@vani/schema';
import type { AppEnv } from '../middleware/context.js';

export const ttsRoutes = new Hono<AppEnv>();

ttsRoutes.post('/tts', () => {
  return new Response(JSON.stringify(EXAMPLE_RESPONSES.ttsNotIntegrated), {
    status: 501,
    headers: {
      'Content-Type': 'application/problem+json',
    },
  });
});
