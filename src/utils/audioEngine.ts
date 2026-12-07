import { AudioSpeedMode } from '../types';

export interface DecodedAudioClip {
  samples: Float32Array;
  sampleRate: number;
  durationSec: number;
  wavBlob: Blob;
  wavUrl: string;
}

export interface DrillTimelineSegment {
  type: 'speak' | 'pause';
  sentenceIndex: number;
  pass: 1 | 2;
  startSec: number;
  endSec: number;
}

export interface CombinedDrillAudio {
  wavBlob: Blob;
  wavUrl: string;
  totalDurationSec: number;
  segments: DrillTimelineSegment[];
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parsePcmSampleRate(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/i);
  return match ? Number(match[1]) : 24000;
}

/**
 * Trims leading and trailing dead air from a mono Float32Array while preserving
 * a crisp breathing cushion (~45ms lead, ~70ms tail) so drills have tight pacing.
 */
function trimSilence(
  samples: Float32Array,
  sampleRate: number,
  threshold = 0.008
): Float32Array {
  if (samples.length === 0) return samples;

  let start = 0;
  let end = samples.length - 1;

  while (start < samples.length && Math.abs(samples[start]) < threshold) {
    start++;
  }
  while (end > start && Math.abs(samples[end]) < threshold) {
    end--;
  }

  if (end <= start) {
    return samples;
  }

  const leadPad = Math.floor(sampleRate * 0.045);
  const tailPad = Math.floor(sampleRate * 0.07);

  const safeStart = Math.max(0, start - leadPad);
  const safeEnd = Math.min(samples.length, end + tailPad);

  return samples.slice(safeStart, safeEnd);
}

/**
 * Resamples a mono Float32Array linearly to targetSampleRate.
 */
function resampleMono(
  samples: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }

  return out;
}

/**
 * Encodes mono Float32Array samples into a standard 16-bit PCM WAV Blob.
 */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = samples.length * bytesPerSample;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Decodes Gemini TTS audio (typically raw 24kHz 16-bit little-endian PCM, or wav/mp3)
 * into a trimmed mono clip + playable WAV Blob URL.
 */
export async function decodeGeminiAudio(
  base64Data: string,
  mimeType: string
): Promise<DecodedAudioClip> {
  const bytes = base64ToUint8Array(base64Data);
  const lowerMime = mimeType.toLowerCase();

  let rawSamples: Float32Array;
  let sampleRate = 24000;

  if (lowerMime.includes('pcm') || lowerMime.includes('audio/l16')) {
    sampleRate = parsePcmSampleRate(mimeType);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    rawSamples = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      rawSamples[i] = view.getInt16(i * 2, true) / 32768;
    }
  } else {
    // Fallback for container formats like audio/wav or audio/mpeg
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const audioBuf = await ctx.decodeAudioData(copy.buffer);
      sampleRate = audioBuf.sampleRate;
      rawSamples = new Float32Array(audioBuf.getChannelData(0));
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  const trimmed = trimSilence(rawSamples, sampleRate);
  const targetRate = 24000;
  const normalized = resampleMono(trimmed, sampleRate, targetRate);
  const wavBlob = encodeWav(normalized, targetRate);
  const wavUrl = URL.createObjectURL(wavBlob);

  return {
    samples: normalized,
    sampleRate: targetRate,
    durationSec: normalized.length / targetRate,
    wavBlob,
    wavUrl,
  };
}

/**
 * Splits a single batch Gemini TTS audio buffer (containing N sentences read sequentially
 * with brief gaps between them) into N trimmed per-sentence clips using RMS silence detection.
 * This allows synthesizing an entire 9-sentence drill in 1 single TTS API request while still
 * inserting clean, comfortable, dynamically scaled silence pauses between every sentence.
 */
