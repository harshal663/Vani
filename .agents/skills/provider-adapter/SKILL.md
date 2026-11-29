---
name: provider-adapter
description: Implement a Port + Mock/Live Adapter + Factory with zero route coupling.
---
# Provider Adapter Procedure
1. Define port interface in `workers/api/src/providers/ports.ts` (`SttPort`, `TranslatePort`, `TtsPort`).
2. Implement adapter (`MockStt`, `MetaMuseStt`, `PassthroughTranslate`, `NullTts`) in its own file.
3. Stream `ReadableStream` directly to upstream; never buffer `arrayBuffer()` or base64 in Workers.
4. Select adapter solely via env factory (`STT_PROVIDER`, `TRANSLATE_PROVIDER`, `TTS_ENABLED`).
5. Add unit/contract tests with mocked `fetch`; gate live calls behind `META_API_KEY`.
