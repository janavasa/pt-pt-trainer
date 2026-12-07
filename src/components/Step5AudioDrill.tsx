import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileDown,
  Gauge,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Square,
  Star,
  Volume2,
} from 'lucide-react';
import {
  AppSettings,
  AudioSpeedMode,
  SessionState,
  ShadowingItem,
} from '../types';
import { synthesizePtPtBatchDrill } from '../services/gemini';
import {
  buildCombinedDrillAudio,
  CombinedDrillAudio,
  computeRepeatPauseSec,
  DecodedAudioClip,
  decodeGeminiAudio,
  splitBatchAudioIntoSentences,
} from '../utils/audioEngine';
import { buildObsidianMarkdown } from '../utils/markdownExport';
import { sanitizeMarkedHtml } from '../utils/sentences';
import { speakPtPtInstant, stopPtPtWebSpeech } from '../utils/webSpeech';

interface Step5AudioDrillProps {
  settings: AppSettings;
  session: SessionState;
  shadowingItems: ShadowingItem[];
  speedMode: AudioSpeedMode;
  onChangeSpeedMode: (mode: AudioSpeedMode) => void;
  onBack: () => void;
  onOpenSettings: () => void;
}

type DrillScope = 'all9' | 'top3';

interface CachedDrillBundle {
  clips: DecodedAudioClip[];
  combined: CombinedDrillAudio;
}

