export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2';

export type StepId = 1 | 2 | 3 | 4;

export type AudioSpeedMode = 'natural' | 'slow';

export type ExplanationLanguage = 'pt-PT' | 'en' | 'cs';

export interface LocalizedText {
  'pt-PT': string;
  en?: string;
  cs?: string;
}

export interface AppSettings {
  apiKey: string;
  textModel: string;
  ttsModel: string;
  ttsVoice: string;
  explanationLanguage: ExplanationLanguage;
}

export interface ExtractedChunk {
  id: string;
  chunk: string;
  originalSentence: string;
  /** Primary learner-friendly PT-PT explanation + optional EN/CZ translations */
  explanation?: LocalizedText;
  /** Legacy / fallback explanation string */
  explanationEn: string;
  /** Pre-generated CEFR-calibrated PT-PT sample sentence from Step 1 (0 extra API calls in Step 2) */
  sampleAnswerPt?: string;
  /** 4 pre-generated PT-PT journaling questions from Step 1 for 0-API-call cycling in Step 2 */
  journalingQuestions?: string[];
  isCustom?: boolean;
}

export interface CustomExtractionRule {
  id: string;
  /** Database primary key in Supabase `learned_rules` table when synced */
  dbId?: string | number;
  ruleText: string;
  badExample?: string;
  goodExample?: string;
  chunkContext?: string;
  createdAt: string;
  /** True when persisted in the connected Supabase `learned_rules` table */
  isShared?: boolean;
}

export interface ChunkChatMessage {
  role: 'user' | 'ai';
  text: string;
}

export interface GrammarSourceFile {
  id: string;
  name: string;
  relativePath: string;
  kind: 'md' | 'pdf';
  mimeType: 'text/markdown' | 'application/pdf';
  origin: 'folder' | 'uploaded';
  sizeBytes: number;
  updatedAt: string;
  textContent?: string;
  base64Data?: string;
}

export interface PracticeCardData {
  chunkId: string;
  /** Primary PT-PT usage note + EN/CZ translations */
  usageNote?: LocalizedText;
  /** Legacy / fallback usage note string */
  usageNoteEn: string;
  variationsPt: string[];
  journalingPromptPt: string;
  /** Pool of pre-generated PT-PT journaling questions (4 per batch) */
  journalingQuestions?: string[];
  /** Current 0-based index inside journalingQuestions */
  questionIndex?: number;
  previousPromptsPt: string[];
  sampleAnswerPt?: string;
}

export interface ClarificationMessage {
  role: 'ai' | 'user';
  text: string;
  localizedText?: LocalizedText;
}

export type SentenceReviewStatus =
  | 'pending'
  | 'ok'
  | 'needs_clarification'
  | 'accepted'
  | 'overridden';

export interface ReviewedSentence {
  id: string;
  chunkId: string;
  index: number;
  originalText: string;
  currentText: string;
  status: SentenceReviewStatus;
  /** Localized Socratic clarification hint (PT-PT default + EN/CZ) */
  clarificationQuestion?: LocalizedText;
  /** Legacy / fallback English clarification question */
  clarificationQuestionEn?: string;
  /** Localized resolution note (PT-PT default + EN/CZ) */
  resolutionNote?: LocalizedText;
  /** Legacy / fallback resolution note */
  resolutionNoteEn?: string;
  history: ClarificationMessage[];
}

export interface SessionState {
  currentStep: StepId;
  maxReachedStep: StepId;
  cefrLevel: CefrLevel;
  sourceText: string;
  extractedChunks: ExtractedChunk[];
  selectedChunkIds: string[];
  /** Independent Q&A micro-chat history per chunkId in Step 1 */
  chunkChatsById: Record<string, ChunkChatMessage[]>;
  /** Keyed by chunkId */
  practiceByChunk: Record<string, PracticeCardData>;
  /** Raw textarea input per chunkId in Step 2 */
  draftsByChunk: Record<string, string>;
  /** Snapshot of drafts that were last reviewed in Step 3 (to detect edits) */
  reviewedDraftsSnapshot: Record<string, string>;
  /** Reviewed sentences grouped flat, each tagged with chunkId */
  reviewedSentences: ReviewedSentence[];
  /** Independent Q&A micro-chat history per flagged sentenceId in Step 3 */
  reviewChatsBySentenceId: Record<string, ChunkChatMessage[]>;
  /** Selected favorite sentenceId per chunkId (3 total) */
  selectedSentenceByChunk: Record<string, string>;
  speedMode: AudioSpeedMode;
}
