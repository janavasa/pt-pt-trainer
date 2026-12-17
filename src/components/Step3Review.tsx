import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronUp,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  ChunkChatMessage,
  CustomExtractionRule,
  ExplanationLanguage,
  ExtractedChunk,
  GrammarSourceFile,
  LocalizedText,
  ReviewedSentence,
} from '../types';
import {
  askAboutCorrection,
  FlaggedSentenceBatchInput,
  recheckFlaggedSentencesBatch,
  reviewLearnerSentences,
  SentenceForReviewInput,
} from '../services/gemini';
import { getLocalizedText } from '../utils/localization';
import {
  parseLearnerSentences,
  stripMarkdownFormatting,
  stripReferenceCitations,
} from '../utils/sentences';
import { ExplanationLangToggle } from './ExplanationLangToggle';
import { ContextualDiacritics } from './DiacriticsBar';

interface Step3ReviewProps {
  settings: AppSettings;
  cefrLevel: CefrLevel;
  selectedChunks: ExtractedChunk[];
  draftsByChunk: Record<string, string>;
  reviewedDraftsSnapshot: Record<string, string>;
  reviewedSentences: ReviewedSentence[];
  reviewChatsBySentenceId: Record<string, ChunkChatMessage[]>;
  customRules: CustomExtractionRule[];
  grammarSources: GrammarSourceFile[];
  selectedSentenceByChunk: Record<string, string>;
  onReviewCompleted: (
    sentences: ReviewedSentence[],
    snapshot: Record<string, string>
  ) => void;
  onUpdateSentence: (updated: ReviewedSentence) => void;
  onUpdateReviewChat: (sentenceId: string, messages: ChunkChatMessage[]) => void;
  onSelectFavoriteSentence: (chunkId: string, sentenceId: string) => void;
  onBack: () => void;
  onProceedToAudioDrill: () => void;
  onOpenSettings: () => void;
}

type BatchReviewResultItem = {
  id: string;
  status: 'ok' | 'needs_clarification';
  clarificationQuestion?: LocalizedText;
  clarificationQuestionEn?: string;
  resolutionNote?: LocalizedText;
  resolutionNoteEn?: string;
};

// Deduplicates automatic batch review calls across React.StrictMode double-mounts
let inFlightAutoBatch: {
  key: string;
  promise: Promise<BatchReviewResultItem[]>;
} | null = null;

