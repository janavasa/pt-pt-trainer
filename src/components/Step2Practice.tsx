import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Flag,
  HelpCircle,
  Loader2,
  RefreshCw,
  Send,
  Square,
  Volume2,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  CustomExtractionRule,
  ExtractedChunk,
  PracticeCardData,
} from '../types';
import {
  fixPracticeVariationMistake,
  generateJournalingQuestionsBatch,
  generatePracticeCards,
  generateSampleAnswer,
} from '../services/gemini';
import { submitMistakeForSharedVerification } from '../services/supabaseRules';
import { parseLearnerSentences } from '../utils/sentences';
import { speakPtPtInstant, stopPtPtWebSpeech } from '../utils/webSpeech';

interface Step2PracticeProps {
  settings: AppSettings;
  cefrLevel: CefrLevel;
  selectedChunks: ExtractedChunk[];
  practiceByChunk: Record<string, PracticeCardData>;
  draftsByChunk: Record<string, string>;
  learnedRules: CustomExtractionRule[];
  onPracticeGenerated: (cards: Record<string, PracticeCardData>) => void;
  onUpdatePrompt: (
    chunkId: string,
    update: {
      journalingPromptPt: string;
      journalingQuestions: string[];
      questionIndex: number;
      sampleAnswerPt?: string;
    }
  ) => void;
  onUpdateVariation: (
    chunkId: string,
    variationIndex: number,
    correctedSentence: string
  ) => void;
  onReportMistake: (ruleText: string, chunkContext?: string) => void;
  onSampleAnswerGenerated: (chunkId: string, sampleAnswerPt: string) => void;
  onChangeDraft: (chunkId: string, text: string) => void;
  onBack: () => void;
  onSubmitForReview: () => void;
  onOpenSettings: () => void;
}

const MIN_SENTENCES_PER_CHUNK = 3;