interface DrillDisplaySentence {
  id: string;
  chunkId: string;
  plainSentence: string;
  markedHtml?: string;
  ipa?: string;
  isSelectedForShadowing: boolean;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const Step5AudioDrill: React.FC<Step5AudioDrillProps> = ({
  settings,
  session,
  shadowingItems,
  speedMode,
  onChangeSpeedMode,
  onBack,
  onOpenSettings,
}) => {
  const [drillScope, setDrillScope] = useState<DrillScope>('all9');
  const [cache, setCache] = useState<Record<string, CachedDrillBundle>>({});
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tier 1 (Web Speech) state
  const [speakingSingleId, setSpeakingSingleId] = useState<string | null>(null);

  // Tier 2 (Master Gemini TTS Full Drill) state
  const [isPlayingMaster, setIsPlayingMaster] = useState(false);
  const [masterTimeSec, setMasterTimeSec] = useState(0);

  // Markdown export UI state
  const [copiedMd, setCopiedMd] = useState(false);
  const [showMdPreview, setShowMdPreview] = useState(false);

  const masterAudioRef = useRef<HTMLAudioElement | null>(null);

  // Build unified sentence lists (all 9 validated personal sentences + top 3 chosen shadowing sentences)
  const allFinalSentences: DrillDisplaySentence[] = useMemo(() => {
    const shadowingBySentenceId = new Map<string, ShadowingItem>();
    shadowingItems.forEach((item) => shadowingBySentenceId.set(item.sentenceId, item));

    if (session.reviewedSentences.length > 0) {
      return session.reviewedSentences.map((s) => {
        const shadow = shadowingBySentenceId.get(s.id);
        return {
          id: s.id,
          chunkId: s.chunkId,
          plainSentence: s.currentText,
          markedHtml: shadow?.markedHtml,
          ipa: shadow?.ipa,
          isSelectedForShadowing: Boolean(shadow),
        };
      });
    }

    return shadowingItems.map((item) => ({
      id: item.sentenceId,
      chunkId: item.chunkId,
      plainSentence: item.plainSentence,
      markedHtml: item.markedHtml,
      ipa: item.ipa,
      isSelectedForShadowing: true,
    }));
  }, [session.reviewedSentences, shadowingItems]);

  const activeDrillSentences: DrillDisplaySentence[] = useMemo(() => {
    if (drillScope === 'top3' && shadowingItems.length > 0) {
      return shadowingItems.map((item) => ({
        id: item.sentenceId,
        chunkId: item.chunkId,
        plainSentence: item.plainSentence,
        markedHtml: item.markedHtml,
        ipa: item.ipa,
        isSelectedForShadowing: true,
      }));
    }
    return allFinalSentences;
  }, [drillScope, allFinalSentences, shadowingItems]);

  const sentencesSignature = activeDrillSentences.map((i) => i.plainSentence).join('||');
  const cacheKey = `${drillScope}::${speedMode}::${settings.ttsModel}::${settings.ttsVoice}::${sentencesSignature}`;
  const currentBundle = cache[cacheKey];

  const markdownContent = useMemo(() => buildObsidianMarkdown(session), [session]);

  const stopAllPlayback = () => {
    stopPtPtWebSpeech();
    setSpeakingSingleId(null);
    if (masterAudioRef.current) {
      masterAudioRef.current.pause();
      masterAudioRef.current.currentTime = 0;
    }
    setIsPlayingMaster(false);
    setMasterTimeSec(0);
  };

  useEffect(() => {
    stopAllPlayback();
  }, [cacheKey]);

  useEffect(() => {
    return () => {
      stopAllPlayback();
    };
  }, []);

  /**
   * Tier 1: Instant individual sentence playback via browser Web Speech API (pt-PT) — 0 API calls!
   */
  const handleListenSingle = (item: DrillDisplaySentence) => {
    if (masterAudioRef.current && !masterAudioRef.current.paused) {
      masterAudioRef.current.pause();
      setIsPlayingMaster(false);
    }

    if (speakingSingleId === item.id) {
      stopPtPtWebSpeech();
      setSpeakingSingleId(null);
      return;
    }

    setError(null);
    setSpeakingSingleId(item.id);
    speakPtPtInstant(item.plainSentence, {
      speedMode,
      onEnd: () => setSpeakingSingleId((prev) => (prev === item.id ? null : prev)),
      onError: (msg) => {
        setError(msg);
        setSpeakingSingleId(null);
      },
    });
  };

  /**
   * Tier 2: Synthesize ALL sentences in ONE SINGLE Gemini TTS API call (1 RPD),
   * split cleanly on inter-sentence silences, and assemble comfortable repetition pauses.
   */
  const generateFullDrillBatch = async (autoPlayAfter = false) => {
    if (activeDrillSentences.length === 0) return;
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key in API Settings to synthesize the Full Drill.');
      onOpenSettings();
      return;
    }

    stopAllPlayback();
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
          : 'Failed to synthesize European Portuguese Full Drill audio.'
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleToggleMaster = () => {
    // Stop Tier 1 Web Speech if active
    stopPtPtWebSpeech();
    setSpeakingSingleId(null);

    if (!currentBundle) {
      generateFullDrillBatch(true);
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
    const speedTag = speedMode === 'natural' ? 'natural' : 'slow';
    const scopeTag = drillScope === 'all9' ? 'full-9' : 'top-3';
    const a = document.createElement('a');
    a.href = currentBundle.combined.wavUrl;
    a.download = `pt-pt-drill-${scopeTag}-${speedTag}-${today}.wav`;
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
    <section aria-labelledby="step5-heading">
      <div className="page-header">
        <div>
          <h2 id="step5-heading" className="page-title">
            Step 5: Audio Drill &amp; Full Markdown Export
          </h2>
          <p className="page-description">
            <strong>Tier 1:</strong> Instant individual playback uses browser Web Speech (
            <code>pt-PT</code>, 0 API calls). <strong>Tier 2:</strong>{' '}
            <strong>&ldquo;Play Full Drill&rdquo;</strong> synthesizes the entire drill in{' '}
            <strong>1 single Gemini TTS request</strong> with comfortable repeat pauses.
          </p>
        </div>

        <div>
          <span className="field-label" style={{ marginBottom: 6 }}>
            Speaking Speed
          </span>
          <div className="segmented" role="radiogroup" aria-label="Audio speaking speed">
            <button
              type="button"
              role="radio"
              aria-checked={speedMode === 'natural'}
              className={`segmented-btn ${speedMode === 'natural' ? 'active' : ''}`}
              disabled={isSynthesizing}
              onClick={() => onChangeSpeedMode('natural')}
            >
              <Gauge size={14} />
              Natural Pace
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={speedMode === 'slow'}
              className={`segmented-btn ${speedMode === 'slow' ? 'active' : ''}`}
              disabled={isSynthesizing}
              onClick={() => onChangeSpeedMode('slow')}
            >
              Slow &amp; Clear (0.85x)
            </button>
          </div>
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

      {/* Tier 2: Combined Full Drill Master Player (1 Single Gemini TTS Request) */}
      <div className="drill-master-card">
        <div className="drill-controls-row">
          <div>
            <span className="practice-index">
              Tier 2 · Full Drill (1 Single Gemini TTS Request)
            </span>
            <h3 style={{ margin: '6px 0 4px', fontSize: 19, fontWeight: 700 }}>
              Sequential Shadowing Drill (2× per sentence)
            </h3>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              Synthesizes all {activeDrillSentences.length} sentences in 1 batch call, then
              inserts comfortable repeat pauses between each sentence.
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10 }}>
            {allFinalSentences.length > shadowingItems.length && shadowingItems.length > 0 && (
              <div className="segmented" role="radiogroup" aria-label="Full drill scope">
                <button
                  type="button"
                  role="radio"
                  aria-checked={drillScope === 'all9'}
                  className={`segmented-btn ${drillScope === 'all9' ? 'active' : ''}`}
                  disabled={isSynthesizing}
                  onClick={() => setDrillScope('all9')}
                >
                  All {allFinalSentences.length} Sentences
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={drillScope === 'top3'}
                  className={`segmented-btn ${drillScope === 'top3' ? 'active' : ''}`}
                  disabled={isSynthesizing}
                  onClick={() => setDrillScope('top3')}
                >
                  {shadowingItems.length} Selected Shadowing
                </button>
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={isSynthesizing || activeDrillSentences.length === 0}
                onClick={handleToggleMaster}
              >
                {isSynthesizing ? (
                  <>
                    <Loader2 size={17} className="spin" />
                    Synthesizing Batch (1 Call)...
                  </>
                ) : isPlayingMaster ? (
                  <>
                    <Pause size={17} />
                    Pause Full Drill
                  </>
                ) : (
                  <>
                    <Play size={17} />
                    Play Full Drill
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
                    Download Full Drill Audio (.wav)
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={isSynthesizing}
                    onClick={() => generateFullDrillBatch(false)}
                    title="Regenerate batch Full Drill audio (1 TTS API call)"
                  >
                    <RefreshCw size={15} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {currentBundle ? (
          <>
            {/* Interactive Segmented Timeline */}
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
                      Listening: Sentence {activeSegment.sentenceIndex + 1} (Pass{' '}
                      {activeSegment.pass}/2)
                    </strong>
                  ) : (
                    <strong style={{ color: 'var(--accent-warm)' }}>
                      Your turn — Repeat Sentence {activeSegment.sentenceIndex + 1} aloud!
                    </strong>
                  )
                ) : (
                  'Ready · Green blocks = PT-PT audio, Rose blocks = repeat pauses'
                )}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>
                {formatTime(masterTimeSec)} / {formatTime(currentBundle.combined.totalDurationSec)}
              </span>
            </div>
          </>
        ) : (
          <div className="timeline-status" style={{ marginTop: 14 }}>
            <span>
              Click <strong>&ldquo;Play Full Drill&rdquo;</strong> to synthesize all{' '}
              {activeDrillSentences.length} sentences in <strong>1 single Gemini TTS request</strong>{' '}
              ({settings.ttsModel} · {settings.ttsVoice}).
            </span>
          </div>
        )}
      </div>

      {/* Tier 1: Individual Instant Sentence Players (Browser Web Speech pt-PT — 0 API Calls) */}
      <div className="card" style={{ marginTop: 20 }}>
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
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
            Individual Sentence Playback ({activeDrillSentences.length} Sentences)
          </h3>
          <span className="badge badge-success">
            <Volume2 size={12} />
            Web Speech (pt-PT) · 0 API Calls
          </span>
        </div>

        {activeDrillSentences.map((item, idx) => {
          const clip = currentBundle?.clips[idx];
          const pauseSec = clip ? computeRepeatPauseSec(clip.durationSec, speedMode) : null;
          const isSpeakingSingle = speakingSingleId === item.id;
          const isMasterSpeak =
            isPlayingMaster &&
            activeSegment?.sentenceIndex === idx &&
            activeSegment.type === 'speak';
          const isMasterPause =
            isPlayingMaster &&
            activeSegment?.sentenceIndex === idx &&
            activeSegment.type === 'pause';

          return (
            <div
              key={item.id}
              className={`drill-sentence-row ${
                isSpeakingSingle || isMasterSpeak ? 'active-playing' : ''
              } ${isMasterPause ? 'active-pause' : ''}`}
            >
              <div style={{ flex: 1 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 4,
                    flexWrap: 'wrap',
                  }}
                >
                  <span className="practice-index">Sentence {idx + 1}</span>
                  {item.isSelectedForShadowing && (
                    <span className="badge badge-success">
                      <Star size={11} />
                      Selected for Shadowing
                    </span>
                  )}
                  {clip && pauseSec !== null && (
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {clip.durationSec.toFixed(1)}s audio · {pauseSec.toFixed(1)}s repeat pause
                    </span>
                  )}
                  {isMasterPause && (
                    <span className="badge badge-warning">Repeat aloud now</span>
                  )}
                </div>

                {item.markedHtml ? (
                  <p
                    className="shadowing-marked"
                    style={{ fontSize: 18, margin: '2px 0 4px' }}
                    dangerouslySetInnerHTML={{
                      __html: sanitizeMarkedHtml(item.markedHtml),
                    }}
                  />
                ) : (
                  <p
                    className="shadowing-marked"
                    style={{ fontSize: 17, margin: '2px 0 2px' }}
                  >
                    {item.plainSentence}
                  </p>
                )}

                {item.ipa && (
                  <div
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 13,
                      color: 'var(--ink-muted)',
                    }}
                  >
                    {item.ipa}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`btn ${isSpeakingSingle ? 'btn-warm' : 'btn-secondary'}`}
                onClick={() => handleListenSingle(item)}
                title="Instant European Portuguese playback via browser Web Speech (0 API calls)"
              >
                {isSpeakingSingle ? (
                  <>
                    <Square size={14} />
                    Stop
                  </>
                ) : (
                  <>
                    <Volume2 size={15} />
                    Listen
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Full Obsidian Markdown Export */}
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
              Full Obsidian Markdown Export
            </h3>
            <p style={{ margin: '5px 0 0', fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              Includes all 3 PT-PT chunks, English explanations, usage variations,{' '}
              <strong>all 9 of your personal sentences</strong> (highlighting{' '}
              <code>⭐ [Selected for Drill]</code>), and the Shadowing Guide (stress marks + IPA).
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
            {showMdPreview ? 'Hide Markdown Preview' : 'Preview Obsidian Markdown'}
          </button>

          {showMdPreview && <pre className="markdown-preview">{markdownContent}</pre>}
        </div>
      </div>

      <div className="step-footer">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to Shadowing Guide
        </button>

        <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
          All progress is saved locally in your browser.
        </span>
      </div>
    </section>
  );
};
