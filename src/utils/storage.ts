import { AppSettings, CustomExtractionRule, SessionState } from '../types';

const SETTINGS_KEY = 'ptpt_trainer_settings_v1';
const SESSION_KEY = 'ptpt_trainer_session_v1';
const CUSTOM_RULES_KEY = 'customExtractionRules';

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  textModel: 'gemini-2.5-flash',
  ttsModel: 'gemini-2.5-flash-preview-tts',
  ttsVoice: 'Kore',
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
  shadowingItems: [],
  shadowingSnapshot: {},
  speedMode: 'natural',
};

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
    return {
      ...INITIAL_SESSION,
      ...parsed,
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
        ruleText: item.ruleText.trim(),
        chunkContext: typeof item.chunkContext === 'string' ? item.chunkContext.trim() : undefined,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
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

