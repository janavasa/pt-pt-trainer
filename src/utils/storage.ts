import { AppSettings, CustomExtractionRule, SessionState, StepId } from '../types';
import { isExplanationLanguage } from './localization';

const SETTINGS_KEY = 'ptpt_trainer_settings_v1';
const SESSION_KEY = 'ptpt_trainer_session_v1';
const CUSTOM_RULES_KEY = 'customExtractionRules';

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  textModel: 'gemini-3.5-flash-lite',
  ttsModel: 'gemini-2.5-flash-preview-tts',
  ttsVoice: 'Kore',
  explanationLanguage: 'pt-PT',
};

export const INITIAL_SESSION: SessionState = {
  currentStep: 1,
  maxReachedStep: 1,
  cefrLevel: 'A2',
  sourceText: '',
  extractedChunks: [],
  selectedChunkIds: [],
  chunkChatsById: {},
  practiceByChunk: {},
  draftsByChunk: {},
  reviewedDraftsSnapshot: {},
  reviewedSentences: [],
  reviewChatsBySentenceId: {},
  selectedSentenceByChunk: {},
  speedMode: 'natural',
};

function clampStep(raw: unknown): StepId {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 1) return 1;
  if (n >= 4) return 4;
  return Math.round(n) as StepId;
}

export function loadSettings(): AppSettings {
  const envKey = (import.meta.env.VITE_GEMINI_API_KEY || '').trim();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS, apiKey: envKey };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      apiKey: (parsed.apiKey ?? '').trim() || envKey,
      textModel: (parsed.textModel ?? '').trim() || DEFAULT_SETTINGS.textModel,
      explanationLanguage: isExplanationLanguage(parsed.explanationLanguage)
        ? parsed.explanationLanguage
        : DEFAULT_SETTINGS.explanationLanguage,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, apiKey: envKey };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSession(): SessionState {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return { ...INITIAL_SESSION };
    const parsed = JSON.parse(raw) as Partial<SessionState>;
    const safeRecord = <T>(val: unknown): Record<string, T> =>
      val && typeof val === 'object' && !Array.isArray(val)
        ? (val as Record<string, T>)
        : {};

    const currentStep = clampStep(parsed.currentStep);
    const maxReachedStep = Math.max(currentStep, clampStep(parsed.maxReachedStep)) as StepId;

    return {
      ...INITIAL_SESSION,
      ...parsed,
      currentStep,
      maxReachedStep,
      extractedChunks: Array.isArray(parsed.extractedChunks) ? parsed.extractedChunks : [],
      selectedChunkIds: Array.isArray(parsed.selectedChunkIds) ? parsed.selectedChunkIds : [],
      chunkChatsById: safeRecord(parsed.chunkChatsById),
      practiceByChunk: safeRecord(parsed.practiceByChunk),
      draftsByChunk: safeRecord(parsed.draftsByChunk),
      reviewedDraftsSnapshot: safeRecord(parsed.reviewedDraftsSnapshot),
      reviewedSentences: Array.isArray(parsed.reviewedSentences)
        ? parsed.reviewedSentences.map((s) => ({
            ...s,
            history: Array.isArray(s?.history) ? s.history : [],
          }))
        : [],
      reviewChatsBySentenceId: safeRecord(parsed.reviewChatsBySentenceId),
      selectedSentenceByChunk: safeRecord(parsed.selectedSentenceByChunk),
    };
  } catch {
    return { ...INITIAL_SESSION };
  }
}

export function saveSession(session: SessionState): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore
  }
}

export function loadCustomExtractionRules(): CustomExtractionRule[] {
  try {
    const raw = localStorage.getItem(CUSTOM_RULES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CustomExtractionRule =>
          Boolean(item && typeof item.id === 'string' && typeof item.ruleText === 'string')
      )
      .map((item) => ({
        id: item.id,
        dbId: item.dbId,
        ruleText: item.ruleText.trim(),
        badExample: typeof item.badExample === 'string' ? item.badExample.trim() : undefined,
        goodExample: typeof item.goodExample === 'string' ? item.goodExample.trim() : undefined,
        chunkContext: typeof item.chunkContext === 'string' ? item.chunkContext.trim() : undefined,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        isShared: Boolean(item.isShared),
      }))
      .filter((item) => item.ruleText.length > 0);
  } catch {
    return [];
  }
}

export function saveCustomExtractionRules(rules: CustomExtractionRule[]): void {
  try {
    localStorage.setItem(CUSTOM_RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage quota errors
  }
}
