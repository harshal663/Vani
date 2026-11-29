// purpose: Generate deterministic WAV test fixtures under tests/fixtures/wav and verify streaming validation.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ELEVEN_MINUTES_TOTAL_BYTES,
  THIRTY_ONE_MB_TOTAL_BYTES,
  buildDeterministicLargeFixtureStream,
  buildDeterministicWavBytes,
  makeStreamFromBytes,
  type FixtureExpectation,
} from '../tests/fixtures/wav/stream-builder.js';
import { isSttError, validateWavStream } from '../backend/workers/api/src/providers/stt/index.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(SCRIPT_DIR, '../tests/fixtures/wav');

interface FixtureSpec {
  name: string;
  storage: 'file' | 'stream';
  expectedStatus: 200 | 400 | 413;
  expectedCode: string | null;
  expectedReason: string | null;
  expectedSampleRate: 16000 | 24000 | null;
  expectedDurationSec: number | null;
  description: string;
}

const FIXTURE_SPECS: readonly FixtureSpec[] = [
  {
    name: 'valid-16k-mono-pcm16',
    storage: 'file',
    expectedStatus: 200,
    expectedCode: null,
    expectedReason: null,
    expectedSampleRate: 16000,
    expectedDurationSec: 0.5,
    description: 'Valid 16 kHz mono 16-bit PCM WAV (0.5s)',
  },
  {
    name: 'valid-24k-mono-pcm16',
    storage: 'file',
    expectedStatus: 200,
    expectedCode: null,
    expectedReason: null,
    expectedSampleRate: 24000,
    expectedDurationSec: 0.5,
    description: 'Valid 24 kHz mono 16-bit PCM WAV (0.5s)',
  },
  {
    name: 'valid-with-LIST-chunk',
    storage: 'file',
    expectedStatus: 200,
    expectedCode: null,
    expectedReason: null,
    expectedSampleRate: 16000,
    expectedDurationSec: 0.5,
    description: 'Valid 16 kHz mono PCM16 WAV with LIST and JUNK chunks before data',
  },
  {
    name: 'stereo',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'channels',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Invalid stereo (2-channel) 16 kHz PCM16 WAV',
  },
  {
    name: 'pcm8',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'bit_depth',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Invalid 8-bit PCM WAV',
  },
  {
    name: 'float32',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'format',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Invalid IEEE float32 (audioFormat=3) WAV',
  },
  {
    name: '44100hz',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'rate',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Invalid 44100 Hz sample rate mono PCM16 WAV',
  },
  {
    name: '11-minutes',
    storage: 'stream',
    expectedStatus: 413,
    expectedCode: 'STT_TOO_LONG',
    expectedReason: null,
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Deterministic 660s (11-minute) 16 kHz mono PCM16 WAV stream (<32 MB, >600s)',
  },
  {
    name: 'lying-header',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'lying_header',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'WAV header claims 100,000 data bytes while Content-Length is 1,044 bytes',
  },
  {
    name: 'truncated-header',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'container',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'Truncated 20-byte WAV header',
  },
  {
    name: 'webm-bytes-named-wav',
    storage: 'file',
    expectedStatus: 400,
    expectedCode: 'STT_BAD_AUDIO',
    expectedReason: 'container',
    expectedSampleRate: null,
    expectedDurationSec: null,
    description: 'WebM/EBML magic bytes masquerading as .wav',
  },
  {
    name: 'silence-only',
    storage: 'file',
    expectedStatus: 200,
    expectedCode: null,
    expectedReason: null,
    expectedSampleRate: 16000,
    expectedDurationSec: 0.5,
    description: 'Valid 16 kHz mono PCM16 WAV containing all-zero silence samples',
  },
  {
    name: '31-MB-boundary',
    storage: 'stream',
    expectedStatus: 200,
    expectedCode: null,
    expectedReason: null,
    expectedSampleRate: 24000,
    expectedDurationSec: 590,
    description: 'Deterministic 31.0 MiB (<=32 MB) 24 kHz 590s WAV + trailing JUNK streamed cleanly',
  },
];

