// purpose: Entrypoint exporting SessionRoom Durable Object and in-memory test namespace helpers.
import { makeProblemDetails } from '@vani/schema';

export { SessionRoom } from './durable-object.js';
export type { SessionRole, SessionRoomEnv, SessionRoomOptions, SttBudgetResult } from './durable-object.js';
export {
  InMemoryDurableObjectState,
  InMemoryDurableObjectStorage,
  InMemorySessionRoomNamespace,
  InMemorySessionRoomStub,
} from './in-memory.js';
export type { InMemoryDurableObjectId } from './in-memory.js';
export { InMemoryWebSocket, createInMemoryWebSocketPair } from './ws-pair.js';
export type {
  DurableObjectStateLike,
  DurableObjectStorageLike,
  SqlStorageCursorLike,
  SqlStorageLike,
  WebSocketLike,
} from './ws-pair.js';

export default {
  async fetch(request: Request): Promise<Response> {
    const body = makeProblemDetails({
      code: 'NOT_FOUND',
      title: 'Not Found',
      detail: 'Direct HTTP requests to SessionRoom worker are not exposed; route via API Worker.',
      instance: new URL(request.url).pathname,
    });
    return new Response(JSON.stringify(body), {
      status: body.status,
      headers: { 'Content-Type': 'application/problem+json' },
    });
  },
};
