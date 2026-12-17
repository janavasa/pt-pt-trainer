import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Flag,
  ImagePlus,
  KeyRound,
  Loader2,
  MessageCircle,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  ChunkChatMessage,
  CustomExtractionRule,
  ExplanationLanguage,
  ExtractedChunk,
  GrammarSourceFile,
} from '../types';
import {
  askAboutChunk,
  explainCustomChunk,
  extractChunks,
  extractTextFromImage,
} from '../services/gemini';
import { getLocalizedText } from '../utils/localization';
import { stripMarkdownFormatting } from '../utils/sentences';
import { ExplanationLangToggle } from './ExplanationLangToggle';
import { ContextualDiacritics } from './DiacriticsBar';

interface Step1ExtractionProps {
  settings: AppSettings;
  cefrLevel: CefrLevel;
  sourceText: string;
  extractedChunks: ExtractedChunk[];
  selectedChunkIds: string[];
  chunkChatsById: Record<string, ChunkChatMessage[]>;
  customRules: CustomExtractionRule[];
  grammarSources: GrammarSourceFile[];
  onChangeSourceText: (text: string) => void;
  onChunksExtracted: (chunks: ExtractedChunk[]) => void;
  onCustomChunkAdded: (chunk: ExtractedChunk) => void;
  onToggleChunk: (chunkId: string) => void;
  onUpdateChunkChat: (chunkId: string, messages: ChunkChatMessage[]) => void;
  onReportMistake: (ruleText: string, chunkContext: string) => void | Promise<void>;
  onOpenLearnedRules: () => void;
  onNext: () => void;
  onOpenSettings: () => void;
}

const MAX_SELECTED_CHUNKS = 3;