async function hashAndVerifyStream(stream: ReadableStream<Uint8Array>): Promise<{ sha256: string; byteCount: number }> {
  const hash = createHash('sha256');
  let byteCount = 0;
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      hash.update(value);
      byteCount += value.byteLength;
    }
  }
  return { sha256: hash.digest('hex'), byteCount };
}

async function verifySpec(
  spec: FixtureSpec,
  streamFactory: () => { stream: ReadableStream<Uint8Array>; contentLength: number }
): Promise<void> {
  const { stream, contentLength } = streamFactory();
  if (spec.expectedStatus === 200) {
    const validated = await validateWavStream(stream, { contentLength });
    if (validated.meta.sampleRate !== spec.expectedSampleRate) {
      throw new Error(`${spec.name}: expected sampleRate=${spec.expectedSampleRate}, got ${validated.meta.sampleRate}`);
    }
    if (validated.meta.durationSec !== spec.expectedDurationSec) {
      throw new Error(`${spec.name}: expected durationSec=${spec.expectedDurationSec}, got ${validated.meta.durationSec}`);
    }
    const drained = await hashAndVerifyStream(validated.stream);
    if (drained.byteCount !== contentLength) {
      throw new Error(`${spec.name}: drained ${drained.byteCount} bytes != ${contentLength}`);
    }
    return;
  }

  try {
    await validateWavStream(stream, { contentLength });
    throw new Error(`${spec.name}: expected validation failure ${spec.expectedCode} but succeeded`);
  } catch (err) {
    if (!isSttError(err)) {
      throw err;
    }
    if (err.code !== spec.expectedCode || err.status !== spec.expectedStatus) {
      throw new Error(
        `${spec.name}: expected ${spec.expectedCode}/${spec.expectedStatus}, got ${err.code}/${err.status}`
      );
    }
    if (spec.expectedReason && err.reason !== spec.expectedReason) {
      throw new Error(`${spec.name}: expected reason=${spec.expectedReason}, got ${err.reason}`);
    }
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const expectations: FixtureExpectation[] = [];

  for (const spec of FIXTURE_SPECS) {
    if (spec.storage === 'file') {
      const bytes = buildDeterministicWavBytes(spec.name);
      const fileName = `${spec.name}.wav`;
      const outPath = resolve(OUT_DIR, fileName);
      writeFileSync(outPath, bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');

      await verifySpec(spec, () => ({
        stream: makeStreamFromBytes(bytes, 1024),
        contentLength: bytes.byteLength,
      }));

      expectations.push({
        name: spec.name,
        storage: 'file',
        fileName,
        contentLength: bytes.byteLength,
        sha256,
        expectedStatus: spec.expectedStatus,
        expectedCode: spec.expectedCode,
        expectedReason: spec.expectedReason,
        expectedSampleRate: spec.expectedSampleRate,
        expectedDurationSec: spec.expectedDurationSec,
        description: spec.description,
      });
    } else {
      const largeName = spec.name as '11-minutes' | '31-MB-boundary';
      const expectedLen =
        largeName === '11-minutes' ? ELEVEN_MINUTES_TOTAL_BYTES : THIRTY_ONE_MB_TOTAL_BYTES;
      const hashRun = buildDeterministicLargeFixtureStream(largeName);
      const hashed = await hashAndVerifyStream(hashRun.stream);
      if (hashed.byteCount !== expectedLen) {
        throw new Error(`${spec.name}: byteCount ${hashed.byteCount} != ${expectedLen}`);
      }

      await verifySpec(spec, () => buildDeterministicLargeFixtureStream(largeName));

      expectations.push({
        name: spec.name,
        storage: 'stream',
        fileName: null,
        contentLength: expectedLen,
        sha256: hashed.sha256,
        expectedStatus: spec.expectedStatus,
        expectedCode: spec.expectedCode,
        expectedReason: spec.expectedReason,
        expectedSampleRate: spec.expectedSampleRate,
        expectedDurationSec: spec.expectedDurationSec,
        description: spec.description,
      });
    }
  }

  const expectedPath = resolve(OUT_DIR, 'expected.json');
  writeFileSync(expectedPath, `${JSON.stringify({ version: 1, fixtures: expectations }, null, 2)}\n`, 'utf8');
  console.log(`Generated and verified ${expectations.length} deterministic WAV fixtures in ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
