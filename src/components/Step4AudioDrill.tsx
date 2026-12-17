import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileDown,
  Loader2,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import { AppSettings, SessionState } from '../types';
import { synthesizePtPtBatchDrill } from '../services/gemini';
import {
  buildCombinedDrillAudio,
  CombinedDrillAudio,
  DecodedAudioClip,
  decodeGeminiAudio,
  splitBatchAudioIntoSentences,
} from '../utils/audioEngine';
import { buildObsidianMarkdown } from '../utils/markdownExport';
import { buildPtStressSegments } from '../utils/sentences';

interface Step4AudioDrillProps {
  settings: AppSettings;
  session: SessionState;
  onBack: () => void;
  onOpenSettings: () => void;
}

interface CachedDrillBundle {
  clips: DecodedAudioClip[];
  combined: CombinedDrillAudio;
}

interface DrillDisplaySentence {
  id: string;
  chunkId: string;
  plainSentence: string;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const Step4AudioDrill: React.FC<Step4AudioDrillProps> = ({
  settings,
  session,
  onBack,
  onOpenSettings,
}) => {
  const speedMode = 'natural' as const;
  const [cache, setCache] = useState<Record<string, CachedDrillBundle>>({});
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Main sequential audio drill player state
  const [isPlayingMaster, setIsPlayingMaster] = useState(false);
  const [masterTimeSec, setMasterTimeSec] = useState(0);

  // Markdown export UI state
  const [copiedMd, setCopiedMd] = useState(false);
  const [showMdPreview, setShowMdPreview] = useState(false);

  const masterAudioRef = useRef<HTMLAudioElement | null>(null);

  // Build drill list directly from the 3 final sentences selected in Step 3
  const activeDrillSentences: DrillDisplaySentence[] = useMemo(() => {
    return session.selectedChunkIds
      .map((chunkId) => {
        const sentenceId = session.selectedSentenceByChunk[chunkId];
        const sentence = session.reviewedSentences.find((s) => s.id === sentenceId);
        if (!sentence) return null;
        return {
          id: sentence.id,
          chunkId: sentence.chunkId,
          plainSentence: sentence.currentText,
        };
      })
      .filter((item): item is DrillDisplaySentence => Boolean(item));
  }, [
    session.selectedChunkIds,
    session.selectedSentenceByChunk,
    session.reviewedSentences,
  ]);

  const sentencesSignature = activeDrillSentences.map((i) => i.plainSentence).join('||');
  const cacheKey = `${speedMode}::${settings.ttsModel}::${settings.ttsVoice}::${sentencesSignature}`;
  const currentBundle = cache[cacheKey];

  const markdownContent = useMemo(
    () => buildObsidianMarkdown(session, settings.explanationLanguage),
    [session, settings.explanationLanguage]
  );

  const stopPlayback = () => {
    if (masterAudioRef.current) {
      masterAudioRef.current.pause();
      masterAudioRef.current.currentTime = 0;
    }
    setIsPlayingMaster(false);
    setMasterTimeSec(0);
  };

  useEffect(() => {
    stopPlayback();
  }, [cacheKey]);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, []);

  /**
   * Synthesize ALL selected sentences in ONE SINGLE Gemini TTS API call at natural pace,
   * split cleanly on inter-sentence silences, and assemble comfortable repetition pauses.
   */
  const generateFullDrillBatch = async (autoPlayAfter = false) => {
    if (activeDrillSentences.length === 0) return;
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings to synthesize the audio drill.');
      onOpenSettings();
      return;
    }

    stopPlayback();
    setError(null);
    setIsSynthesizing(true);

