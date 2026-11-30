// purpose: Cloudflare Worker entrypoint exporting Hono fetch handler, cron retention purge handler, and SessionRoom DO.
import { Hono } from 'hono';
import { VaniDbRepo } from './db/repo.js';
import { devTraceRoutes, formatProvidersBanner } from './debug/index.js';
import type { AppEnv, Env } from './middleware/context.js';
import { corsMiddleware } from './middleware/cors.js';
import { onApiError, onNotFound } from './middleware/error.js';
import { createApp } from './routes/index.js';
import { emitToSessionRoom, nowEpochSec } from './routes/utils.js';

export { SessionRoom } from '@vani/session-room';

const coreApp = createApp();
export const app = new Hono<AppEnv>();

app.use('*', corsMiddleware());
app.onError(onApiError);
app.notFound(onNotFound);
app.use('/v1/health', async (c, next) => {
  await next();
  if (c.res && c.res.status === 200) {
    const providersBanner = formatProvidersBanner(c.env);
    try {
      c.res.headers.set('X-Vani-Providers', providersBanner);
    } catch {
      const headers = new Headers(c.res.headers);
      headers.set('X-Vani-Providers', providersBanner);
      c.res = new Response(c.res.body, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers,
      });
    }
  }
});
app.route('/dev', devTraceRoutes);
app.route('/', coreApp);

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    const repo = new VaniDbRepo(env.DB);
    const cutoff = nowEpochSec();
    const { deletedSessionIds } = await repo.purgeExpiredSessions(cutoff);
    if (deletedSessionIds.length > 0) {
      await Promise.allSettled(
        deletedSessionIds.map((sessionId) =>
          emitToSessionRoom(env, sessionId, {
            event: 'session.closed',
            sessionId,
            ts: cutoff,
            payload: { reason: 'expired' },
          })
        )
      );
    }
  },
};
