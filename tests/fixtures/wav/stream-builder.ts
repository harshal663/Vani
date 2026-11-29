// purpose: Deterministic WAV fixture bytes and chunked ReadableStream builders for all 13 test fixtures.
export interface WavHeaderParams {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  audioFormat: number;
  dataSize: number;
  riffTotalSize?: number;
  listChunkBytes?: Uint8Array;
  junkChunkBeforeDataBytes?: Uint8Array;
  trailingJunkBytes?: number;
}

export interface FixtureExpectation {
  name: string;
  storage: 'file' | 'stream';
  fileName: string | null;
  contentLength: number;
  sha256: string;
  expectedStatus: 200 | 400 | 413;
  expectedCode: string | null;
  expectedReason: string | null;
  expectedSampleRate: 16000 | 24000 | null;
  expectedDurationSec: number | null;
  description: string;
}

export const ELEVEN_MINUTES_DATA_BYTES = 660 * 16_000 * 2; // 21,120,000 bytes (~20.14 MB, >600s)
export const ELEVEN_MINUTES_TOTAL_BYTES = 44 + ELEVEN_MINUTES_DATA_BYTES;

export const THIRTY_ONE_MB_TOTAL_BYTES = 31 * 1024 * 1024; // 32,505,856 bytes (31.0 MiB <= 32 MiB)
export const THIRTY_ONE_MB_DATA_BYTES = 590 * 24_000 * 2; // 28,320,000 bytes (590s <= 600s)
export const THIRTY_ONE_MB_TRAILING_JUNK_PAYLOAD =
  THIRTY_ONE_MB_TOTAL_BYTES - 44 - 8 - THIRTY_ONE_MB_DATA_BYTES; // 4,185,804 bytes

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function buildWavHeader(params: WavHeaderParams): Uint8Array {
  const listChunk = params.listChunkBytes ?? new Uint8Array(0);
  const preDataJunk = params.junkChunkBeforeDataBytes ?? new Uint8Array(0);
  const trailingTotal =
    params.trailingJunkBytes && params.trailingJunkBytes > 0 ? 8 + params.trailingJunkBytes : 0;
  const headerSize = 12 + listChunk.byteLength + 24 + preDataJunk.byteLength + 8;
  const buf = new Uint8Array(headerSize);
  const view = new DataView(buf.buffer);

  const riffPayloadSize =
    params.riffTotalSize ?? headerSize - 8 + params.dataSize + trailingTotal;
  const byteRate = params.sampleRate * params.channels * (params.bitsPerSample / 8);
  const blockAlign = params.channels * (params.bitsPerSample / 8);

  let offset = 0;
  writeAscii(view, offset, 'RIFF');
  view.setUint32(offset + 4, riffPayloadSize >>> 0, true);
  writeAscii(view, offset + 8, 'WAVE');
  offset += 12;

  if (listChunk.byteLength > 0) {
    buf.set(listChunk, offset);
    offset += listChunk.byteLength;
  }

  writeAscii(view, offset, 'fmt ');
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, params.audioFormat, true);
  view.setUint16(offset + 10, params.channels, true);
  view.setUint32(offset + 12, params.sampleRate, true);
  view.setUint32(offset + 16, byteRate, true);
  view.setUint16(offset + 20, blockAlign, true);
  view.setUint16(offset + 22, params.bitsPerSample, true);
  offset += 24;

  if (preDataJunk.byteLength > 0) {
    buf.set(preDataJunk, offset);
    offset += preDataJunk.byteLength;
  }

  writeAscii(view, offset, 'data');
  view.setUint32(offset + 4, params.dataSize >>> 0, true);

  return buf;
}

export function buildChunk(id: string, payload: Uint8Array): Uint8Array {
  const pad = payload.byteLength % 2;
  const out = new Uint8Array(8 + payload.byteLength + pad);
  const view = new DataView(out.buffer);
  writeAscii(view, 0, id);
  view.setUint32(4, payload.byteLength >>> 0, true);
  out.set(payload, 8);
  return out;
}

export function buildDeterministicPcm16(
  sampleRate: number,
  channels: number,
  durationMs: number,
  silence = false
): Uint8Array {
  const frames = Math.floor((sampleRate * durationMs) / 1000);
  const bytes = new Uint8Array(frames * channels * 2);
  if (silence) return bytes;
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 10000);
    for (let ch = 0; ch < channels; ch++) {
      view.setInt16((i * channels + ch) * 2, sample, true);
    }
  }
  return bytes;
}

