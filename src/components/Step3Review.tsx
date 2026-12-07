import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCheck,
  CheckCircle2,
  ChevronUp,
  Clock,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  ChunkChatMessage,
  CustomExtractionRule,
  ExtractedChunk,
  GrammarSourceFile,
  ReviewedSentence,
} from '../types';
import {
  askAboutCorrection,
  FlaggedSentenceBatchInput,
  recheckFlaggedSentencesBatch,
  reviewLearnerSentences,
  SentenceForReviewInput,
} from '../services/gemini';
import {
  parseLearnerSentences,
  stripMarkdownFormatting,
} from '../utils/sentences';
import { speakPtPtInstant, stopPtPtWebSpeech } from '../utils/webSpeech';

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
  onGenerateShadowing: () => void;
  onOpenSettings: () => void;
}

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
  onGenerateShadowing,
  onOpenSettings,
}) => {
  const [isCheckingBatch, setIsCheckingBatch] = useState(false);
  const [batchActionLabel, setBatchActionLabel] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    reviewedSentences.forEach((s) => {
      if (s.status === 'needs_clarification') {
        initial[s.id] = s.currentText;
      }
    });
    return initial;
  });
  const [openChatBySentence, setOpenChatBySentence] = useState<Record<string, boolean>>({});
  const [chatDraftsBySentence, setChatDraftsBySentence] = useState<Record<string, string>>({});
  const [sendingChatBySentence, setSendingChatBySentence] = useState<Record<string, boolean>>({});
  const [chatErrorBySentence, setChatErrorBySentence] = useState<Record<string, string | null>>({});
  const [speakingSentenceId, setSpeakingSentenceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chatScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    return () => {
      stopPtPtWebSpeech();
    };
  }, []);

  const draftsChanged = selectedChunks.some(
    (c) => (draftsByChunk[c.id] || '').trim() !== (reviewedDraftsSnapshot[c.id] || '').trim()
  );

  // Populate pending sentence cards cleanly from Step 2 drafts (0 automatic API calls)
  useEffect(() => {
    if (selectedChunks.length === 0) return;
    if (reviewedSentences.length > 0 && !draftsChanged) return;

    const draftSnapshot: Record<string, string> = {};
    const pendingSentences: ReviewedSentence[] = [];
    let flatIdx = 0;

    selectedChunks.forEach((chunk, cIdx) => {
      const raw = draftsByChunk[chunk.id] || '';
      draftSnapshot[chunk.id] = raw.trim();
      const parsed = parseLearnerSentences(raw);
      parsed.forEach((sentence, sIdx) => {
        pendingSentences.push({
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

    if (pendingSentences.length > 0) {
      setReplyDrafts({});
      onReviewCompleted(pendingSentences, draftSnapshot);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftsChanged, selectedChunks.map((c) => c.id).join(',')]);

  const handleListenInstant = (sentenceId: string, text: string) => {
    if (speakingSentenceId === sentenceId) {
      stopPtPtWebSpeech();
      setSpeakingSentenceId(null);
      return;
    }
    setSpeakingSentenceId(sentenceId);
    speakPtPtInstant(text, {
      speedMode: 'natural',
      onEnd: () => setSpeakingSentenceId((prev) => (prev === sentenceId ? null : prev)),
      onError: (msg) => {
        setError(msg);
        setSpeakingSentenceId(null);
      },
    });
  };

  /**
   * Single batch API call (1 RPD) checking ALL 9 sentences together.
   */
  const handleCheckAllSentences = async () => {
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings to review your sentences.');
      onOpenSettings();
      return;
    }
    if (reviewedSentences.length === 0) return;

    const inputs: SentenceForReviewInput[] = reviewedSentences.map((s) => {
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

      const nextSentences: ReviewedSentence[] = reviewedSentences.map((s) => {
        const res = results.find((r) => r.id === s.id);
        const flagged = res?.status === 'needs_clarification';
        const hint =
          res?.clarificationQuestionEn ||
          'Check this sentence for European Portuguese (PT-PT) grammar or diacritics.';

        return {
          ...s,
          originalText: s.currentText,
          status: flagged ? 'needs_clarification' : 'ok',
          clarificationQuestionEn: flagged ? hint : undefined,
          resolutionNoteEn: !flagged
            ? res?.resolutionNoteEn || 'Natural PT-PT phrasing — ready to go.'
            : undefined,
          history: flagged ? [{ role: 'ai', text: hint }] : [],
        };
      });

      // Pre-fill revision textareas with the flagged sentence text so editing diacritics/words is effortless
      const prefilledDrafts: Record<string, string> = {};
      nextSentences.forEach((s) => {
        if (s.status === 'needs_clarification') {
          prefilledDrafts[s.id] = s.currentText;
        }
      });
      setReplyDrafts(prefilledDrafts);
      onReviewCompleted(nextSentences, reviewedDraftsSnapshot);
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

    const flaggedSentences = reviewedSentences.filter(
      (s) => s.status === 'needs_clarification'
    );
    if (flaggedSentences.length === 0) return;

    const batchInputs: FlaggedSentenceBatchInput[] = flaggedSentences.map((s) => {
      const chunk = selectedChunks.find((c) => c.id === s.chunkId);
      const draft = (replyDrafts[s.id] ?? s.currentText).trim() || s.currentText;
      const priorUserAttempts = s.history.filter((m) => m.role === 'user').length;
      const lastAiHint =
        [...s.history].reverse().find((m) => m.role === 'ai')?.text ||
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

      const nextSentences: ReviewedSentence[] = reviewedSentences.map((s) => {
        if (s.status !== 'needs_clarification') return s;
        const input = batchInputs.find((i) => i.id === s.id);
        const res = results.find((r) => r.id === s.id);
        if (!res || !input) return s;

        const nextHistory = [
          ...s.history,
          { role: 'user' as const, text: input.learnerRevisionOrReply },
          { role: 'ai' as const, text: res.feedbackEn },
        ];

        return {
          ...s,
          currentText: res.updatedSentence || input.learnerRevisionOrReply,
          status: res.resolved ? 'accepted' : 'needs_clarification',
          clarificationQuestionEn: res.resolved ? undefined : res.feedbackEn,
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

      onReviewCompleted(nextSentences, reviewedDraftsSnapshot);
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
      clarificationQuestionEn: undefined,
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
    if (!question || sendingChatBySentence[sentence.id]) return;

    if (!settings.apiKey.trim()) {
      setChatErrorBySentence((prev) => ({
        ...prev,
        [sentence.id]: 'Please configure your Gemini API Key in API Settings first.',
      }));
      onOpenSettings();
      return;
    }

    const existingHistory = reviewChatsBySentenceId[sentence.id] || [];
    const withUserMsg: ChunkChatMessage[] = [
      ...existingHistory,
      { role: 'user', text: question },
    ];

    setChatErrorBySentence((prev) => ({ ...prev, [sentence.id]: null }));
    setChatDraftsBySentence((prev) => ({ ...prev, [sentence.id]: '' }));
    onUpdateReviewChat(sentence.id, withUserMsg);
    setSendingChatBySentence((prev) => ({ ...prev, [sentence.id]: true }));
    scrollChatToBottom(sentence.id);

    try {
      const answer = await askAboutCorrection(settings, {
        chunk,
        sentence,
        cefrLevel,
        history: existingHistory,
        question,
        customRules,
        grammarSources,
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

  const pendingCount = reviewedSentences.filter((s) => s.status === 'pending').length;
  const flaggedCount = reviewedSentences.filter(
    (s) => s.status === 'needs_clarification'
  ).length;
  const allResolved =
    reviewedSentences.length > 0 && pendingCount === 0 && flaggedCount === 0;

  const allFavoritesSelected =
    allResolved &&
    selectedChunks.every((chunk) => {
      const chosenId = selectedSentenceByChunk[chunk.id];
      return Boolean(
        chosenId &&
          reviewedSentences.some((s) => s.chunkId === chunk.id && s.id === chosenId)
      );
    });

  return (
    <section aria-labelledby="step3-heading">
      <div className="page-header">
        <div>
          <h2 id="step3-heading" className="page-title">
            Step 3: Selective Review &amp; Final 3 Selection
          </h2>
          <p className="page-description">
            All {reviewedSentences.length || 9} sentences are checked together in{' '}
            <strong>1 single batch API request</strong>. Only meaning-blocking errors, PT-PT norm
            violations, and missing Portuguese diacritics (<code>~</code>, <code>´</code>,{' '}
            <code>^</code>, <code>ç</code>) are flagged with Socratic hints. Intentional advanced
            grammar is always allowed.
          </p>
        </div>

        {!isCheckingBatch && reviewedSentences.length > 0 && pendingCount === 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleCheckAllSentences}
            title="Re-run a single batch check on all sentences"
          >
            <RefreshCw size={14} />
            Check All Again (1 Call)
          </button>
        )}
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
          {reviewedSentences.length > 0 && (
            <div
              className={`alert ${
                allResolved
                  ? 'alert-success'
                  : pendingCount > 0
                  ? 'alert-info'
                  : 'alert-warning'
              }`}
            >
              {allResolved ? (
                <>
                  <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>All {reviewedSentences.length} sentences validated!</strong> Now choose{' '}
                    <strong>1 favorite personal sentence per chunk (3 total)</strong> below for
                    your Shadowing Guide and Audio Drill.
                  </div>
                </>
              ) : pendingCount > 0 ? (
                <>
                  <Clock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>{pendingCount} sentences ready for batch review.</strong> Inspect or
                    tweak any sentence below, then click{' '}
                    <strong>&ldquo;Check All Sentences&rdquo;</strong> at the bottom to validate
                    all of them in <strong>1 single API call</strong>.
                  </div>
                </>
              ) : (
                <>
                  <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>
                      {flaggedCount} sentence{flaggedCount === 1 ? '' : 's'} flagged
                    </strong>{' '}
                    — edit your revisions in the text boxes below (or click{' '}
                    <strong>&ldquo;Keep my original sentence&rdquo;</strong>), then click{' '}
                    <strong>&ldquo;Re-check Flagged Sentences&rdquo;</strong> at the bottom to
                    verify all of them in <strong>1 single API call</strong>.
                  </div>
                </>
              )}
            </div>
          )}

          {selectedChunks.map((chunk, cIdx) => {
            const chunkSentences = reviewedSentences.filter((s) => s.chunkId === chunk.id);
            const selectedId = selectedSentenceByChunk[chunk.id];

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
                    {allResolved
                      ? selectedId
                        ? '1 favorite selected for shadowing'
                        : 'Select 1 favorite sentence'
                      : pendingCount > 0
                      ? 'Ready for batch check'
                      : 'Resolve flags to unlock selection'}
                  </span>
                </div>

                {chunkSentences.map((sentence) => {
                  const isPending = sentence.status === 'pending';
                  const isFlagged = sentence.status === 'needs_clarification';
                  const isChosen = allResolved && selectedId === sentence.id;
                  const isChatOpen = Boolean(openChatBySentence[sentence.id]);
                  const chatMessages = reviewChatsBySentenceId[sentence.id] || [];
                  const isSendingChat = Boolean(sendingChatBySentence[sentence.id]);
                  const chatError = chatErrorBySentence[sentence.id];
                  const isSpeaking = speakingSentenceId === sentence.id;

                  return (
                    <div
                      key={sentence.id}
                      className={`review-sentence-item ${isFlagged ? 'flagged' : ''} ${
                        isChosen ? 'selected-radio' : ''
                      }`}
                    >
                      <div className="review-row">
                        <div className="radio-wrap">
                          <input
                            type="radio"
                            className="radio-input"
                            name={`favorite-${chunk.id}`}
                            id={`radio-${sentence.id}`}
                            checked={isChosen}
                            disabled={!allResolved}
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
                            {isPending ? (
                              <input
                                type="text"
                                className="input pending-sentence-input"
                                value={sentence.currentText}
                                onChange={(e) =>
                                  onUpdateSentence({
                                    ...sentence,
                                    originalText: e.target.value,
                                    currentText: e.target.value,
                                  })
                                }
                                aria-label={`Edit sentence ${sentence.id}`}
                              />
                            ) : (
                              <label
                                htmlFor={`radio-${sentence.id}`}
                                className="review-sentence-text"
                                style={{ cursor: allResolved ? 'pointer' : 'default', flex: 1 }}
                              >
                                {sentence.currentText}
                              </label>
                            )}

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexShrink: 0,
                              }}
                            >
                              <button
                                type="button"
                                className={`listen-icon-btn ${isSpeaking ? 'active' : ''}`}
                                onClick={() =>
                                  handleListenInstant(sentence.id, sentence.currentText)
                                }
                                title="Listen in PT-PT (Web Speech · 0 API calls)"
                                aria-label="Listen to sentence"
                              >
                                {isSpeaking ? <Square size={11} /> : <Volume2 size={13} />}
                              </button>

                              {isPending ? (
                                <span className="badge badge-neutral">Ready to check</span>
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

                          {!isFlagged && !isPending && sentence.resolutionNoteEn && (
                            <p
                              style={{
                                margin: '6px 0 0',
                                fontSize: 13,
                                color: 'var(--ink-muted)',
                              }}
                            >
                              {sentence.resolutionNoteEn}
                            </p>
                          )}

                          {isFlagged && (
                            <div className="clarification-box">
                              <div className="clarification-history">
                                {sentence.history.map((msg, mIdx) => (
                                  <div key={mIdx} className={`clarification-msg ${msg.role}`}>
                                    <strong>
                                      {msg.role === 'ai' ? 'Tutor Hint: ' : 'Your Revision: '}
                                    </strong>
                                    {msg.text}
                                  </div>
                                ))}
                              </div>

                              <div className="clarification-controls">
                                <textarea
                                  rows={2}
                                  className="textarea clarification-textarea"
                                  placeholder="Type your revised PT-PT sentence or clarify your intended meaning..."
                                  value={replyDrafts[sentence.id] ?? ''}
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
                                            handleSendCorrectionQuestion(chunk, sentence);
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="btn btn-primary btn-sm"
                                        style={{ padding: '7px 11px', fontSize: 12.5 }}
                                        disabled={
                                          isSendingChat ||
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
          Back to Practice
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          {pendingCount > 0 ? (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={isCheckingBatch || reviewedSentences.length === 0}
              onClick={handleCheckAllSentences}
            >
              <CheckCheck size={17} />
              Check All Sentences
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
              {!allFavoritesSelected && (
                <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  Pick 1 favorite sentence per chunk (3 total) to proceed.
                </span>
              )}
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!allFavoritesSelected}
                onClick={onGenerateShadowing}
              >
                Generate Shadowing Guide
                <ArrowRight size={17} />
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
