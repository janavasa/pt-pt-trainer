import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Loader2,
  RefreshCw,
  Send,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  CustomExtractionRule,
  ExplanationLanguage,
  ExtractedChunk,
  PracticeCardData,
} from '../types';
import {
  generateJournalingQuestionsBatch,
  generatePracticeCards,
} from '../services/gemini';
import { getLocalizedText } from '../utils/localization';
import { parseLearnerSentences } from '../utils/sentences';
import { ExplanationLangToggle } from './ExplanationLangToggle';
import { ContextualDiacritics } from './DiacriticsBar';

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
  onChangeDraft,
  onBack,
  onSubmitForReview,
  onOpenSettings,
}) => {
  const [isLoadingCards, setIsLoadingCards] = useState(false);
  const [refreshingChunkId, setRefreshingChunkId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chunkLangs, setChunkLangs] = useState<Record<string, ExplanationLanguage>>({});
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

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

    // 1. Cycle through the pre-generated questions in memory first (0 API calls)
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
      return;
    }

    // 2. All pre-generated questions exhausted -> fetch a fresh batch of 4 questions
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
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate new questions.');
    } finally {
      setRefreshingChunkId(null);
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
            2. Writing Practice
          </h2>
          <p className="page-description">
            Write at least three European Portuguese sentences for each chunk.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={`sentence-counter ${allReady ? 'ready' : ''}`}>
            {totalSentences} / {targetTotal} sentences written
          </span>
        </div>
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
            <strong>Preparing examples &amp; journaling questions...</strong>
          </div>
        </div>
      ) : (
        selectedChunks.map((chunk, idx) => {
          const card = practiceByChunk[chunk.id];
          const draft = draftsByChunk[chunk.id] || '';
          const parsedCount = parseLearnerSentences(draft).length;
          const isChunkReady = parsedCount >= MIN_SENTENCES_PER_CHUNK;
          const chunkLang = chunkLangs[chunk.id] ?? 'pt-PT';
          const explanationText = getLocalizedText(
            chunk.explanation,
            chunk.explanationEn,
            chunkLang
          );

          return (
            <section key={chunk.id} className="practice-chunk-group">
              {/* Box 1: Reference & Examples */}
              <div className="practice-box practice-box-reference">
                <div
                  className="practice-header"
                  style={{
                    marginBottom:
                      chunk.originalSentence || explanationText || card?.variationsPt.length
                        ? 10
                        : 0,
                  }}
                >
                  <div>
                    <span className="practice-index">
                      Chunk {idx + 1} of {selectedChunks.length}
                    </span>
                    <h3 className="practice-chunk-title">{chunk.chunk}</h3>
                  </div>

                  <span className={`sentence-counter ${isChunkReady ? 'ready' : ''}`}>
                    {parsedCount} / {MIN_SENTENCES_PER_CHUNK} sentences
                  </span>
                </div>

                {(chunk.originalSentence || explanationText) && (
                  <div
                    className="practice-reference-block"
                    style={{ marginBottom: card?.variationsPt.length ? 14 : 0 }}
                  >
                    {chunk.originalSentence && (
                      <p className="chunk-source">&ldquo;{chunk.originalSentence}&rdquo;</p>
                    )}
                    {explanationText && (
                      <div className="explanation-block-header">
                        <p className="chunk-explanation" style={{ margin: 0, flex: 1 }}>
                          {explanationText}
                        </p>
                        <ExplanationLangToggle
                          value={chunkLang}
                          onChange={(lang) =>
                            setChunkLangs((prev) => ({ ...prev, [chunk.id]: lang }))
                          }
                        />
                      </div>
                    )}
                  </div>
                )}

                {card && card.variationsPt.length > 0 && (
                  <div className="practice-examples-block">
                    <div className="practice-section-label">More examples</div>
                    <ul className="variations-list">
                      {card.variationsPt.map((variation, vIdx) => (
                        <li key={vIdx}>{variation}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Box 2: Unified Writing Area */}
              <div className="practice-box practice-box-writing">
                {card && (
                  <div className="practice-question-block">
                    <div className="practice-section-label">Journaling question</div>
                    <p className="prompt-text">{card.journalingPromptPt}</p>
                    <div className="practice-question-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={refreshingChunkId === chunk.id}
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
                            New question
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <div className="practice-writing-block">
                  <label htmlFor={`draft-${chunk.id}`} className="field-label">
                    Your sentences:
                  </label>
                  <ContextualDiacritics
                    variant="textarea"
                    getTarget={() => textareaRefs.current[chunk.id] || null}
                  >
                    <textarea
                      ref={(el) => {
                        textareaRefs.current[chunk.id] = el;
                      }}
                      id={`draft-${chunk.id}`}
                      className="textarea practice-textarea"
                      placeholder={`Write at least three sentences using "${chunk.chunk}"...`}
                      value={draft}
                      onChange={(e) => onChangeDraft(chunk.id, e.target.value)}
                    />
                  </ContextualDiacritics>
                </div>
              </div>
            </section>
          );
        })
      )}

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to 1. Extraction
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
            Next to 3. Review
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </section>
  );
};