export function buildDeterministicWavBytes(name: string): Uint8Array {
  switch (name) {
    case 'valid-16k-mono-pcm16': {
      const pcm = buildDeterministicPcm16(16_000, 1, 500, false);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    case 'valid-24k-mono-pcm16': {
      const pcm = buildDeterministicPcm16(24_000, 1, 500, false);
      const header = buildWavHeader({
        sampleRate: 24_000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    case 'valid-with-LIST-chunk': {
      const infoPayload = new TextEncoder().encode('INFOISFT\x0c\x00\x00\x00VaniFixture\x00');
      const listChunk = buildChunk('LIST', infoPayload);
      const junkChunk = buildChunk('JUNK', new TextEncoder().encode('VANI_PAD_1234567'));
      const pcm = buildDeterministicPcm16(16_000, 1, 500, false);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
        listChunkBytes: listChunk,
        junkChunkBeforeDataBytes: junkChunk,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    case 'stereo': {
      const pcm = buildDeterministicPcm16(16_000, 2, 250, false);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 2,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    case 'pcm8': {
      const data = new Uint8Array(4000).fill(128);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 8,
        audioFormat: 1,
        dataSize: data.byteLength,
      });
      const out = new Uint8Array(header.byteLength + data.byteLength);
      out.set(header, 0);
      out.set(data, header.byteLength);
      return out;
    }
    case 'float32': {
      const data = new Uint8Array(1600);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 32,
        audioFormat: 3,
        dataSize: data.byteLength,
      });
      const out = new Uint8Array(header.byteLength + data.byteLength);
      out.set(header, 0);
      out.set(data, header.byteLength);
      return out;
    }
    case '44100hz': {
      const pcm = buildDeterministicPcm16(44_100, 1, 200, false);
      const header = buildWavHeader({
        sampleRate: 44_100,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    case 'lying-header': {
      const actualPayload = new Uint8Array(1000);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: 100_000,
      });
      const out = new Uint8Array(header.byteLength + actualPayload.byteLength);
      out.set(header, 0);
      out.set(actualPayload, header.byteLength);
      return out;
    }
    case 'truncated-header': {
      const full = buildDeterministicWavBytes('valid-16k-mono-pcm16');
      return full.slice(0, 20);
    }
    case 'webm-bytes-named-wav': {
      const out = new Uint8Array(128);
      // EBML WebM header magic + Matroska doctype bytes
      out.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01], 0);
      out.set(new TextEncoder().encode('webm'), 24);
      return out;
    }
    case 'silence-only': {
      const pcm = buildDeterministicPcm16(16_000, 1, 500, true);
      const header = buildWavHeader({
        sampleRate: 16_000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize: pcm.byteLength,
      });
      const out = new Uint8Array(header.byteLength + pcm.byteLength);
      out.set(header, 0);
      out.set(pcm, header.byteLength);
      return out;
    }
    default:
      throw new Error(`Unknown byte fixture: ${name}`);
  }
}

export function makeStreamFromBytes(bytes: Uint8Array, chunkSize = 65_536): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const nextEnd = Math.min(bytes.byteLength, offset + chunkSize);
      controller.enqueue(bytes.subarray(offset, nextEnd));
      offset = nextEnd;
    },
  });
}

export function buildDeterministicLargeFixtureStream(
  name: '11-minutes' | '31-MB-boundary',
  chunkSize = 65_536
): { stream: ReadableStream<Uint8Array>; contentLength: number } {
  if (name === '11-minutes') {
    const header = buildWavHeader({
      sampleRate: 16_000,
      channels: 1,
      bitsPerSample: 16,
      audioFormat: 1,
      dataSize: ELEVEN_MINUTES_DATA_BYTES,
    });
    const zeroChunk = new Uint8Array(chunkSize);
    let sent = 0;
    let headerSent = false;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!headerSent) {
          headerSent = true;
          controller.enqueue(header);
          sent += header.byteLength;
          return;
        }
        const remaining = ELEVEN_MINUTES_TOTAL_BYTES - sent;
        if (remaining <= 0) {
          controller.close();
          return;
        }
        const take = Math.min(chunkSize, remaining);
        controller.enqueue(take === zeroChunk.byteLength ? zeroChunk : zeroChunk.subarray(0, take));
        sent += take;
      },
    });
    return { stream, contentLength: ELEVEN_MINUTES_TOTAL_BYTES };
  }

  const header = buildWavHeader({
    sampleRate: 24_000,
    channels: 1,
    bitsPerSample: 16,
    audioFormat: 1,
    dataSize: THIRTY_ONE_MB_DATA_BYTES,
    trailingJunkBytes: THIRTY_ONE_MB_TRAILING_JUNK_PAYLOAD,
  });

  const junkHeader = new Uint8Array(8);
  const junkView = new DataView(junkHeader.buffer);
  writeAscii(junkView, 0, 'JUNK');
  junkView.setUint32(4, THIRTY_ONE_MB_TRAILING_JUNK_PAYLOAD, true);

  const zeroChunk = new Uint8Array(chunkSize);
  let phase: 'header' | 'data' | 'junk_header' | 'junk_payload' | 'done' = 'header';
  let remainingPhaseBytes = 0;

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (phase === 'header') {
        controller.enqueue(header);
        phase = 'data';
        remainingPhaseBytes = THIRTY_ONE_MB_DATA_BYTES;
        return;
      }
      if (phase === 'data') {
        if (remainingPhaseBytes <= 0) {
          phase = 'junk_header';
        } else {
          const take = Math.min(chunkSize, remainingPhaseBytes);
          controller.enqueue(take === zeroChunk.byteLength ? zeroChunk : zeroChunk.subarray(0, take));
          remainingPhaseBytes -= take;
          if (remainingPhaseBytes === 0) {
            phase = 'junk_header';
          }
          return;
        }
      }
      if (phase === 'junk_header') {
        controller.enqueue(junkHeader);
        phase = 'junk_payload';
        remainingPhaseBytes = THIRTY_ONE_MB_TRAILING_JUNK_PAYLOAD;
        return;
      }
      if (phase === 'junk_payload') {
        if (remainingPhaseBytes <= 0) {
          phase = 'done';
          controller.close();
          return;
        }
        const take = Math.min(chunkSize, remainingPhaseBytes);
        controller.enqueue(take === zeroChunk.byteLength ? zeroChunk : zeroChunk.subarray(0, take));
        remainingPhaseBytes -= take;
        if (remainingPhaseBytes === 0) {
          phase = 'done';
          controller.close();
        }
        return;
      }
      controller.close();
    },
  });

  return { stream, contentLength: THIRTY_ONE_MB_TOTAL_BYTES };
}
