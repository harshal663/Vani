// purpose: Stream-first WAV header and cap validator peeking <=4 KB without buffering audio.
import { SttError } from './errors.js';
import type { ValidatedWavMeta } from './types.js';

export const MAX_WAV_BYTES = 32 * 1024 * 1024;
export const MAX_MUSE_DURATION_SEC = 600;
export const MAX_HEADER_PEEK_BYTES = 4096;
const MAX_DRAIN_ON_REJECT_BYTES = 1024 * 1024;

async function releaseAndDrainBounded(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  reachedEnd: boolean,
  alreadyReadBytes: number
): Promise<void> {
  try {
    let seen = alreadyReadBytes;
    if (!reachedEnd) {
      while (seen < MAX_DRAIN_ON_REJECT_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) seen += value.byteLength;
      }
    }
  } catch {
    // Best-effort bounded drain on rejected WAV stream.
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already-released lock.
    }
  }
}

export interface ValidateWavOptions {
  contentLength: number | null | undefined;
  maxAudioSeconds?: number;
}

export interface ValidatedWavStream {
  stream: ReadableStream<Uint8Array>;
  meta: ValidatedWavMeta;
}

interface ParsedWavHeader {
  sampleRate: 16000 | 24000;
  channels: 1;
  bitsPerSample: 16;
  audioFormat: 1;
  dataSize: number;
  dataOffset: number;
}

type ParseAttemptResult =
  | { status: 'ready'; header: ParsedWavHeader }
  | { status: 'need_more' };

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!
  );
}

function concatHeaderBytes(chunks: readonly Uint8Array[], limit: number): Uint8Array {
  const total = Math.min(
    limit,
    chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  );
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= total) break;
    const take = Math.min(chunk.byteLength, total - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

function tryParseWavHeader(buf: Uint8Array, reachedEnd: boolean): ParseAttemptResult {
  if (buf.byteLength < 12) {
    if (!reachedEnd && buf.byteLength < MAX_HEADER_PEEK_BYTES) {
      return { status: 'need_more' };
    }
    throw new SttError('STT_BAD_AUDIO', 'WAV container header is truncated.', {
      reason: 'container',
    });
  }

  if (readFourCC(buf, 0) !== 'RIFF' || readFourCC(buf, 8) !== 'WAVE') {
    throw new SttError('STT_BAD_AUDIO', 'Audio stream is not a valid RIFF/WAVE container.', {
      reason: 'container',
    });
  }

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 12;

  let fmtFound = false;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;

  let dataFound = false;
  let dataSize = 0;
  let dataOffset = 0;

  while (offset + 8 <= buf.byteLength) {
    const chunkId = readFourCC(buf, offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new SttError('STT_BAD_AUDIO', 'WAV fmt chunk is smaller than 16 bytes.', {
          reason: 'container',
        });
      }
      if (payloadStart + 16 > buf.byteLength) {
        if (!reachedEnd && buf.byteLength < MAX_HEADER_PEEK_BYTES) {
          return { status: 'need_more' };
        }
        throw new SttError('STT_BAD_AUDIO', 'WAV fmt chunk is truncated.', {
          reason: 'container',
        });
      }

      audioFormat = view.getUint16(payloadStart, true);
      channels = view.getUint16(payloadStart + 2, true);
      sampleRate = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
      fmtFound = true;

      if (audioFormat !== 1) {
        throw new SttError('STT_BAD_AUDIO', 'Unsupported WAV audio format; expected PCM.', {
          reason: 'format',
        });
      }
      if (channels !== 1) {
        throw new SttError('STT_BAD_AUDIO', 'Unsupported channel count; expected mono audio.', {
          reason: 'channels',
        });
      }
      if (bitsPerSample !== 16) {
        throw new SttError('STT_BAD_AUDIO', 'Unsupported bit depth; expected 16-bit PCM.', {
          reason: 'bit_depth',
        });
      }
      if (sampleRate !== 16_000 && sampleRate !== 24_000) {
        throw new SttError('STT_BAD_AUDIO', 'Unsupported sample rate; expected 16000 Hz or 24000 Hz.', {
          reason: 'rate',
        });
      }
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
      dataOffset = payloadStart;
      dataFound = true;
      if (fmtFound) {
        break;
      }
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = payloadStart + paddedSize;
    if (nextOffset < payloadStart) {
      throw new SttError('STT_BAD_AUDIO', 'WAV chunk size overflows container bounds.', {
        reason: 'container',
      });
    }
    offset = nextOffset;

    if (offset > MAX_HEADER_PEEK_BYTES) {
      throw new SttError('STT_BAD_AUDIO', 'WAV metadata chunks exceed 4 KB header limit.', {
        reason: 'container',
      });
    }
  }

  if (fmtFound && dataFound) {
    return {
      status: 'ready',
      header: {
        sampleRate: sampleRate as 16000 | 24000,
        channels: 1,
        bitsPerSample: 16,
        audioFormat: 1,
        dataSize,
        dataOffset,
      },
    };
  }

  if (!reachedEnd && buf.byteLength < MAX_HEADER_PEEK_BYTES) {
    return { status: 'need_more' };
  }

  throw new SttError('STT_BAD_AUDIO', 'WAV header missing required fmt or data chunk within 4 KB.', {
    reason: 'container',
  });
}

function buildPrependedStream(
  peekedChunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
  upstreamDone: boolean
): ReadableStream<Uint8Array> {
  let peekIdx = 0;
  let closed = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (closed) return;

      while (peekIdx < peekedChunks.length) {
        const chunk = peekedChunks[peekIdx++]!;
        if (chunk.byteLength > 0) {
          controller.enqueue(chunk);
          return;
        }
      }

      if (upstreamDone) {
        closed = true;
        reader.releaseLock();
        controller.close();
        return;
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            closed = true;
            reader.releaseLock();
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            controller.enqueue(value);
            return;
          }
        }
      } catch (err) {
        closed = true;
        reader.releaseLock();
        controller.error(err);
      }
    },
    async cancel(reason) {
      closed = true;
      await reader.cancel(reason).catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // Reader may already be released after cancellation.
      }
    },
  });
}

