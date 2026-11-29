// purpose: Cloudflare Worker entrypoint exporting Hono fetch handler, cron retention purge handler, and SessionRoom DO.
import { VaniDbRepo } from './db/repo.js';
import type { Env } from './middleware/context.js';
import { createApp } from './routes/index.js';
import { emitToSessionRoom, nowEpochSec } from './routes/utils.js';

export { SessionRoom } from '@vani/session-room';

export const app = createApp();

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