export const Step1Extraction: React.FC<Step1ExtractionProps> = ({
  settings,
  cefrLevel,
  sourceText,
  extractedChunks,
  selectedChunkIds,
  chunkChatsById,
  customRules,
  grammarSources,
  onChangeSourceText,
  onChunksExtracted,
  onCustomChunkAdded,
  onToggleChunk,
  onUpdateChunkChat,
  onReportMistake,
  onOpenLearnedRules,
  onNext,
  onOpenSettings,
}) => {
  const [imageFile, setImageFile] = useState<{
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isExtractingImage, setIsExtractingImage] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [reportingChunkId, setReportingChunkId] = useState<string | null>(null);
  const [reportDraft, setReportDraft] = useState('');
  const [reportedChunkIds, setReportedChunkIds] = useState<Record<string, boolean>>({});
  const [openChatByChunk, setOpenChatByChunk] = useState<Record<string, boolean>>({});
  const [chunkLangs, setChunkLangs] = useState<Record<string, ExplanationLanguage>>({});
  const [chatDraftsByChunk, setChatDraftsByChunk] = useState<Record<string, string>>({});
  const [sendingChatByChunk, setSendingChatByChunk] = useState<Record<string, boolean>>({});
  const [cooldownByChunk, setCooldownByChunk] = useState<Record<string, boolean>>({});
  const [chatErrorByChunk, setChatErrorByChunk] = useState<Record<string, string | null>>({});
  const [showSourceRef, setShowSourceRef] = useState(true);
  const [customChunkInput, setCustomChunkInput] = useState('');
  const [isAddingCustomChunk, setIsAddingCustomChunk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const customChunkInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastChatSentAtRef = useRef<Record<string, number>>({});
  const cooldownTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      Object.values(cooldownTimersRef.current).forEach((timerId) => window.clearTimeout(timerId));
    };
  }, []);

  const requiredSelections = Math.min(MAX_SELECTED_CHUNKS, extractedChunks.length || MAX_SELECTED_CHUNKS);
  const canProceed =
    extractedChunks.length > 0 && selectedChunkIds.length === requiredSelections;

  const handleFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Please upload an image file (JPG, PNG, or WebP).');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      setImageFile({
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        base64,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRunOcr = async (): Promise<string | null> => {
    if (!imageFile) return null;
    if (!settings.apiKey.trim()) {
      setError('Please add your Gemini API Key in API Settings to extract text from images.');
      onOpenSettings();
      return null;
    }

    setError(null);
    setIsExtractingImage(true);
    try {
      const ocrText = await extractTextFromImage(
        settings,
        imageFile.base64,
        imageFile.mimeType
      );
      const nextText = sourceText.trim()
        ? `${sourceText.trim()}\n\n${ocrText.trim()}`
        : ocrText.trim();
      onChangeSourceText(nextText);
      return nextText;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract text from image.');
      return null;
    } finally {
      setIsExtractingImage(false);
    }
  };

  const handleAnalyze = async () => {
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key first.');
      onOpenSettings();
      return;
    }

    setError(null);
    let textToAnalyze = sourceText.trim();

    if (!textToAnalyze && imageFile) {
      const extracted = await handleRunOcr();
      if (!extracted) return;
      textToAnalyze = extracted.trim();
    }

    if (!textToAnalyze) {
      setError('Paste European Portuguese text or upload an image first.');
      return;
    }

    setIsAnalyzing(true);
    try {
      const chunks = await extractChunks(
        settings,
        textToAnalyze,
        cefrLevel,
        customRules,
        grammarSources
      );
      setReportingChunkId(null);
      setReportDraft('');
      setReportedChunkIds({});
      setOpenChatByChunk({});
      setChatDraftsByChunk({});
      setChatErrorByChunk({});
      onChunksExtracted(chunks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze text.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSaveReport = (chunk: ExtractedChunk) => {
    const trimmed = reportDraft.trim();
    if (!trimmed) return;
    onReportMistake(trimmed, chunk.chunk);
    setReportedChunkIds((prev) => ({ ...prev, [chunk.id]: true }));
    setReportingChunkId(null);
    setReportDraft('');
  };

  const handleAddCustomChunk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customChunkInput.trim();
    if (!trimmed) return;
    if (!settings.apiKey.trim()) {
      setError('Please configure your Gemini API Key first.');
      onOpenSettings();
      return;
    }

    setError(null);
    setIsAddingCustomChunk(true);
    try {
      const customChunk = await explainCustomChunk(
        settings,
        sourceText,
        trimmed,
        cefrLevel,
        customRules,
        grammarSources
      );
      onCustomChunkAdded(customChunk);
      setCustomChunkInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not explain custom chunk.');
    } finally {
      setIsAddingCustomChunk(false);
    }
  };

  const scrollChatToBottom = (chunkId: string) => {
    requestAnimationFrame(() => {
      const el = chatScrollRefs.current[chunkId];
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  };

  const handleSendChunkQuestion = async (chunk: ExtractedChunk) => {
    const question = (chatDraftsByChunk[chunk.id] || '').trim();
    const now = Date.now();
    if (
      !question ||
      sendingChatByChunk[chunk.id] ||
      cooldownByChunk[chunk.id] ||
      now - (lastChatSentAtRef.current[chunk.id] || 0) < 3000
    ) {
      return;
    }

    if (!settings.apiKey.trim()) {
      setChatErrorByChunk((prev) => ({
        ...prev,
        [chunk.id]: 'Please configure your Gemini API Key in API Settings first.',
      }));
      onOpenSettings();
      return;
    }

    lastChatSentAtRef.current[chunk.id] = now;
    setCooldownByChunk((prev) => ({ ...prev, [chunk.id]: true }));
    if (cooldownTimersRef.current[chunk.id]) {
      window.clearTimeout(cooldownTimersRef.current[chunk.id]);
    }
    cooldownTimersRef.current[chunk.id] = window.setTimeout(() => {
      setCooldownByChunk((prev) => ({ ...prev, [chunk.id]: false }));
      delete cooldownTimersRef.current[chunk.id];
    }, 3000);

    const existingHistory = chunkChatsById[chunk.id] || [];
    const withUserMsg: ChunkChatMessage[] = [
      ...existingHistory,
      { role: 'user', text: question },
    ];

    setChatErrorByChunk((prev) => ({ ...prev, [chunk.id]: null }));
    setChatDraftsByChunk((prev) => ({ ...prev, [chunk.id]: '' }));
    onUpdateChunkChat(chunk.id, withUserMsg);
    setSendingChatByChunk((prev) => ({ ...prev, [chunk.id]: true }));
    scrollChatToBottom(chunk.id);

    try {
      const answer = await askAboutChunk(settings, {
        chunk,
        cefrLevel,
        history: existingHistory,
        question,
      });
      onUpdateChunkChat(chunk.id, [
        ...withUserMsg,
        { role: 'ai', text: answer },
      ]);
      scrollChatToBottom(chunk.id);
    } catch (err) {
      setChatErrorByChunk((prev) => ({
        ...prev,
        [chunk.id]: err instanceof Error ? err.message : 'Failed to get an answer.',
      }));
    } finally {
      setSendingChatByChunk((prev) => ({ ...prev, [chunk.id]: false }));
    }
  };

  return (
    <section aria-labelledby="step1-heading">
      {!settings.apiKey.trim() && (
        <div className="api-key-callout" role="note">
          <KeyRound size={18} className="api-key-callout-icon" aria-hidden="true" />
          <div>
            <strong>Before you start:</strong> To use this app, you need your own free Google
            Gemini API key. Getting a key is free and takes about 2 minutes —{' '}
            <a
              href="https://docs.google.com/document/d/e/2PACX-1vS9A1e04u4mj6GwWx4abogCZfKeQOolylALr7LkaAk393X93DWZJ3rqgzNRRdGbNWbxyDj_Wf8HgYMI/pub"
              target="_blank"
              rel="noopener noreferrer"
              className="api-key-callout-link"
            >
              view step-by-step instructions here →
            </a>
          </div>
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 id="step1-heading" className="page-title">
            1. Extraction
          </h2>
          <p className="page-description">
            Paste European Portuguese text or upload a photo of your notes.
          </p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      <div className="card">
        <div className="input-grid">
          <div>
            <label htmlFor="pt-source-text" className="field-label">
              European Portuguese (PT-PT) Source Text
            </label>
            <textarea
              id="pt-source-text"
              className="textarea"
              style={{ minHeight: 190 }}
              placeholder="Paste a PT-PT dialogue, article excerpt, podcast transcript, or textbook passage here..."
              value={sourceText}
              onChange={(e) => onChangeSourceText(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span className="field-label">Or Upload a Photo (Textbook / Notes)</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = '';
              }}
            />

            {!imageFile ? (
              <div
                className={`dropzone ${isDragging ? 'dragging' : ''}`}
                style={{ flex: 1 }}
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFile(f);
                }}
              >
                <ImagePlus size={28} color="var(--accent-primary)" />
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  Drop an image here or click to browse
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  Gemini Vision extracts PT-PT text from photos or handwritten notes
                </div>
              </div>
            ) : (
              <div
                className="card-subtle"
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <img
                  src={imageFile.previewUrl}
                  alt={imageFile.name}
                  className="dropzone-preview"
                />
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isExtractingImage}
                    onClick={handleRunOcr}
                  >
                    {isExtractingImage ? (
                      <>
                        <Loader2 size={14} className="spin" />
                        Reading image...
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} />
                        Extract Text from Image
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setImageFile(null)}
                    aria-label="Remove uploaded image"
                  >
                    <Trash2 size={14} />
                    Remove
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            marginTop: 18,
            display: 'flex',
            alignItems: 'center',
            justifyContent: customRules.length > 0 ? 'space-between' : 'flex-end',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          {customRules.length > 0 && (
            <button
              type="button"
              className="rules-active-pill"
              onClick={onOpenLearnedRules}
              title="Click to manage your custom learned rules"
            >
              <BookOpen size={12} />
              Applying {customRules.length} learned rule{customRules.length === 1 ? '' : 's'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={isAnalyzing || isExtractingImage || (!sourceText.trim() && !imageFile)}
            onClick={handleAnalyze}
          >
            {isAnalyzing ? (
              <>
                <Loader2 size={16} className="spin" />
                Analyzing PT-PT Text...
              </>
            ) : (
              <>
                <Sparkles size={16} />
                Analyze Text
              </>
            )}
          </button>
        </div>
      </div>

      {extractedChunks.length > 0 && (
        <div className="card" style={{ marginTop: 22 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                Select three chunks to practice
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                Pick the three European Portuguese expressions you want to turn into active
                sentences. Spot a grammar mistake? Use the <strong>Report</strong> button to flag
                it.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span
                className={`sentence-counter ${
                  selectedChunkIds.length === requiredSelections ? 'ready' : ''
                }`}
              >
                {selectedChunkIds.length} / {requiredSelections} selected
              </span>
            </div>
          </div>

          {sourceText.trim() && (
            <div className="source-ref-box">
              <button
                type="button"
                className="source-ref-toggle"
                aria-expanded={showSourceRef}
                onClick={() => setShowSourceRef((prev) => !prev)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FileText size={14} color="var(--accent-primary)" />
                  <strong>Extracted Source Text Reference</strong>
                  <span style={{ fontWeight: 400, color: 'var(--ink-muted)', fontSize: 12.5 }}>
                    (read or copy phrases below)
                  </span>
                </span>
                {showSourceRef ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {showSourceRef && (
                <div className="source-ref-body">{sourceText}</div>
              )}
            </div>
          )}

          <div className="chunk-grid">
            {extractedChunks.map((item) => {
              const isSelected = selectedChunkIds.includes(item.id);
              const isDisabled = !isSelected && selectedChunkIds.length >= MAX_SELECTED_CHUNKS;
              const isReporting = reportingChunkId === item.id;
              const wasReported = Boolean(reportedChunkIds[item.id]);
              const isChatOpen = Boolean(openChatByChunk[item.id]);
              const chatMessages = chunkChatsById[item.id] || [];
              const isSendingChat = Boolean(sendingChatByChunk[item.id]);
              const isChatCooldown = Boolean(cooldownByChunk[item.id]);
              const chatError = chatErrorByChunk[item.id];

              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={isDisabled ? -1 : 0}
                  aria-pressed={isSelected}
                  aria-disabled={isDisabled}
                  className={`chunk-card ${isSelected ? 'selected' : ''} ${
                    isDisabled ? 'disabled' : ''
                  }`}
                  onClick={() => {
                    if (!isDisabled) onToggleChunk(item.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (!isDisabled && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onToggleChunk(item.id);
                    }
                  }}
                >
                  <div className="chunk-card-top">
                    <div className="chunk-title-group">
                      <span className="chunk-phrase">
                        <strong>{item.chunk}</strong>
                      </span>
                      {item.isCustom && (
                        <span className="custom-chunk-badge">Added by me</span>
                      )}
                    </div>
                    <span className="chunk-check" aria-hidden="true">
                      <Check size={13} strokeWidth={3} />
                    </span>
                  </div>
                  {item.originalSentence && (
                    <p className="chunk-source">&ldquo;{item.originalSentence}&rdquo;</p>
                  )}
                  <div className="explanation-block-header">
                    <p className="chunk-explanation" style={{ margin: 0, flex: 1 }}>
                      {getLocalizedText(
                        item.explanation,
                        item.explanationEn,
                        chunkLangs[item.id] ?? 'pt-PT'
                      )}
                    </p>
                    <ExplanationLangToggle
                      value={chunkLangs[item.id] ?? 'pt-PT'}
                      onChange={(lang) =>
                        setChunkLangs((prev) => ({ ...prev, [item.id]: lang }))
                      }
                    />
                  </div>

                  <div
                    className="chunk-card-footer"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <div className="chunk-report-row">
                      <div className="chunk-footer-actions">
                        <button
                          type="button"
                          className={`ask-link-btn ${isChatOpen ? 'active' : ''}`}
                          aria-expanded={isChatOpen}
                          onClick={() => {
                            const nextOpen = !isChatOpen;
                            setOpenChatByChunk((prev) => ({
                              ...prev,
                              [item.id]: nextOpen,
                            }));
                            if (nextOpen) {
                              scrollChatToBottom(item.id);
                            }
                          }}
                        >
                          <MessageCircle size={12} />
                          Ask about this phrase
                          {chatMessages.length > 0 && (
                            <span className="chat-count-tag">{chatMessages.length}</span>
                          )}
                        </button>

                        {!isReporting && (
                          <button
                            type="button"
                            className="report-link-btn"
                            onClick={() => {
                              setReportingChunkId(item.id);
                              setReportDraft('');
                            }}
                          >
                            <Flag size={12} />
                            Report
                          </button>
                        )}
                      </div>

                      {wasReported && !isReporting && (
                        <span className="report-saved-badge">
                          <Check size={12} />
                          Saved to Learned Rules
                        </span>
                      )}
                    </div>

                    {isReporting && (
                      <div className="report-inline-box" style={{ marginTop: 8 }}>
                        <input
                          type="text"
                          className="input"
                          style={{ padding: '7px 10px', fontSize: 13 }}
                          placeholder='What is wrong? (e.g., "This is an adjective, not estar a + infinitive")'
                          value={reportDraft}
                          autoFocus
                          onChange={(e) => setReportDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveReport(item);
                            } else if (e.key === 'Escape') {
                              setReportingChunkId(null);
                              setReportDraft('');
                            }
                          }}
                        />
                        <div className="report-inline-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '4px 9px', fontSize: 12 }}
                            onClick={() => {
                              setReportingChunkId(null);
                              setReportDraft('');
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            disabled={!reportDraft.trim()}
                            onClick={() => handleSaveReport(item)}
                          >
                            Save Rule
                          </button>
                        </div>
                      </div>
                    )}

                    {isChatOpen && (
                      <div className="chunk-chat-box">
                        <div className="chunk-chat-header">
                          <span className="chunk-chat-title">Phrase Q&amp;A (PT-PT)</span>
                          <button
                            type="button"
                            className="chunk-chat-collapse"
                            onClick={() =>
                              setOpenChatByChunk((prev) => ({ ...prev, [item.id]: false }))
                            }
                          >
                            <ChevronUp size={13} />
                            Hide
                          </button>
                        </div>

                        <div
                          className="chunk-chat-history"
                          ref={(el) => {
                            chatScrollRefs.current[item.id] = el;
                          }}
                        >
                          {chatMessages.length === 0 ? (
                            <p className="chunk-chat-empty">
                              Ask about usage, grammar, register, or nuances for{' '}
                              <strong>&ldquo;{item.chunk}&rdquo;</strong>.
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
                            placeholder="Ask a question about usage, grammar, or nuances..."
                            value={chatDraftsByChunk[item.id] || ''}
                            disabled={isSendingChat}
                            onChange={(e) =>
                              setChatDraftsByChunk((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                if (!isSendingChat && !isChatCooldown) {
                                  handleSendChunkQuestion(item);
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
                              !(chatDraftsByChunk[item.id] || '').trim()
                            }
                            onClick={() => handleSendChunkQuestion(item)}
                          >
                            <Send size={12} />
                            Send
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            <form
              className="chunk-card custom-chunk-card"
              onSubmit={handleAddCustomChunk}
            >
              <div className="chunk-card-top">
                <label htmlFor="custom-chunk-input" className="chunk-phrase" style={{ cursor: 'pointer' }}>
                  Add your own chunk from the text
                </label>
              </div>

              <div className="custom-chunk-card-body">
                <ContextualDiacritics
                  variant="input"
                  getTarget={() => customChunkInputRef.current}
                  disabled={isAddingCustomChunk}
                >
                  <input
                    ref={customChunkInputRef}
                    id="custom-chunk-input"
                    type="text"
                    className="input"
                    style={{ padding: '9px 44px 9px 12px', fontSize: 14 }}
                    placeholder='e.g., "dar jeito", "pôr a conversa em dia"...'
                    value={customChunkInput}
                    disabled={isAddingCustomChunk}
                    onChange={(e) => setCustomChunkInput(e.target.value)}
                  />
                </ContextualDiacritics>
              </div>

              <div className="custom-chunk-card-footer">
                <button
                  type="submit"
                  className="btn btn-secondary btn-sm"
                  disabled={isAddingCustomChunk || !customChunkInput.trim()}
                >
                  {isAddingCustomChunk ? (
                    <>
                      <Loader2 size={14} className="spin" />
                      Explaining...
                    </>
                  ) : (
                    <>
                      <Plus size={14} />
                      Add &amp; Explain
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          <div className="step-footer step-footer-end">
            <span
              className={`tooltip-wrap ${!canProceed ? 'has-tooltip' : ''}`}
              data-tooltip={
                !canProceed
                  ? `Select ${requiredSelections - selectedChunkIds.length} more chunk${
                      requiredSelections - selectedChunkIds.length === 1 ? '' : 's'
                    } to continue`
                  : undefined
              }
            >
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!canProceed}
                onClick={onNext}
              >
                Next to 2. Writing Practice
                <ArrowRight size={17} />
              </button>
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