export const Step2Practice: React.FC<Step2PracticeProps> = ({
  settings,
  cefrLevel,
  selectedChunks,
  practiceByChunk,
  draftsByChunk,
  learnedRules,
  onPracticeGenerated,
  onUpdatePrompt,
  onUpdateVariation,
  onReportMistake,
  onSampleAnswerGenerated,
  onChangeDraft,
  onBack,
  onSubmitForReview,
  onOpenSettings,
}) => {
  const [isLoadingCards, setIsLoadingCards] = useState(false);
  const [refreshingChunkId, setRefreshingChunkId] = useState<string | null>(null);
  const [loadingSampleChunkId, setLoadingSampleChunkId] = useState<string | null>(null);
  const [visibleSampleByChunk, setVisibleSampleByChunk] = useState<Record<string, boolean>>({});
  const [fixingVariationKey, setFixingVariationKey] = useState<string | null>(null);
  const [fixedVariationKeys, setFixedVariationKeys] = useState<Record<string, boolean>>({});
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      stopPtPtWebSpeech();
    };
  }, []);

  const handleListenInstant = (key: string, text: string) => {
    if (speakingKey === key) {
      stopPtPtWebSpeech();
      setSpeakingKey(null);
      return;
    }
    setSpeakingKey(key);
    speakPtPtInstant(text, {
      speedMode: 'natural',
      onEnd: () => setSpeakingKey((prev) => (prev === key ? null : prev)),
      onError: (msg) => {
        setError(msg);
        setSpeakingKey(null);
      },
    });
  };

  const missingChunks = selectedChunks.filter((c) => !practiceByChunk[c.id]);

  useEffect(() => {
    if (missingChunks.length === 0) return;
    if (!settings.apiKey.trim()) {
      setError('Please enter your Gemini API Key in API Settings to generate practice cards.');
      return;
    }

    let cancelled = false;
    setError(null);
    setIsLoadingCards(true);

    generatePracticeCards(settings, missingChunks, cefrLevel, learnedRules)
      .then((generated) => {
        if (!cancelled) {
          onPracticeGenerated(generated);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to generate practice cards.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCards(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChunks.map((c) => c.id).join(','), cefrLevel, settings.apiKey]);

  const handleRefreshQuestion = async (chunk: ExtractedChunk) => {
    const current = practiceByChunk[chunk.id];
    const existingPool =
      current?.journalingQuestions && current.journalingQuestions.length > 0
        ? current.journalingQuestions
        : chunk.journalingQuestions && chunk.journalingQuestions.length > 0
        ? chunk.journalingQuestions
        : current?.journalingPromptPt
        ? [current.journalingPromptPt]
        : [];

    const currentIdx =
      typeof current?.questionIndex === 'number'
        ? current.questionIndex
        : Math.max(0, existingPool.indexOf(current?.journalingPromptPt || ''));

    // 1. Cycle through the 4 pre-generated PT-PT questions in memory first (0 API calls)
    if (currentIdx + 1 < existingPool.length) {
      const nextIdx = currentIdx + 1;
      const nextPrompt = existingPool[nextIdx];
      setError(null);
      onUpdatePrompt(chunk.id, {
        journalingPromptPt: nextPrompt,
        journalingQuestions: existingPool,
        questionIndex: nextIdx,
        sampleAnswerPt: undefined,
      });
      setVisibleSampleByChunk((prev) => ({ ...prev, [chunk.id]: false }));
      return;
    }

    // 2. All pre-generated questions exhausted -> fetch a fresh batch of 4 questions using ONLY local chunk context
    if (!settings.apiKey.trim()) {
      onOpenSettings();
      return;
    }
    setError(null);
    setRefreshingChunkId(chunk.id);
    try {
      const usedQuestions = Array.from(
        new Set([...existingPool, ...(current?.previousPromptsPt || [])])
      );
      const freshBatch = await generateJournalingQuestionsBatch(settings, {
        chunkText: chunk.chunk,
        explanationEn: chunk.explanationEn,
        usageNoteEn: current?.usageNoteEn,
        cefrLevel,
        usedQuestions,
      });
      if (freshBatch.questionsPt.length > 0) {
        const nextPool = [...existingPool, ...freshBatch.questionsPt];
        const nextIdx = existingPool.length;
        onUpdatePrompt(chunk.id, {
          journalingPromptPt: nextPool[nextIdx],
          journalingQuestions: nextPool,
          questionIndex: nextIdx,
          sampleAnswerPt: freshBatch.firstSampleAnswerPt,
        });
        setVisibleSampleByChunk((prev) => ({ ...prev, [chunk.id]: false }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate new questions.');
    } finally {
      setRefreshingChunkId(null);
    }
  };

  const handleToggleSampleAnswer = async (chunk: ExtractedChunk) => {
    const card = practiceByChunk[chunk.id];
    const preloadedSample = card ? card.sampleAnswerPt : chunk.sampleAnswerPt;

    // Zero-extra-API-call reveal when pre-generated in Step 1 or Step 2!
    if (preloadedSample) {
      setVisibleSampleByChunk((prev) => ({
        ...prev,
        [chunk.id]: !prev[chunk.id],
      }));
      return;
    }

    if (!card) return;
    if (!settings.apiKey.trim()) {
      onOpenSettings();
      return;
    }

    setError(null);
    setLoadingSampleChunkId(chunk.id);
    try {
      const sample = await generateSampleAnswer(
        settings,
        chunk,
        card.journalingPromptPt,
        cefrLevel
      );
      if (sample) {
        onSampleAnswerGenerated(chunk.id, sample);
        setVisibleSampleByChunk((prev) => ({ ...prev, [chunk.id]: true }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate a sample answer.');
    } finally {
      setLoadingSampleChunkId(null);
    }
  };

  const handleReportVariationMistake = async (
    chunk: ExtractedChunk,
    vIdx: number,
    faultySentence: string
  ) => {
    const varKey = `${chunk.id}::var::${vIdx}`;
    if (fixingVariationKey) return;

    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings to fix a sentence.');
      onOpenSettings();
      return;
    }

    if (speakingKey === varKey) {
      stopPtPtWebSpeech();
      setSpeakingKey(null);
    }

    setError(null);
    setFixingVariationKey(varKey);

    try {
      const card = practiceByChunk[chunk.id];
      const fixed = await fixPracticeVariationMistake(settings, {
        chunkText: chunk.chunk,
        explanationEn: chunk.explanationEn,
        usageNoteEn: card?.usageNoteEn,
        cefrLevel,
        faultySentence,
      });

      onUpdateVariation(chunk.id, vIdx, fixed.correctedSentence);
      setFixedVariationKeys((prev) => ({ ...prev, [varKey]: true }));

      if (fixed.correctedSentence.trim() !== faultySentence.trim()) {
        const localRuleText = `${fixed.ruleSummary} (Avoid: "${faultySentence}" → Use: "${fixed.correctedSentence}")`;
        onReportMistake(localRuleText, chunk.chunk);

        // Background server-side verification & shared Supabase write (non-blocking)
        void submitMistakeForSharedVerification({
          originalSentence: faultySentence,
          correctedSentence: fixed.correctedSentence,
          proposedRule: fixed.ruleSummary,
          chunkText: chunk.chunk,
          geminiApiKey: settings.apiKey,
          textModel: settings.textModel,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not repair the reported variation sentence.'
      );
    } finally {
      setFixingVariationKey(null);
    }
  };

  const sentenceCounts = selectedChunks.map((chunk) => ({
    chunkId: chunk.id,
    count: parseLearnerSentences(draftsByChunk[chunk.id] || '').length,
  }));

  const totalSentences = sentenceCounts.reduce((sum, item) => sum + item.count, 0);
  const targetTotal = selectedChunks.length * MIN_SENTENCES_PER_CHUNK;
  const allReady =
    selectedChunks.length > 0 &&
    missingChunks.length === 0 &&
    sentenceCounts.every((item) => item.count >= MIN_SENTENCES_PER_CHUNK);

  return (
    <section aria-labelledby="step2-heading">
      <div className="page-header">
        <div>
          <h2 id="step2-heading" className="page-title">
            Step 2: Written Practice (Journaling Prompts)
          </h2>
          <p className="page-description">
            Write at least <strong>3 original European Portuguese (PT-PT) sentences</strong> for
            each chunk ({targetTotal} sentences total). Examples and prompts below are calibrated
            to <strong>{cefrLevel}</strong>, but feel free to use any tense or grammar you know.
          </p>
        </div>

        <span className={`sentence-counter ${allReady ? 'ready' : ''}`}>
          {totalSentences} / {targetTotal} sentences written
        </span>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {isLoadingCards && missingChunks.length > 0 ? (
        <div className="card loading-state">
          <Loader2 size={28} className="spin" color="var(--accent-primary)" />
          <div>
            <strong>Crafting {cefrLevel} PT-PT usage variations &amp; journaling prompts...</strong>
            <div style={{ fontSize: 13.5, marginTop: 4 }}>
              Strictly European Portuguese (PT-PT) phrasing and natural examples.
            </div>
          </div>
        </div>
      ) : (
        selectedChunks.map((chunk, idx) => {
          const card = practiceByChunk[chunk.id];
          const draft = draftsByChunk[chunk.id] || '';
          const parsedCount = parseLearnerSentences(draft).length;
          const isChunkReady = parsedCount >= MIN_SENTENCES_PER_CHUNK;
          const resolvedSampleAnswer = card ? card.sampleAnswerPt : chunk.sampleAnswerPt;

          return (
            <article key={chunk.id} className="practice-card">
              <div className="practice-header">
                <div>
                  <span className="practice-index">
                    Chunk {idx + 1} of {selectedChunks.length} · {cefrLevel}
                  </span>
                  <h3 className="practice-chunk-title">{chunk.chunk}</h3>
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-secondary)' }}>
                    {chunk.explanationEn}
                  </p>
                </div>

                <span className={`sentence-counter ${isChunkReady ? 'ready' : ''}`}>
                  {parsedCount} / {MIN_SENTENCES_PER_CHUNK} sentences
                </span>
              </div>

              {card && (
                <>
                  <div className="card-subtle">
                    <div style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>
                      <strong>Usage Note:</strong> {card.usageNoteEn}
                    </div>
                    {card.variationsPt.length > 0 && (
                      <>
                        <div
                          style={{
                            marginTop: 10,
                            fontSize: 12,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            color: 'var(--ink-muted)',
                          }}
                        >
                          Natural PT-PT Variations ({cefrLevel})
                        </div>
                        <ul className="variations-list">
                          {card.variationsPt.map((variation, vIdx) => {
                            const varKey = `${chunk.id}::var::${vIdx}`;
                            const isSpeakingVar = speakingKey === varKey;
                            const isFixingThisVar = fixingVariationKey === varKey;
                            const wasFixed = Boolean(fixedVariationKeys[varKey]);
                            return (
                              <li key={vIdx} className="variation-row">
                                <span style={{ flex: 1 }}>{variation}</span>
                                <div className="variation-row-actions">
                                  {wasFixed && !isFixingThisVar && (
                                    <span className="report-saved-badge">
                                      <Check size={12} />
                                      Corrected
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    className="report-link-btn"
                                    disabled={Boolean(fixingVariationKey)}
                                    onClick={() =>
                                      handleReportVariationMistake(chunk, vIdx, variation)
                                    }
                                    title="Fix a PT-PT grammar or agreement mistake in this example sentence"
                                  >
                                    {isFixingThisVar ? (
                                      <>
                                        <Loader2 size={11} className="spin" />
                                        Fixing...
                                      </>
                                    ) : (
                                      <>
                                        <Flag size={12} />
                                        Report mistake
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    className={`listen-icon-btn ${isSpeakingVar ? 'active' : ''}`}
                                    onClick={() => handleListenInstant(varKey, variation)}
                                    title="Listen in PT-PT (Web Speech · 0 API calls)"
                                    aria-label={`Listen to variation ${vIdx + 1}`}
                                  >
                                    {isSpeakingVar ? <Square size={11} /> : <Volume2 size={13} />}
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>

                  <div className="prompt-box">
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div className="prompt-label">Personal Journaling Question (PT-PT)</div>
                      <p className="prompt-text">{card.journalingPromptPt}</p>
                    </div>
                    <div className="prompt-actions">
                      <button
                        type="button"
                        className={`btn btn-ghost btn-sm ${
                          speakingKey === `${chunk.id}::prompt` ? 'active-listen' : ''
                        }`}
                        onClick={() =>
                          handleListenInstant(`${chunk.id}::prompt`, card.journalingPromptPt)
                        }
                        title="Listen to question in PT-PT (Web Speech · 0 API calls)"
                      >
                        {speakingKey === `${chunk.id}::prompt` ? (
                          <>
                            <Square size={12} />
                            Stop
                          </>
                        ) : (
                          <>
                            <Volume2 size={14} />
                            Listen
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={
                          loadingSampleChunkId === chunk.id || refreshingChunkId === chunk.id
                        }
                        onClick={() => handleToggleSampleAnswer(chunk)}
                      >
                        {loadingSampleChunkId === chunk.id ? (
                          <>
                            <Loader2 size={14} className="spin" />
                            Generating sample...
                          </>
                        ) : (
                          <>
                            <HelpCircle size={14} />
                            {resolvedSampleAnswer && visibleSampleByChunk[chunk.id]
                              ? 'Hide sample answer'
                              : 'Need help? Show sample answer'}
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={
                          refreshingChunkId === chunk.id || loadingSampleChunkId === chunk.id
                        }
                        onClick={() => handleRefreshQuestion(chunk)}
                      >
                        {refreshingChunkId === chunk.id ? (
                          <>
                            <Loader2 size={14} className="spin" />
                            Refreshing...
                          </>
                        ) : (
                          <>
                            <RefreshCw size={14} />
                            New Question
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {resolvedSampleAnswer && visibleSampleByChunk[chunk.id] && (
                    <div className="sample-answer-box" role="region" aria-label="Sample PT-PT answer">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div className="sample-answer-label" style={{ margin: 0 }}>
                          Sample Answer Model (PT-PT · {cefrLevel})
                        </div>
                        <button
                          type="button"
                          className={`listen-link-btn ${
                            speakingKey === `${chunk.id}::sample` ? 'active' : ''
                          }`}
                          onClick={() =>
                            handleListenInstant(`${chunk.id}::sample`, resolvedSampleAnswer)
                          }
                          title="Listen to sample answer in PT-PT (Web Speech · 0 API calls)"
                        >
                          {speakingKey === `${chunk.id}::sample` ? (
                            <>
                              <Square size={11} />
                              Stop
                            </>
                          ) : (
                            <>
                              <Volume2 size={12} />
                              Listen
                            </>
                          )}
                        </button>
                      </div>
                      <p className="sample-answer-text" style={{ marginTop: 4 }}>
                        {resolvedSampleAnswer}
                      </p>
                    </div>
                  )}
                </>
              )}

              <div style={{ marginTop: 18 }}>
                <label htmlFor={`draft-${chunk.id}`} className="field-label">
                  Your 3 Original PT-PT Sentences (using &ldquo;{chunk.chunk}&rdquo;)
                </label>
                <textarea
                  id={`draft-${chunk.id}`}
                  className="textarea"
                  style={{ minHeight: 135 }}
                  placeholder={`Write at least 3 personal sentences in European Portuguese (one per line or separated by periods)...`}
                  value={draft}
                  onChange={(e) => onChangeDraft(chunk.id, e.target.value)}
                />
                <p className="field-hint">
                  Tip: Write each sentence on its own line (or end each with <code>.</code>,{' '}
                  <code>!</code>, or <code>?</code>). Any tense or grammar level you choose is
                  welcome.
                </p>
              </div>
            </article>
          );
        })
      )}

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to Extraction
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          {!allReady && (
            <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
              Write at least 3 sentences for each of the 3 chunks to continue.
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={!allReady}
            onClick={onSubmitForReview}
          >
            <Send size={16} />
            Submit for Review
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </section>
  );
};