    try {
      const texts = activeDrillSentences.map((s) => s.plainSentence);
      const rawBatchAudio = await synthesizePtPtBatchDrill(settings, texts, speedMode);
      const decodedBatch = await decodeGeminiAudio(
        rawBatchAudio.base64Data,
        rawBatchAudio.mimeType
      );
      const perSentenceClips = splitBatchAudioIntoSentences(decodedBatch, texts.length);
      const combined = buildCombinedDrillAudio(perSentenceClips, speedMode);

      const bundle: CachedDrillBundle = {
        clips: perSentenceClips,
        combined,
      };

      setCache((prev) => ({
        ...prev,
        [cacheKey]: bundle,
      }));

      if (autoPlayAfter && masterAudioRef.current) {
        masterAudioRef.current.src = combined.wavUrl;
        masterAudioRef.current.currentTime = 0;
        masterAudioRef.current
          .play()
          .then(() => setIsPlayingMaster(true))
          .catch(() => {
            // Auto-play may be blocked on some browsers; user can click Play immediately
          });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to synthesize European Portuguese audio drill.'
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleToggleMaster = () => {
    if (!currentBundle) {
      void generateFullDrillBatch(true);
      return;
    }

    const audio = masterAudioRef.current;
    if (!audio) return;

    if (isPlayingMaster && !audio.paused) {
      audio.pause();
      setIsPlayingMaster(false);
      return;
    }

    if (audio.src !== currentBundle.combined.wavUrl) {
      audio.src = currentBundle.combined.wavUrl;
    }
    if (audio.ended || audio.currentTime >= currentBundle.combined.totalDurationSec - 0.05) {
      audio.currentTime = 0;
    }

    audio
      .play()
      .then(() => {
        setIsPlayingMaster(true);
      })
      .catch((err) => {
        setError(`Playback error: ${err instanceof Error ? err.message : 'Unable to play audio.'}`);
      });
  };

  const handleDownloadAudio = () => {
    if (!currentBundle) return;
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = currentBundle.combined.wavUrl;
    a.download = `pt-pt-drill-${today}.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdownContent);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2200);
    } catch {
      setError('Could not access clipboard. Use "Download .md" instead.');
    }
  };

  const handleDownloadMarkdown = () => {
    const today = new Date().toISOString().slice(0, 10);
    const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pt-pt-drill-${today}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const activeSegment = useMemo(() => {
    if (!currentBundle || (!isPlayingMaster && masterTimeSec === 0)) return null;
    return (
      currentBundle.combined.segments.find(
        (seg) => masterTimeSec >= seg.startSec && masterTimeSec < seg.endSec
      ) || null
    );
  }, [currentBundle, isPlayingMaster, masterTimeSec]);

  return (
    <section aria-labelledby="step4-heading">
      <div className="page-header">
        <div>
          <h2 id="step4-heading" className="page-title">
            Audio Drill &amp; Markdown Export
          </h2>
        </div>
      </div>

      {/* Hidden master audio element */}
      <audio
        ref={masterAudioRef}
        onTimeUpdate={(e) => setMasterTimeSec(e.currentTarget.currentTime)}
        onEnded={() => {
          setIsPlayingMaster(false);
          setMasterTimeSec(0);
        }}
        onPause={() => setIsPlayingMaster(false)}
      />

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {/* Unified Sequential Audio Drill Card */}
      <div className="card drill-unified-card">
        <div className="drill-controls-row">
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
              Audio Drill
            </h3>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={isSynthesizing || activeDrillSentences.length === 0}
              onClick={handleToggleMaster}
            >
              {isSynthesizing ? (
                <>
                  <Loader2 size={17} className="spin" />
                  Synthesizing Drill...
                </>
              ) : isPlayingMaster ? (
                <>
                  <Pause size={17} />
                  Pause Drill
                </>
              ) : (
                <>
                  <Play size={17} />
                  Play Drill
                </>
              )}
            </button>

            {currentBundle && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleDownloadAudio}
                >
                  <Download size={16} />
                  Download Audio (.wav)
                </button>

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={isSynthesizing}
                  onClick={() => void generateFullDrillBatch(false)}
                  title="Regenerate audio drill"
                >
                  <RefreshCw size={15} />
                </button>
              </>
            )}
          </div>
        </div>

        {currentBundle && (
          <>
            <div
              className="timeline-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={Math.round(currentBundle.combined.totalDurationSec)}
              aria-valuenow={Math.round(masterTimeSec)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const seekTo = ratio * currentBundle.combined.totalDurationSec;
                if (masterAudioRef.current) {
                  if (masterAudioRef.current.src !== currentBundle.combined.wavUrl) {
                    masterAudioRef.current.src = currentBundle.combined.wavUrl;
                  }
                  masterAudioRef.current.currentTime = seekTo;
                  setMasterTimeSec(seekTo);
                }
              }}
              title="Click anywhere on the bar to jump to that part of the drill"
            >
              {currentBundle.combined.segments.map((seg, i) => {
                const widthPct =
                  ((seg.endSec - seg.startSec) / currentBundle.combined.totalDurationSec) * 100;
                const isPast = masterTimeSec >= seg.endSec;
                const isCurrent =
                  masterTimeSec >= seg.startSec && masterTimeSec < seg.endSec;
                return (
                  <div
                    key={i}
                    className={`timeline-seg ${seg.type}`}
                    style={{
                      width: `${widthPct}%`,
                      opacity: isCurrent ? 1 : isPast ? 0.85 : 0.35,
                    }}
                  />
                );
              })}
            </div>

            <div className="timeline-status">
              <span>
                {activeSegment ? (
                  activeSegment.type === 'speak' ? (
                    <strong style={{ color: 'var(--accent-primary)' }}>
                      Listening: Sentence {activeSegment.sentenceIndex + 1} ({activeSegment.pass}/2)
                    </strong>
                  ) : (
                    <strong style={{ color: 'var(--accent-warm)' }}>
                      Your turn — Repeat Sentence {activeSegment.sentenceIndex + 1} aloud
                    </strong>
                  )
                ) : (
                  'Ready to play'
                )}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>
                {formatTime(masterTimeSec)} / {formatTime(currentBundle.combined.totalDurationSec)}
              </span>
            </div>
          </>
        )}

        <div className="drill-sentences-list">
          {activeDrillSentences.map((item, idx) => {
            const isMasterSpeak =
              isPlayingMaster &&
              activeSegment?.sentenceIndex === idx &&
              activeSegment.type === 'speak';
            const isMasterPause =
              isPlayingMaster &&
              activeSegment?.sentenceIndex === idx &&
              activeSegment.type === 'pause';
            const stressSegments = buildPtStressSegments(item.plainSentence);

            return (
              <div
                key={item.id}
                className={`drill-sentence-row ${isMasterSpeak ? 'active-playing' : ''} ${
                  isMasterPause ? 'active-pause' : ''
                }`}
              >
                <p className="drill-sentence-plain">
                  {stressSegments.map((seg, sIdx) =>
                    seg.stressed ? (
                      <span key={sIdx} className="drill-stress-syllable">
                        {seg.text}
                      </span>
                    ) : (
                      <React.Fragment key={sIdx}>{seg.text}</React.Fragment>
                    )
                  )}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Markdown Export */}
      <div className="card export-card">
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
              Markdown Export
            </h3>
            <p style={{ margin: '5px 0 0', fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              Download these 3 expressions and example sentences as a document.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopyMarkdown}
            >
              {copiedMd ? (
                <>
                  <Check size={16} color="var(--success)" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy size={16} />
                  Copy Markdown
                </>
              )}
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleDownloadMarkdown}
            >
              <FileDown size={16} />
              Download .md
            </button>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowMdPreview((prev) => !prev)}
          >
            {showMdPreview ? 'Hide Markdown Preview' : 'Preview Markdown'}
          </button>

          {showMdPreview && <pre className="markdown-preview">{markdownContent}</pre>}
        </div>
      </div>

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to Review
        </button>

        <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
          All progress is saved locally in your browser.
        </span>
      </div>
    </section>
  );
};
