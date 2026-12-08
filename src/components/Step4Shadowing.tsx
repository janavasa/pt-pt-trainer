import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Loader2, RefreshCw } from 'lucide-react';
import {
  AppSettings,
  ExtractedChunk,
  ReviewedSentence,
  ShadowingItem,
} from '../types';
import { generateShadowingGuides } from '../services/gemini';
import { ShadowingSentence } from './ShadowingSentence';

interface Step4ShadowingProps {
  settings: AppSettings;
  selectedChunks: ExtractedChunk[];
  reviewedSentences: ReviewedSentence[];
  selectedSentenceByChunk: Record<string, string>;
  shadowingItems: ShadowingItem[];
  shadowingSnapshot: Record<string, string>;
  onShadowingGenerated: (
    items: ShadowingItem[],
    snapshot: Record<string, string>
  ) => void;
  onBack: () => void;
  onNext: () => void;
  onOpenSettings: () => void;
}

export const Step4Shadowing: React.FC<Step4ShadowingProps> = ({
  settings,
  selectedChunks,
  reviewedSentences,
  selectedSentenceByChunk,
  shadowingItems,
  shadowingSnapshot,
  onShadowingGenerated,
  onBack,
  onNext,
  onOpenSettings,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosenSelections = selectedChunks
    .map((chunk) => {
      const sentenceId = selectedSentenceByChunk[chunk.id];
      const sentence = reviewedSentences.find((s) => s.id === sentenceId);
      if (!sentence) return null;
      return {
        chunkId: chunk.id,
        sentenceId: sentence.id,
        sentence: sentence.currentText,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const currentSnapshot: Record<string, string> = {};
  chosenSelections.forEach((sel) => {
    currentSnapshot[sel.chunkId] = `v2::${sel.sentenceId}::${sel.sentence}`;
  });

  const needsGeneration =
    chosenSelections.length > 0 &&
    (shadowingItems.length !== chosenSelections.length ||
      shadowingItems.some((item) => !item.markedSentence) ||
      chosenSelections.some(
        (sel) => shadowingSnapshot[sel.chunkId] !== currentSnapshot[sel.chunkId]
      ));

  const runGeneration = async () => {
    if (chosenSelections.length === 0) return;
    if (!settings.apiKey.trim()) {
      setError('Please enter your Gemini API Key in API Settings to generate the shadowing guide.');
      onOpenSettings();
      return;
    }

    setError(null);
    setIsLoading(true);
    try {
      const guides = await generateShadowingGuides(settings, chosenSelections);
      onShadowingGenerated(guides, currentSnapshot);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to generate Shadowing Guide.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (needsGeneration && !isLoading) {
      runGeneration();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsGeneration]);

  return (
    <section aria-labelledby="step4-heading">
      <div className="page-header">
        <div>
          <h2 id="step4-heading" className="page-title">
            Step 4: Clean Shadowing Guide
          </h2>
          <p className="page-description">
            Syllables are separated by dots (<code>.</code>),{' '}
            <strong className="shadowing-stress">bold green syllables</strong> show primary stress,
            and <code>/</code> marks natural thought pauses, followed by Lisbon European Portuguese
            IPA.{' '}
            <a
              href="https://european-portuguese.info/"
              target="_blank"
              rel="noopener noreferrer"
              className="ipa-reference-link"
            >
              PT-PT Pronunciation &amp; IPA Reference →
            </a>
          </p>
        </div>

        {!isLoading && shadowingItems.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={runGeneration}
          >
            <RefreshCw size={14} />
            Regenerate
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {isLoading ? (
        <div className="card loading-state">
          <Loader2 size={28} className="spin" color="var(--accent-primary)" />
          <div>
            <strong>Generating Lisbon PT-PT stress marks &amp; IPA...</strong>
          </div>
        </div>
      ) : (
        <div className="shadowing-list">
          {shadowingItems.map((item) => (
            <article key={item.sentenceId} className="shadowing-card">
              <ShadowingSentence
                text={item.markedSentence || item.markedHtml || item.plainSentence}
              />
              <p className="shadowing-ipa">{item.ipa}</p>
            </article>
          ))}
        </div>
      )}

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to Review
        </button>

        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={isLoading || shadowingItems.length === 0}
          onClick={onNext}
        >
          Prepare Audio Drill
          <ArrowRight size={17} />
        </button>
      </div>
    </section>
  );
};
