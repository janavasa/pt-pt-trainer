import { AudioSpeedMode } from '../types';

/**
 * Tier 1 Audio: Instant, zero-API-call European Portuguese (pt-PT) speech playback
 * using the browser's native Web Speech API (window.speechSynthesis).
 */

export function isWebSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickPtPtVoice(): SpeechSynthesisVoice | null {
  if (!isWebSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const normalized = voices.map((v) => ({
    voice: v,
    lang: (v.lang || '').toLowerCase().replace('_', '-'),
    name: (v.name || '').toLowerCase(),
  }));

  // 1. Exact European Portuguese voice (prefer Google / Microsoft / Apple Lisbon/Portugal voices)
  const ptPtVoices = normalized.filter(
    (v) =>
      v.lang === 'pt-pt' ||
      (v.lang.startsWith('pt') &&
        (v.name.includes('portugal') ||
          v.name.includes('european') ||
          v.name.includes('joana') ||
          v.name.includes('raquel') ||
          v.name.includes('duarte') ||
          v.name.includes('catarina') ||
          v.name.includes('inês') ||
          v.name.includes('ines')))
  );

  if (ptPtVoices.length > 0) {
    const preferred = ptPtVoices.find(
      (v) =>
        v.name.includes('natural') ||
        v.name.includes('online') ||
        v.name.includes('google') ||
        v.name.includes('raquel') ||
        v.name.includes('duarte') ||
        v.name.includes('joana')
    );
    return (preferred || ptPtVoices[0]).voice;
  }

  // 2. Fallback to generic 'pt' only if it is NOT explicitly pt-BR
  const neutralPt = normalized.find(
    (v) => v.lang === 'pt' && !v.name.includes('brasil') && !v.name.includes('brazil')
  );
  return neutralPt ? neutralPt.voice : null;
}

export function stopPtPtWebSpeech(): void {
  if (!isWebSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech cancellation quirks
  }
}

export interface SpeakPtPtOptions {
  speedMode?: AudioSpeedMode;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export function speakPtPtInstant(
  text: string,
  options: SpeakPtPtOptions = {}
): void {
  const cleaned = text.trim();
  if (!cleaned) return;

  if (!isWebSpeechSupported()) {
    options.onError?.('Browser speech synthesis is not supported in this browser.');
    return;
  }

  stopPtPtWebSpeech();

  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = 'pt-PT';
  utterance.rate = options.speedMode === 'slow' ? 0.85 : 1.0;

  const voice = pickPtPtVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = 'pt-PT';
  }

  utterance.onstart = () => options.onStart?.();
  utterance.onend = () => options.onEnd?.();
  utterance.onerror = (event) => {
    // Ignore intentional cancellation errors when switching tracks
    if (event.error === 'canceled' || event.error === 'interrupted') {
      options.onEnd?.();
      return;
    }
    options.onError?.(`Web Speech playback failed (${event.error || 'unknown error'}).`);
    options.onEnd?.();
  };

  window.speechSynthesis.speak(utterance);
}
