# Vani WebSocket Events (`SessionRoom`)

Direction: **Server → Client only** (all writes happen over REST).

| Event Name | Direction | Payload Type | Description |
| --- | --- | --- | --- |
| `session.state` | Server → Client | `SessionSnapshot` | Sent on WebSocket connect/reconnect and state changes |
| `intake.state` | Server → Client | `{ state, rev, retries, message? }` | Notifies doctor when patient is refining/confirming (`"patient is confirming"`) |
| `intake.brief` | Server → Client | `ClinicalBrief` | Sent when confirmed, edited, or timed-out intake brief is delivered |
| `intake.translation_ready` | Server → Client | `{ briefEn, translateStatus, translateProvider }` | Sent when asynchronous or revealed translation finishes |
| `rx.locked` | Server → Client | `PrescriptionVersion` | Sent strictly after `POST /v1/sessions/:id/rx/lock` commits to D1 |
| `teachback.result` | Server → Client | `TeachbackResult` | Sent after `POST /v1/sessions/:id/teachback` stores an attempt |
| `session.closed` | Server → Client | `{ reason: string }` | Sent on deletion, expiry, or DO idle alarm |