export async function validateWavStream(
  audio: ReadableStream<Uint8Array>,
  options: ValidateWavOptions
): Promise<ValidatedWavStream> {
  const contentLength = options.contentLength;
  if (
    typeof contentLength !== 'number' ||
    !Number.isInteger(contentLength) ||
    contentLength <= 0
  ) {
    throw new SttError('STT_BAD_AUDIO', 'Valid positive Content-Length header is required for WAV audio.', {
      reason: 'container',
    });
  }

  if (contentLength > MAX_WAV_BYTES) {
    throw new SttError('STT_TOO_LONG', 'Audio payload exceeds 32 MB Muse limit.');
  }

  if (!audio || typeof audio.getReader !== 'function') {
    throw new SttError('STT_BAD_AUDIO', 'ReadableStream audio body is required.', {
      reason: 'container',
    });
  }

  const reader = audio.getReader();
  const peekedChunks: Uint8Array[] = [];
  let totalPeekedBytes = 0;
  let reachedEnd = false;
  let parsedHeader: ParsedWavHeader | null = null;

  try {
    while (true) {
      const headerBuf = concatHeaderBytes(peekedChunks, MAX_HEADER_PEEK_BYTES);
      if (totalPeekedBytes > 0 || reachedEnd) {
        const attempt = tryParseWavHeader(headerBuf, reachedEnd);
        if (attempt.status === 'ready') {
          parsedHeader = attempt.header;
          break;
        }
      }

      if (reachedEnd || totalPeekedBytes >= MAX_HEADER_PEEK_BYTES) {
        tryParseWavHeader(headerBuf, true);
        break;
      }

      const { done, value } = await reader.read();
      if (done) {
        reachedEnd = true;
        continue;
      }
      if (value && value.byteLength > 0) {
        peekedChunks.push(value);
        totalPeekedBytes += value.byteLength;
      }
    }
  } catch (err) {
    await releaseAndDrainBounded(reader, reachedEnd, totalPeekedBytes);
    throw err;
  }

  if (!parsedHeader) {
    await releaseAndDrainBounded(reader, reachedEnd, totalPeekedBytes);
    throw new SttError('STT_BAD_AUDIO', 'Unable to parse WAV header.', {
      reason: 'container',
    });
  }

  if (parsedHeader.dataSize <= 0) {
    await releaseAndDrainBounded(reader, reachedEnd, totalPeekedBytes);
    throw new SttError('STT_BAD_AUDIO', 'WAV data chunk contains zero audio bytes.', {
      reason: 'container',
    });
  }

  if (parsedHeader.dataOffset + parsedHeader.dataSize > contentLength) {
    await releaseAndDrainBounded(reader, reachedEnd, totalPeekedBytes);
    throw new SttError('STT_BAD_AUDIO', 'WAV data size exceeds Content-Length (lying header).', {
      reason: 'lying_header',
    });
  }

  const bytesPerSecond = parsedHeader.sampleRate * parsedHeader.channels * (parsedHeader.bitsPerSample / 8);
  const durationSec = parsedHeader.dataSize / bytesPerSecond;

  const capSec =
    typeof options.maxAudioSeconds === 'number' && Number.isFinite(options.maxAudioSeconds) && options.maxAudioSeconds > 0
      ? Math.min(MAX_MUSE_DURATION_SEC, options.maxAudioSeconds)
      : MAX_MUSE_DURATION_SEC;

  if (durationSec > MAX_MUSE_DURATION_SEC || durationSec > capSec) {
    await releaseAndDrainBounded(reader, reachedEnd, totalPeekedBytes);
    throw new SttError(
      'STT_TOO_LONG',
      `Audio duration ${durationSec.toFixed(1)}s exceeds allowed cap of ${capSec}s.`
    );
  }

  const stream = buildPrependedStream(peekedChunks, reader, reachedEnd);
  return {
    stream,
    meta: {
      ...parsedHeader,
      contentLength,
      durationSec,
    },
  };
}