export const Step3Review: React.FC<Step3ReviewProps> = ({
  settings,
  cefrLevel,
  selectedChunks,
  draftsByChunk,
  reviewedDraftsSnapshot,
  reviewedSentences,
  reviewChatsBySentenceId,
  customRules,
  grammarSources,
  selectedSentenceByChunk,
  onReviewCompleted,
  onUpdateSentence,
  onUpdateReviewChat,
  onSelectFavoriteSentence,
  onBack,
  onProceedToAudioDrill,
  onOpenSettings,
}) => {
  const safeDraftsByChunk = draftsByChunk || {};
  const safeSnapshot = reviewedDraftsSnapshot || {};
  const safeReviewedSentences = Array.isArray(reviewedSentences) ? reviewedSentences : [];
  const safeReviewChats = reviewChatsBySentenceId || {};
  const safeSelectedFavorites = selectedSentenceByChunk || {};
  const [sentenceLangs, setSentenceLangs] = useState<Record<string, ExplanationLanguage>>({});

  const currentDraftSnapshot = useMemo(() => {
    const snap: Record<string, string> = {};
    selectedChunks.forEach((chunk) => {
      snap[chunk.id] = (safeDraftsByChunk[chunk.id] || '').trim();
    });
    return snap;
  }, [selectedChunks, safeDraftsByChunk]);

  const parsedSentencesFromDrafts = useMemo(() => {
    const list: ReviewedSentence[] = [];
    let flatIdx = 0;
    selectedChunks.forEach((chunk, cIdx) => {
      const raw = safeDraftsByChunk[chunk.id] || '';
      const parsed = parseLearnerSentences(raw);
      parsed.forEach((sentence, sIdx) => {
        list.push({
          id: `c${cIdx + 1}_s${sIdx + 1}`,
          chunkId: chunk.id,
          index: flatIdx++,
          originalText: sentence,
          currentText: sentence,
          status: 'pending',
          history: [],
        });
      });
    });
    return list;
  }, [selectedChunks, safeDraftsByChunk]);

  const draftsChanged = selectedChunks.some(
    (c) => currentDraftSnapshot[c.id] !== (safeSnapshot[c.id] || '').trim()
  );
  const hasPendingSentences = safeReviewedSentences.some((s) => s.status === 'pending');

  const needsAutoReview =
    selectedChunks.length > 0 &&
    parsedSentencesFromDrafts.length > 0 &&
    (draftsChanged || safeReviewedSentences.length === 0 || hasPendingSentences);

  const [isCheckingBatch, setIsCheckingBatch] = useState<boolean>(() =>
    Boolean(needsAutoReview && settings.apiKey.trim())
  );
  const [batchActionLabel, setBatchActionLabel] = useState<string>(() =>
    needsAutoReview && settings.apiKey.trim()
      ? `Checking all ${parsedSentencesFromDrafts.length} sentences in 1 batch request...`
      : ''
  );
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    safeReviewedSentences.forEach((s) => {
      if (s.status === 'needs_clarification') {
        initial[s.id] = s.currentText;
      }
    });
    return initial;
  });
  const [openChatBySentence, setOpenChatBySentence] = useState<Record<string, boolean>>({});
  const [chatDraftsBySentence, setChatDraftsBySentence] = useState<Record<string, string>>({});
  const [sendingChatBySentence, setSendingChatBySentence] = useState<Record<string, boolean>>({});
  const [cooldownBySentence, setCooldownBySentence] = useState<Record<string, boolean>>({});
  const [chatErrorBySentence, setChatErrorBySentence] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const revisionTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const chatScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastAutoAttemptKeyRef = useRef<string | null>(null);
  const lastChatSentAtRef = useRef<Record<string, number>>({});
  const cooldownTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      Object.values(cooldownTimersRef.current).forEach((timerId) => window.clearTimeout(timerId));
    };
  }, []);

  const displayedSentences =
    draftsChanged || safeReviewedSentences.length === 0
      ? parsedSentencesFromDrafts
      : safeReviewedSentences;

  const autoReviewKey = useMemo(() => {
    const draftsPart = selectedChunks
      .map((c) => `${c.id}:${currentDraftSnapshot[c.id]}`)
      .join('||');
    return `${draftsPart}::${cefrLevel}::${settings.apiKey.trim()}`;
  }, [selectedChunks, currentDraftSnapshot, cefrLevel, settings.apiKey]);

  const applyBatchResults = (
    baseSentences: ReviewedSentence[],
    results: BatchReviewResultItem[],
    snapshotToSave: Record<string, string>
  ) => {
    const nextSentences: ReviewedSentence[] = baseSentences.map((s) => {
      const res = results.find((r) => r.id === s.id);
      const flagged = res?.status === 'needs_clarification';
      const defaultHint: LocalizedText = {
        'pt-PT': 'Verifica esta frase quanto à gramática ou aos acentos em português europeu (PT-PT).',
        en: 'Check this sentence for European Portuguese (PT-PT) grammar or diacritics.',
        cs: 'Zkontroluj v této větě gramatiku nebo diakritiku v evropské portugalštině (PT-PT).',
      };
      const defaultOk: LocalizedText = {
        'pt-PT': 'Frase natural em PT-PT — pronta a usar.',
        en: 'Natural PT-PT phrasing — ready to go.',
        cs: 'Přirozená formulace v PT-PT — připraveno.',
      };
      const hintLocalized = res?.clarificationQuestion || defaultHint;
      const hintFallback =
        res?.clarificationQuestionEn ||
        hintLocalized['pt-PT'] ||
        defaultHint.en ||
        '';
      const noteLocalized = res?.resolutionNote || defaultOk;

      return {
        ...s,
        originalText: s.currentText,
        status: flagged ? 'needs_clarification' : 'ok',
        clarificationQuestion: flagged ? hintLocalized : undefined,
        clarificationQuestionEn: flagged ? hintFallback : undefined,
        resolutionNote: !flagged ? noteLocalized : undefined,
        resolutionNoteEn: !flagged
          ? res?.resolutionNoteEn || noteLocalized['pt-PT'] || defaultOk.en
          : undefined,
        history: flagged
          ? [{ role: 'ai', text: hintFallback, localizedText: hintLocalized }]
          : [],
      };
    });

    const prefilledDrafts: Record<string, string> = {};
    nextSentences.forEach((s) => {
      if (s.status === 'needs_clarification') {
        prefilledDrafts[s.id] = s.currentText;
      }
    });
    setReplyDrafts(prefilledDrafts);
    onReviewCompleted(nextSentences, snapshotToSave);
  };

  // Automatically submit all 9 sentences in 1 single batch API request immediately on entering Step 3
  useEffect(() => {
    if (!needsAutoReview) return;

    const baseSentences =
      draftsChanged || safeReviewedSentences.length === 0
        ? parsedSentencesFromDrafts
        : safeReviewedSentences;

    if (baseSentences.length === 0) return;

    if (!settings.apiKey.trim()) {
      if (lastAutoAttemptKeyRef.current === autoReviewKey) return;
      lastAutoAttemptKeyRef.current = autoReviewKey;
      setIsCheckingBatch(false);
      setBatchActionLabel('');
      setError('Please configure your Gemini API Key in API Settings to review your sentences.');
      if (draftsChanged || safeReviewedSentences.length === 0) {
        onReviewCompleted(baseSentences, currentDraftSnapshot);
      }
      onOpenSettings();
      return;
    }

    const isJoiningInFlight = inFlightAutoBatch?.key === autoReviewKey;
    if (!isJoiningInFlight && lastAutoAttemptKeyRef.current === autoReviewKey) {
      return;
    }

    lastAutoAttemptKeyRef.current = autoReviewKey;
    let cancelled = false;

    setError(null);
    setBatchActionLabel(`Checking all ${baseSentences.length} sentences in 1 batch request...`);
    setIsCheckingBatch(true);

    let batchPromise: Promise<BatchReviewResultItem[]>;
    if (inFlightAutoBatch && inFlightAutoBatch.key === autoReviewKey) {
      batchPromise = inFlightAutoBatch.promise;
    } else {
      const inputs: SentenceForReviewInput[] = baseSentences.map((s) => {
        const chunk = selectedChunks.find((c) => c.id === s.chunkId);
        return {
          id: s.id,
          chunkId: s.chunkId,
          chunkText: chunk?.chunk || '',
          sentence: s.currentText.trim(),
        };
      });

      const createdPromise = reviewLearnerSentences(
        settings,
        inputs,
        cefrLevel,
        customRules,
        grammarSources
      ).finally(() => {
        if (inFlightAutoBatch?.key === autoReviewKey) {
          inFlightAutoBatch = null;
        }
      });

      inFlightAutoBatch = {
        key: autoReviewKey,
        promise: createdPromise,
      };
      batchPromise = createdPromise;
    }

    batchPromise
      .then((results) => {
        if (cancelled) return;
        applyBatchResults(baseSentences, results, currentDraftSnapshot);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to review sentences.');
        if (draftsChanged || safeReviewedSentences.length === 0) {
          onReviewCompleted(baseSentences, currentDraftSnapshot);
        }
      })
      .finally(() => {
        if (cancelled) return;
        setIsCheckingBatch(false);
        setBatchActionLabel('');
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsAutoReview, autoReviewKey]);

  /**
   * Manual retry / re-run of the single batch API check across all sentences.
   */
  const handleCheckAllSentences = async () => {
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings to review your sentences.');
      onOpenSettings();
      return;
    }

    const baseSentences =
      displayedSentences.length > 0 ? displayedSentences : parsedSentencesFromDrafts;
    if (baseSentences.length === 0) return;

    const inputs: SentenceForReviewInput[] = baseSentences.map((s) => {
      const chunk = selectedChunks.find((c) => c.id === s.chunkId);
      return {
        id: s.id,
        chunkId: s.chunkId,
        chunkText: chunk?.chunk || '',
        sentence: s.currentText.trim(),
      };
    });

    setError(null);
    setBatchActionLabel(`Checking all ${inputs.length} sentences in 1 batch request...`);
    setIsCheckingBatch(true);

    try {
      const results = await reviewLearnerSentences(
        settings,
        inputs,
        cefrLevel,
        customRules,
        grammarSources
      );
      applyBatchResults(baseSentences, results, currentDraftSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to review sentences.');
    } finally {
      setIsCheckingBatch(false);
      setBatchActionLabel('');
    }
  };

  /**
   * Single batch API call (1 RPD) re-checking ALL currently flagged sentences together.
   */
  const handleRecheckFlaggedBatch = async () => {
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings.');
      onOpenSettings();
      return;
    }

    const flaggedSentences = displayedSentences.filter(
      (s) => s.status === 'needs_clarification'
    );
    if (flaggedSentences.length === 0) return;

    const batchInputs: FlaggedSentenceBatchInput[] = flaggedSentences.map((s) => {
      const chunk = selectedChunks.find((c) => c.id === s.chunkId);
      const draft = (replyDrafts[s.id] ?? s.currentText).trim() || s.currentText;
      const history = Array.isArray(s.history) ? s.history : [];
      const priorUserAttempts = history.filter((m) => m.role === 'user').length;
      const lastAiHint =
        [...history].reverse().find((m) => m.role === 'ai')?.text ||
        s.clarificationQuestionEn ||
        '';
      return {
        id: s.id,
        chunk: chunk?.chunk || '',
        originalSentence: s.originalText,
        previousHint: lastAiHint,
        learnerRevisionOrReply: draft,
        priorUserAttempts,
      };
    });

    setError(null);
    setBatchActionLabel(
      `Re-checking ${batchInputs.length} flagged sentence${
        batchInputs.length === 1 ? '' : 's'
      } in 1 batch request...`
    );
    setIsCheckingBatch(true);

    try {
      const results = await recheckFlaggedSentencesBatch(
        settings,
        batchInputs,
        cefrLevel,
        customRules,
        grammarSources
      );

      const nextSentences: ReviewedSentence[] = displayedSentences.map((s) => {
        if (s.status !== 'needs_clarification') return s;
        const input = batchInputs.find((i) => i.id === s.id);
        const res = results.find((r) => r.id === s.id);
        if (!res || !input) return s;

        const history = Array.isArray(s.history) ? s.history : [];
        const nextHistory = [
          ...history,
          { role: 'user' as const, text: input.learnerRevisionOrReply },
          { role: 'ai' as const, text: res.feedbackEn, localizedText: res.feedback },
        ];

        return {
          ...s,
          currentText: res.updatedSentence || input.learnerRevisionOrReply,
          status: res.resolved ? 'accepted' : 'needs_clarification',
          clarificationQuestion: res.resolved ? undefined : res.feedback,
          clarificationQuestionEn: res.resolved ? undefined : res.feedbackEn,
          resolutionNote: res.resolved ? res.feedback : undefined,
          resolutionNoteEn: res.resolved ? res.feedbackEn : undefined,
          history: nextHistory,
        };
      });

      setReplyDrafts((prev) => {
        const next = { ...prev };
        nextSentences.forEach((s) => {
          if (s.status !== 'needs_clarification') {
            delete next[s.id];
          } else {
            next[s.id] = s.currentText;
          }
        });
        return next;
      });

      onReviewCompleted(nextSentences, currentDraftSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-check flagged sentences.');
    } finally {
      setIsCheckingBatch(false);
      setBatchActionLabel('');
    }
  };

  const handleKeepOriginal = (sentence: ReviewedSentence) => {
    onUpdateSentence({
      ...sentence,
      currentText: sentence.originalText,
      status: 'overridden',
      clarificationQuestion: undefined,
      clarificationQuestionEn: undefined,
      resolutionNote: {
        'pt-PT': 'Frase original mantida por escolha do utilizador.',
        en: 'Original wording kept by learner override.',
        cs: 'Původní znění zachováno na přání uživatele.',
      },
      resolutionNoteEn: 'Original wording kept by learner override.',
    });
    setReplyDrafts((prev) => {
      const next = { ...prev };
      delete next[sentence.id];
      return next;
    });
  };

  const scrollChatToBottom = (sentenceId: string) => {
    requestAnimationFrame(() => {
      const el = chatScrollRefs.current[sentenceId];
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  };

  const handleSendCorrectionQuestion = async (
    chunk: ExtractedChunk,
    sentence: ReviewedSentence
  ) => {
    const question = (chatDraftsBySentence[sentence.id] || '').trim();
    const now = Date.now();
    if (
      !question ||
      sendingChatBySentence[sentence.id] ||
      cooldownBySentence[sentence.id] ||
      now - (lastChatSentAtRef.current[sentence.id] || 0) < 3000
    ) {
      return;
    }

    if (!settings.apiKey.trim()) {
      setChatErrorBySentence((prev) => ({
        ...prev,
        [sentence.id]: 'Please configure your Gemini API Key in API Settings first.',
      }));
      onOpenSettings();
      return;
    }

    lastChatSentAtRef.current[sentence.id] = now;
    setCooldownBySentence((prev) => ({ ...prev, [sentence.id]: true }));
    if (cooldownTimersRef.current[sentence.id]) {
      window.clearTimeout(cooldownTimersRef.current[sentence.id]);
    }
    cooldownTimersRef.current[sentence.id] = window.setTimeout(() => {
      setCooldownBySentence((prev) => ({ ...prev, [sentence.id]: false }));
      delete cooldownTimersRef.current[sentence.id];
    }, 3000);

    const existingHistory = safeReviewChats[sentence.id] || [];
    const withUserMsg: ChunkChatMessage[] = [
      ...existingHistory,
      { role: 'user', text: question },
    ];

    setChatErrorBySentence((prev) => ({ ...prev, [sentence.id]: null }));
    setChatDraftsBySentence((prev) => ({ ...prev, [sentence.id]: '' }));
    onUpdateReviewChat(sentence.id, withUserMsg);
    setSendingChatBySentence((prev) => ({ ...prev, [sentence.id]: true }));
    scrollChatToBottom(sentence.id);

    const historyItems = Array.isArray(sentence.history) ? sentence.history : [];
    const latestTutorHint =
      [...historyItems].reverse().find((m) => m.role === 'ai')?.text ||
      sentence.clarificationQuestionEn ||
      '(flagged for revision)';

    try {
      const answer = await askAboutCorrection(settings, {
        chunkText: chunk.chunk,
        userSentence: (replyDrafts[sentence.id] ?? sentence.currentText).trim() || sentence.currentText,
        tutorHint: latestTutorHint,
        history: existingHistory,
        question,
      });
      onUpdateReviewChat(sentence.id, [
        ...withUserMsg,
        { role: 'ai', text: answer },
      ]);
      scrollChatToBottom(sentence.id);
    } catch (err) {
      setChatErrorBySentence((prev) => ({
        ...prev,
        [sentence.id]: err instanceof Error ? err.message : 'Failed to get an answer.',
      }));
    } finally {
      setSendingChatBySentence((prev) => ({ ...prev, [sentence.id]: false }));
    }
  };

  const pendingCount = displayedSentences.filter((s) => s.status === 'pending').length;
  const flaggedCount = displayedSentences.filter(
    (s) => s.status === 'needs_clarification'
  ).length;
  const allResolved =
    displayedSentences.length > 0 && pendingCount === 0 && flaggedCount === 0;

  const allFavoritesSelected =
    allResolved &&
    selectedChunks.every((chunk) => {
      const chosenId = safeSelectedFavorites[chunk.id];
      return Boolean(
        chosenId &&
          displayedSentences.some((s) => s.chunkId === chunk.id && s.id === chosenId)
      );
    });

  return (
    <section aria-labelledby="step3-heading">
      <div className="page-header">
        <div>
          <h2 id="step3-heading" className="page-title">
            3. Review
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {!isCheckingBatch && displayedSentences.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={
                flaggedCount > 0 && pendingCount === 0
                  ? handleRecheckFlaggedBatch
                  : handleCheckAllSentences
              }
              title={
                flaggedCount > 0 && pendingCount === 0
                  ? 'Re-check only the sentences marked Needs Revision in 1 batch call'
                  : 'Run a single batch check on all sentences'
              }
            >
              <RefreshCw size={14} />
              {pendingCount > 0
                ? 'Retry Batch Review'
                : flaggedCount > 0
                ? `Re-check Needs Revision (${flaggedCount})`
                : 'Check All Again (1 Call)'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {isCheckingBatch ? (
        <div className="card loading-state">
          <Loader2 size={28} className="spin" color="var(--accent-primary)" />
          <div>
            <strong>{batchActionLabel || 'Reviewing your sentences in 1 batch call...'}</strong>
            <div style={{ fontSize: 13.5, marginTop: 4 }}>
              Applying PT-PT canon, diacritics verification, and Socratic hints in a single
              request.
            </div>
          </div>
        </div>
      ) : (
        <>
          {displayedSentences.length > 0 && pendingCount === 0 && allResolved && (
            <div className="alert alert-success">
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>All {displayedSentences.length} sentences validated!</strong> Now choose{' '}
                <strong>1 favorite personal sentence per chunk (3 total)</strong> below for your
                Audio Drill &amp; Export.
              </div>
            </div>
          )}

          {selectedChunks.map((chunk, cIdx) => {
            const chunkSentences = displayedSentences.filter((s) => s.chunkId === chunk.id);
            const selectedId = safeSelectedFavorites[chunk.id];

            return (
              <div key={chunk.id} className="card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 14,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <span className="practice-index">Chunk {cIdx + 1}</span>
                    <h3 style={{ margin: '6px 0 0', fontSize: 18, fontWeight: 700 }}>
                      {chunk.chunk}
                    </h3>
                  </div>
                  <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                    {selectedId
                      ? '1 favorite selected for audio drill'
                      : allResolved
                      ? 'Select 1 favorite sentence'
                      : pendingCount > 0
                      ? 'Awaiting batch review'
                      : 'Resolve flags to finish selection'}
                  </span>
                </div>

                {chunkSentences.map((sentence) => {
                  const isPending = sentence.status === 'pending';
                  const isFlagged = sentence.status === 'needs_clarification';
                  const isSelectable = !isPending && !isFlagged;
                  const isChosen = isSelectable && selectedId === sentence.id;
                  const isChatOpen = Boolean(openChatBySentence[sentence.id]);
                  const chatMessages = safeReviewChats[sentence.id] || [];
                  const isSendingChat = Boolean(sendingChatBySentence[sentence.id]);
                  const isChatCooldown = Boolean(cooldownBySentence[sentence.id]);
                  const chatError = chatErrorBySentence[sentence.id];
                  const history = Array.isArray(sentence.history) ? sentence.history : [];

                  const latestAiMessage = [...history].reverse().find((m) => m.role === 'ai');
                  const sentenceLang = sentenceLangs[sentence.id] ?? 'pt-PT';
                  const explanationText = stripReferenceCitations(
                    getLocalizedText(
                      sentence.clarificationQuestion || latestAiMessage?.localizedText,
                      sentence.clarificationQuestionEn || latestAiMessage?.text,
                      sentenceLang
                    )
                  );

                  return (
                    <div
                      key={sentence.id}
                      className={`review-sentence-item ${isFlagged ? 'flagged' : ''} ${
                        isChosen ? 'selected-radio' : ''
                      }`}
                      style={{ cursor: isSelectable ? 'pointer' : 'default' }}
                      onClick={(e) => {
                        if (!isSelectable) return;
                        const target = e.target as HTMLElement;
                        if (target.closest('button, input, textarea, a')) return;
                        onSelectFavoriteSentence(chunk.id, sentence.id);
                      }}
                    >
                      <div className="review-row">
                        <div className="radio-wrap">
                          <input
                            type="radio"
                            className="radio-input"
                            name={`favorite-${chunk.id}`}
                            id={`radio-${sentence.id}`}
                            checked={isChosen}
                            disabled={!isSelectable}
                            onChange={() => onSelectFavoriteSentence(chunk.id, sentence.id)}
                          />
                        </div>

                        <div style={{ flex: 1 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              justifyContent: 'space-between',
                              gap: 10,
                              flexWrap: 'wrap',
                            }}
                          >
                            <label
                              htmlFor={`radio-${sentence.id}`}
                              className="review-sentence-text"
                              style={{ cursor: isSelectable ? 'pointer' : 'default', flex: 1 }}
                            >
                              {isFlagged ? sentence.originalText : sentence.currentText}
                            </label>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexShrink: 0,
                              }}
                            >
                              {isPending ? (
                                <span className="badge badge-neutral">Not checked yet</span>
                              ) : isFlagged ? (
                                <span className="badge badge-warning">
                                  <AlertTriangle size={12} />
                                  Needs Revision
                                </span>
                              ) : sentence.status === 'overridden' ? (
                                <span className="badge badge-neutral">
                                  <ShieldCheck size={12} />
                                  Original Kept
                                </span>
                              ) : (
                                <span className="badge badge-success">
                                  <CheckCircle2 size={12} />
                                  Validated
                                </span>
                              )}
                            </div>
                          </div>

                          {!isFlagged && !isPending && (sentence.resolutionNote || sentence.resolutionNoteEn) && (
                            <p
                              style={{
                                margin: '6px 0 0',
                                fontSize: 13,
                                color: 'var(--ink-muted)',
                              }}
                            >
                              {stripReferenceCitations(
                                getLocalizedText(
                                  sentence.resolutionNote,
                                  sentence.resolutionNoteEn,
                                  sentenceLang
                                )
                              )}
                            </p>
                          )}

                          {isFlagged && (
                            <div className="clarification-box">
                              {explanationText && (
                                <div className="clarification-explanation">
                                  <div className="explanation-block-header">
                                    <div style={{ flex: 1 }}>
                                      <strong>Explanation: </strong>
                                      {explanationText}
                                    </div>
                                    <ExplanationLangToggle
                                      value={sentenceLang}
                                      onChange={(lang) =>
                                        setSentenceLangs((prev) => ({
                                          ...prev,
                                          [sentence.id]: lang,
                                        }))
                                      }
                                    />
                                  </div>
                                </div>
                              )}

                              <div className="clarification-controls">
                                <ContextualDiacritics
                                  variant="textarea"
                                  getTarget={() => revisionTextareaRefs.current[sentence.id] || null}
                                >
                                  <textarea
                                    ref={(el) => {
                                      revisionTextareaRefs.current[sentence.id] = el;
                                    }}
                                    rows={2}
                                    aria-label="Edit your sentence"
                                    className="textarea clarification-textarea"
                                    placeholder="Fix your PT-PT sentence directly here..."
                                    value={replyDrafts[sentence.id] ?? sentence.currentText}
                                    onChange={(e) => {
                                      const el = e.target;
                                      el.style.height = 'auto';
                                      el.style.height = `${el.scrollHeight}px`;
                                      setReplyDrafts((prev) => ({
                                        ...prev,
                                        [sentence.id]: el.value,
                                      }));
                                    }}
                                  />
                                </ContextualDiacritics>
                                <div className="clarification-actions">
                                  <button
                                    type="button"
                                    className={`ask-link-btn ${isChatOpen ? 'active' : ''}`}
                                    aria-expanded={isChatOpen}
                                    onClick={() => {
                                      const nextOpen = !isChatOpen;
                                      setOpenChatBySentence((prev) => ({
                                        ...prev,
                                        [sentence.id]: nextOpen,
                                      }));
                                      if (nextOpen) {
                                        scrollChatToBottom(sentence.id);
                                      }
                                    }}
                                  >
                                    <MessageCircle size={13} />
                                    Ask about this correction
                                    {chatMessages.length > 0 && (
                                      <span className="chat-count-tag">
                                        {chatMessages.length}
                                      </span>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => handleKeepOriginal(sentence)}
                                  >
                                    Keep my original sentence
                                  </button>
                                </div>

                                {isChatOpen && (
                                  <div className="chunk-chat-box">
                                    <div className="chunk-chat-header">
                                      <span className="chunk-chat-title">
                                        Correction Q&amp;A (PT-PT)
                                      </span>
                                      <button
                                        type="button"
                                        className="chunk-chat-collapse"
                                        onClick={() =>
                                          setOpenChatBySentence((prev) => ({
                                            ...prev,
                                            [sentence.id]: false,
                                          }))
                                        }
                                      >
                                        <ChevronUp size={13} />
                                        Hide
                                      </button>
                                    </div>

                                    <div
                                      className="chunk-chat-history"
                                      ref={(el) => {
                                        chatScrollRefs.current[sentence.id] = el;
                                      }}
                                    >
                                      {chatMessages.length === 0 ? (
                                        <p className="chunk-chat-empty">
                                          Ask why this was flagged, check a PT-PT grammar or
                                          diacritic rule, or test an alternative wording.
                                        </p>
                                      ) : (
                                        chatMessages.map((msg, mIdx) => (
                                          <div
                                            key={mIdx}
                                            className={`chunk-chat-msg ${msg.role}`}
                                          >
                                            {msg.role === 'ai'
                                              ? stripMarkdownFormatting(msg.text)
                                              : msg.text}
                                          </div>
                                        ))
                                      )}
                                      {isSendingChat && (
                                        <div className="chunk-chat-msg ai chunk-chat-loading">
                                          <Loader2 size={12} className="spin" />
                                          Thinking...
                                        </div>
                                      )}
                                    </div>

                                    {chatError && (
                                      <div className="chunk-chat-error">{chatError}</div>
                                    )}

                                    <div className="chunk-chat-input-row">
                                      <input
                                        type="text"
                                        className="input"
                                        style={{ padding: '7px 10px', fontSize: 13 }}
                                        placeholder="Ask why this needs a fix, or test another wording..."
                                        value={chatDraftsBySentence[sentence.id] || ''}
                                        disabled={isSendingChat}
                                        onChange={(e) =>
                                          setChatDraftsBySentence((prev) => ({
                                            ...prev,
                                            [sentence.id]: e.target.value,
                                          }))
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            if (!isSendingChat && !isChatCooldown) {
                                              handleSendCorrectionQuestion(chunk, sentence);
                                            }
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        style={{ padding: '7px 11px', fontSize: 12.5 }}
                                        disabled={
                                          isSendingChat ||
                                          isChatCooldown ||
                                          !(chatDraftsBySentence[sentence.id] || '').trim()
                                        }
                                        onClick={() =>
                                          handleSendCorrectionQuestion(chunk, sentence)
                                        }
                                      >
                                        <Send size={12} />
                                        Send
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to 2. Writing Practice
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          {pendingCount > 0 ? (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={isCheckingBatch || displayedSentences.length === 0}
              onClick={handleCheckAllSentences}
            >
              <RefreshCw size={16} />
              Retry Batch Review
            </button>
          ) : flaggedCount > 0 ? (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={isCheckingBatch}
              onClick={handleRecheckFlaggedBatch}
            >
              <RefreshCw size={16} />
              Re-check Flagged Sentences ({flaggedCount})
            </button>
          ) : (
            <>
              {!allFavoritesSelected && !isCheckingBatch && (
                <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  Pick 1 favorite sentence per chunk (3 total) to proceed.
                </span>
              )}
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!allFavoritesSelected || isCheckingBatch}
                onClick={onProceedToAudioDrill}
              >
                Next to 4. Audio Drill &amp; Export
                <ArrowRight size={17} />
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
