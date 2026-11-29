---
name: add-ws-event
description: Add a server-to-client SessionRoom WebSocket event across schema, DO, client hook, and docs.
---
# Add WebSocket Event Procedure
1. Add event name & payload schema to `WsEventSchema` in `packages/schema/src/events.ts`.
2. Update `docs/CONTRACTS/events.md` (name, direction `server -> client`, payload type).
3. Emit via `SessionRoom` (`workers/session-room/src/`) strictly after D1 commit.
4. Handle event in `useSessionSocket` (`packages/api-client/src/socket.ts`).

```ts
// purpose: typed WS broadcast skeleton
const evt = WsEventSchema.parse({ event: 'rx.locked', sessionId, ts: Math.floor(Date.now() / 1000), payload });
```