export function splitBatchAudioIntoSentences(
  batchClip: DecodedAudioClip,
  expectedSentenceCount: number
): DecodedAudioClip[] {
  const { samples, sampleRate } = batchClip;
  if (expectedSentenceCount <= 1 || samples.length === 0) {
    return [batchClip];
  }

  // Compute short-window RMS energy envelope (25ms window, 10ms hop)
  const winSize = Math.max(1, Math.round(sampleRate * 0.025));
  const hopSize = Math.max(1, Math.round(sampleRate * 0.01));
  const numFrames = Math.max(1, Math.floor((samples.length - winSize) / hopSize) + 1);
  const rms = new Float32Array(numFrames);

  let peakRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < winSize; i++) {
      const s = samples[start + i];
      sumSq += s * s;
    }
    const val = Math.sqrt(sumSq / winSize);
    rms[f] = val;
    if (val > peakRms) peakRms = val;
  }

  const silenceThreshold = Math.max(0.009, peakRms * 0.04);

  interface SilentGap {
    startSample: number;
    endSample: number;
    durationSec: number;
    midSample: number;
  }

  const findGaps = (minGapSec: number): SilentGap[] => {
    const gaps: SilentGap[] = [];
    let inSilence = false;
    let gapStartFrame = 0;

    for (let f = 0; f < numFrames; f++) {
      const isQuiet = rms[f] < silenceThreshold;
      if (isQuiet && !inSilence) {
        inSilence = true;
        gapStartFrame = f;
      } else if (!isQuiet && inSilence) {
        inSilence = false;
        const startSample = gapStartFrame * hopSize;
        const endSample = f * hopSize;
        // Ignore leading/trailing silence near the edges
        if (startSample > sampleRate * 0.15 && endSample < samples.length - sampleRate * 0.15) {
          const durationSec = (endSample - startSample) / sampleRate;
          if (durationSec >= minGapSec) {
            gaps.push({
              startSample,
              endSample,
              durationSec,
              midSample: Math.floor((startSample + endSample) / 2),
            });
          }
        }
      }
    }
    return gaps;
  };

  const neededSplits = expectedSentenceCount - 1;
  let candidateGaps = findGaps(0.28);
  if (candidateGaps.length < neededSplits) {
    candidateGaps = findGaps(0.14);
  }
  if (candidateGaps.length < neededSplits) {
    candidateGaps = findGaps(0.08);
  }

  // Pick the top `neededSplits` longest silent gaps, then order chronologically
  const chosenSplits = [...candidateGaps]
    .sort((a, b) => b.durationSec - a.durationSec)
    .slice(0, neededSplits)
    .sort((a, b) => a.midSample - b.midSample)
    .map((g) => g.midSample);

  const boundaries = [0, ...chosenSplits, samples.length];
  const clips: DecodedAudioClip[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const rawSlice = samples.slice(boundaries[i], boundaries[i + 1]);
    const trimmed = trimSilence(rawSlice, sampleRate);
    if (trimmed.length < sampleRate * 0.08) continue;
    const wavBlob = encodeWav(trimmed, sampleRate);
    const wavUrl = URL.createObjectURL(wavBlob);
    clips.push({
      samples: trimmed,
      sampleRate,
      durationSec: trimmed.length / sampleRate,
      wavBlob,
      wavUrl,
    });
  }

  return clips.length > 0 ? clips : [batchClip];
}

/**
 * Calculates a comfortable, dynamically scaled silent pause based on sentence duration
 * (~1.55x–1.65x spoken duration, minimum floor 3.8s–4.2s) so the learner can repeat
 * each full sentence aloud without feeling rushed, while avoiding intro/outro dead air.
 */
export function computeRepeatPauseSec(
  sentenceDurationSec: number,
  speedMode: AudioSpeedMode
): number {
  const factor = speedMode === 'slow' ? 1.65 : 1.55;
  const minPause = speedMode === 'slow' ? 4.2 : 3.8;
  const maxPause = speedMode === 'slow' ? 14.0 : 12.0;
  return Math.max(minPause, Math.min(maxPause, sentenceDurationSec * factor));
}

/**
 * Builds the combined full drill WAV with tight pacing and zero intro/outro delays:
 * Sentence 1 -> Short Pause -> Sentence 1 (repeat) -> Short Pause -> Sentence 2 -> ...
 */
export function buildCombinedDrillAudio(
  clips: DecodedAudioClip[],
  speedMode: AudioSpeedMode
): CombinedDrillAudio {
  const sampleRate = clips[0]?.sampleRate || 24000;
  const chunks: Float32Array[] = [];
  const segments: DrillTimelineSegment[] = [];

  let cursorSamples = 0;

  clips.forEach((clip, idx) => {
    const pauseSec = computeRepeatPauseSec(clip.durationSec, speedMode);
    const pauseSamples = Math.round(pauseSec * sampleRate);

    // Pass 1: Listen
    const s1Start = cursorSamples / sampleRate;
    chunks.push(clip.samples);
    cursorSamples += clip.samples.length;
    const s1End = cursorSamples / sampleRate;
    segments.push({
      type: 'speak',
      sentenceIndex: idx,
      pass: 1,
      startSec: s1Start,
      endSec: s1End,
    });

    // Pause 1: Repeat aloud
    const p1Start = cursorSamples / sampleRate;
    chunks.push(new Float32Array(pauseSamples));
    cursorSamples += pauseSamples;
    const p1End = cursorSamples / sampleRate;
    segments.push({
      type: 'pause',
      sentenceIndex: idx,
      pass: 1,
      startSec: p1Start,
      endSec: p1End,
    });

    // Pass 2: Listen (repeat)
    const s2Start = cursorSamples / sampleRate;
    chunks.push(clip.samples);
    cursorSamples += clip.samples.length;
    const s2End = cursorSamples / sampleRate;
    segments.push({
      type: 'speak',
      sentenceIndex: idx,
      pass: 2,
      startSec: s2Start,
      endSec: s2End,
    });

    // Pause 2: Repeat aloud
    const p2Start = cursorSamples / sampleRate;
    chunks.push(new Float32Array(pauseSamples));
    cursorSamples += pauseSamples;
    const p2End = cursorSamples / sampleRate;
    segments.push({
      type: 'pause',
      sentenceIndex: idx,
      pass: 2,
      startSec: p2Start,
      endSec: p2End,
    });
  });

  const combined = new Float32Array(cursorSamples);
  let offset = 0;
  for (const part of chunks) {
    combined.set(part, offset);
    offset += part.length;
  }

  const wavBlob = encodeWav(combined, sampleRate);
  const wavUrl = URL.createObjectURL(wavBlob);

  return {
    wavBlob,
    wavUrl,
    totalDurationSec: cursorSamples / sampleRate,
    segments,
  };
}
