import React, { useEffect, useMemo, useState } from 'react';
import {
  AppSettings,
  AudioSpeedMode,
  CefrLevel,
  ChunkChatMessage,
  CustomExtractionRule,
  ExtractedChunk,
  GrammarSourceFile,
  PracticeCardData,
  ReviewedSentence,
  SessionState,
  ShadowingItem,
  StepId,
} from './types';
import {
  clearSession,
  INITIAL_SESSION,
  loadCustomExtractionRules,
  loadSession,
  loadSettings,
  saveCustomExtractionRules,
  saveSession,
  saveSettings,
} from './utils/storage';
import {
  deleteUploadedGrammarSource,
  loadAllGrammarSources,
  readBrowserGrammarFile,
  saveUploadedGrammarSource,
} from './utils/grammarSources';
import { fetchSharedLearnedRules } from './services/supabaseRules';
import { HeaderStepper } from './components/HeaderStepper';
import { SettingsModal } from './components/SettingsModal';
import { LearnedRulesModal } from './components/LearnedRulesModal';
import { Step1Extraction } from './components/Step1Extraction';
import { Step2Practice } from './components/Step2Practice';
import { Step3Review } from './components/Step3Review';
import { Step4Shadowing } from './components/Step4Shadowing';
import { Step5AudioDrill } from './components/Step5AudioDrill';

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [session, setSession] = useState<SessionState>(() => loadSession());
  const [customRules, setCustomRules] = useState<CustomExtractionRule[]>(() =>
    loadCustomExtractionRules()
  );
  const [sharedRules, setSharedRules] = useState<CustomExtractionRule[]>([]);
  const [grammarSources, setGrammarSources] = useState<GrammarSourceFile[]>([]);
  const [isRefreshingSources, setIsRefreshingSources] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLearnedRulesOpen, setIsLearnedRulesOpen] = useState(false);

  const handleRefreshGrammarSources = async () => {
    setIsRefreshingSources(true);
    try {
      const loaded = await loadAllGrammarSources();
      setGrammarSources(loaded);
    } finally {
      setIsRefreshingSources(false);
    }
  };

  useEffect(() => {
    handleRefreshGrammarSources();
    let cancelled = false;
    fetchSharedLearnedRules(2500).then((remoteRules) => {
      if (!cancelled && remoteRules.length > 0) {
        setSharedRules(remoteRules);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveRules = useMemo(() => {
    const seen = new Set(customRules.map((r) => r.ruleText.trim().toLowerCase()));
    const uniqueShared = sharedRules.filter((r) => {
      const key = r.ruleText.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return [...customRules, ...uniqueShared];
  }, [customRules, sharedRules]);

  const handleUploadGrammarFiles = async (fileList: FileList) => {
    const files = Array.from(fileList);
    for (const file of files) {
      const parsed = await readBrowserGrammarFile(file);
      await saveUploadedGrammarSource(parsed);
    }
    await handleRefreshGrammarSources();
  };

  const handleDeleteUploadedGrammar = async (id: string) => {
    await deleteUploadedGrammarSource(id);
    await handleRefreshGrammarSources();
  };

  useEffect(() => {
    saveSession(session);
  }, [session]);

  useEffect(() => {
    saveCustomExtractionRules(customRules);
  }, [customRules]);

  const handleAddCustomRule = (ruleText: string, chunkContext?: string) => {
    const trimmed = ruleText.trim();
    if (!trimmed) return;
    const newRule: CustomExtractionRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ruleText: trimmed,
      chunkContext: chunkContext?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    setCustomRules((prev) => [newRule, ...prev]);
  };

  const handleUpdateCustomRule = (id: string, ruleText: string) => {
    const trimmed = ruleText.trim();
    if (!trimmed) return;
    setCustomRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, ruleText: trimmed } : rule))
    );
  };

  const handleDeleteCustomRule = (id: string) => {
    setCustomRules((prev) => prev.filter((rule) => rule.id !== id));
  };

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const goToStep = (step: StepId) => {
    setSession((prev) => ({
      ...prev,
      currentStep: step,
      maxReachedStep: Math.max(prev.maxReachedStep, step) as StepId,
    }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleResetSession = () => {
    const hasProgress =
      session.sourceText.trim().length > 0 || session.extractedChunks.length > 0;
    if (
      hasProgress &&
      !window.confirm('Start a new session? This will clear your current text, sentences, and drill.')
    ) {
      return;
    }
    clearSession();
    setSession({ ...INITIAL_SESSION });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const selectedChunks = useMemo(() => {
    return session.selectedChunkIds
      .map((id) => session.extractedChunks.find((c) => c.id === id))
      .filter((c): c is ExtractedChunk => Boolean(c));
  }, [session.extractedChunks, session.selectedChunkIds]);

  const handleChangeCefr = (level: CefrLevel) => {
    setSession((prev) => ({
      ...prev,
      cefrLevel: level,
      // Re-calibrate practice prompts/examples when CEFR level changes
      practiceByChunk: {},
    }));
  };

  const handleChunksExtracted = (chunks: ExtractedChunk[]) => {
    setSession((prev) => ({
      ...prev,
      extractedChunks: chunks,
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
      maxReachedStep: 1,
    }));
  };

  const handleUpdateChunkChat = (chunkId: string, messages: ChunkChatMessage[]) => {
    setSession((prev) => ({
      ...prev,
      chunkChatsById: {
        ...prev.chunkChatsById,
        [chunkId]: messages,
      },
    }));
  };

  const handleToggleChunk = (chunkId: string) => {
    setSession((prev) => {
      const exists = prev.selectedChunkIds.includes(chunkId);
      if (exists) {
        return {
          ...prev,
          selectedChunkIds: prev.selectedChunkIds.filter((id) => id !== chunkId),
        };
      }
      if (prev.selectedChunkIds.length >= 3) {
        return prev;
      }
      return {
        ...prev,
        selectedChunkIds: [...prev.selectedChunkIds, chunkId],
      };
    });
  };

  const handleCustomChunkAdded = (chunk: ExtractedChunk) => {
    setSession((prev) => {
      const shouldAutoSelect = prev.selectedChunkIds.length < 3;
      return {
        ...prev,
        extractedChunks: [...prev.extractedChunks, chunk],
        selectedChunkIds: shouldAutoSelect
          ? [...prev.selectedChunkIds, chunk.id]
          : prev.selectedChunkIds,
      };
    });
  };

  const handlePracticeGenerated = (cards: Record<string, PracticeCardData>) => {
    setSession((prev) => ({
      ...prev,
      practiceByChunk: {
        ...prev.practiceByChunk,
        ...cards,
      },
    }));
  };

  const handleUpdatePrompt = (
    chunkId: string,
    update: {
      journalingPromptPt: string;
      journalingQuestions: string[];
      questionIndex: number;
      sampleAnswerPt?: string;
    }
  ) => {
    setSession((prev) => {
      const existing = prev.practiceByChunk[chunkId];
      if (!existing) return prev;
      const prevUsed = existing.previousPromptsPt || [];
      const nextUsed = prevUsed.includes(update.journalingPromptPt)
        ? prevUsed
        : [...prevUsed, update.journalingPromptPt];
      return {
        ...prev,
        practiceByChunk: {
          ...prev.practiceByChunk,
          [chunkId]: {
            ...existing,
            journalingPromptPt: update.journalingPromptPt,
            journalingQuestions: update.journalingQuestions,
            questionIndex: update.questionIndex,
            previousPromptsPt: nextUsed,
            sampleAnswerPt: update.sampleAnswerPt,
          },
        },
      };
    });
  };

  const handleSampleAnswerGenerated = (chunkId: string, sampleAnswerPt: string) => {
    setSession((prev) => {
      const existing = prev.practiceByChunk[chunkId];
      if (!existing) return prev;
      return {
        ...prev,
        practiceByChunk: {
          ...prev.practiceByChunk,
          [chunkId]: {
            ...existing,
            sampleAnswerPt,
          },
        },
      };
    });
  };

  const handleUpdateVariation = (
    chunkId: string,
    variationIndex: number,
    correctedSentence: string
  ) => {
    setSession((prev) => {
      const existing = prev.practiceByChunk[chunkId];
      if (!existing) return prev;
      const nextVariations = existing.variationsPt.map((v, idx) =>
        idx === variationIndex ? correctedSentence : v
      );
      return {
        ...prev,
        practiceByChunk: {
          ...prev.practiceByChunk,
          [chunkId]: {
            ...existing,
            variationsPt: nextVariations,
          },
        },
      };
    });
  };

  const handleChangeDraft = (chunkId: string, text: string) => {
    setSession((prev) => ({
      ...prev,
      draftsByChunk: {
        ...prev.draftsByChunk,
        [chunkId]: text,
      },
    }));
  };

  const handleReviewCompleted = (
    sentences: ReviewedSentence[],
    snapshot: Record<string, string>
  ) => {
    setSession((prev) => {
      // Preserve previously selected favorites and Q&A chats for sentences that still exist
      const validFavorites: Record<string, string> = {};
      for (const [cId, sId] of Object.entries(prev.selectedSentenceByChunk || {})) {
        if (sentences.some((s) => s.chunkId === cId && s.id === sId)) {
          validFavorites[cId] = sId;
        }
      }
      const validChats: Record<string, ChunkChatMessage[]> = {};
      for (const [sId, msgs] of Object.entries(prev.reviewChatsBySentenceId || {})) {
        if (sentences.some((s) => s.id === sId)) {
          validChats[sId] = msgs;
        }
      }
      return {
        ...prev,
        reviewedSentences: sentences,
        reviewedDraftsSnapshot: snapshot,
        reviewChatsBySentenceId: validChats,
        selectedSentenceByChunk: validFavorites,
      };
    });
  };

  const handleUpdateReviewChat = (
    sentenceId: string,
    messages: ChunkChatMessage[]
  ) => {
    setSession((prev) => ({
      ...prev,
      reviewChatsBySentenceId: {
        ...(prev.reviewChatsBySentenceId || {}),
        [sentenceId]: messages,
      },
    }));
  };

  const handleUpdateReviewedSentence = (updated: ReviewedSentence) => {
    setSession((prev) => ({
      ...prev,
      reviewedSentences: (prev.reviewedSentences || []).map((s) =>
        s.id === updated.id ? updated : s
      ),
    }));
  };

  const handleSelectFavoriteSentence = (chunkId: string, sentenceId: string) => {
    setSession((prev) => ({
      ...prev,
      selectedSentenceByChunk: {
        ...(prev.selectedSentenceByChunk || {}),
        [chunkId]: sentenceId,
      },
    }));
  };

  const handleShadowingGenerated = (
    items: ShadowingItem[],
    snapshot: Record<string, string>
  ) => {
    setSession((prev) => ({
      ...prev,
      shadowingItems: items,
      shadowingSnapshot: snapshot,
    }));
  };

  const handleChangeSpeedMode = (mode: AudioSpeedMode) => {
    setSession((prev) => ({
      ...prev,
      speedMode: mode,
    }));
  };

  return (
    <div className="app-shell">
      <HeaderStepper
        currentStep={session.currentStep}
        maxReachedStep={session.maxReachedStep}
        hasApiKey={Boolean(settings.apiKey.trim())}
        learnedRulesCount={effectiveRules.length}
        grammarSources={grammarSources}
        isRefreshingSources={isRefreshingSources}
        onSelectStep={goToStep}
        onOpenLearnedRules={() => setIsLearnedRulesOpen(true)}
        onRefreshGrammarSources={handleRefreshGrammarSources}
        onUploadGrammarFiles={handleUploadGrammarFiles}
        onDeleteUploadedGrammar={handleDeleteUploadedGrammar}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onResetSession={handleResetSession}
      />

      <main className="main-content">
        {session.currentStep === 1 && (
          <Step1Extraction
            settings={settings}
            cefrLevel={session.cefrLevel}
            sourceText={session.sourceText}
            extractedChunks={session.extractedChunks}
            selectedChunkIds={session.selectedChunkIds}
            chunkChatsById={session.chunkChatsById}
            customRules={effectiveRules}
            grammarSources={grammarSources}
            onChangeCefr={handleChangeCefr}
            onChangeSourceText={(text) =>
              setSession((prev) => ({ ...prev, sourceText: text }))
            }
            onChunksExtracted={handleChunksExtracted}
            onCustomChunkAdded={handleCustomChunkAdded}
            onToggleChunk={handleToggleChunk}
            onUpdateChunkChat={handleUpdateChunkChat}
            onReportMistake={handleAddCustomRule}
            onOpenLearnedRules={() => setIsLearnedRulesOpen(true)}
            onNext={() => goToStep(2)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {session.currentStep === 2 && (
          <Step2Practice
            settings={settings}
            cefrLevel={session.cefrLevel}
            selectedChunks={selectedChunks}
            practiceByChunk={session.practiceByChunk}
            draftsByChunk={session.draftsByChunk}
            learnedRules={effectiveRules}
            onPracticeGenerated={handlePracticeGenerated}
            onUpdatePrompt={handleUpdatePrompt}
            onUpdateVariation={handleUpdateVariation}
            onReportMistake={handleAddCustomRule}
            onSampleAnswerGenerated={handleSampleAnswerGenerated}
            onChangeDraft={handleChangeDraft}
            onBack={() => goToStep(1)}
            onSubmitForReview={() => goToStep(3)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {session.currentStep === 3 && (
          <Step3Review
            settings={settings}
            cefrLevel={session.cefrLevel}
            selectedChunks={selectedChunks}
            draftsByChunk={session.draftsByChunk}
            reviewedDraftsSnapshot={session.reviewedDraftsSnapshot}
            reviewedSentences={session.reviewedSentences}
            reviewChatsBySentenceId={session.reviewChatsBySentenceId}
            customRules={effectiveRules}
            grammarSources={grammarSources}
            selectedSentenceByChunk={session.selectedSentenceByChunk}
            onReviewCompleted={handleReviewCompleted}
            onUpdateSentence={handleUpdateReviewedSentence}
            onUpdateReviewChat={handleUpdateReviewChat}
            onSelectFavoriteSentence={handleSelectFavoriteSentence}
            onBack={() => goToStep(2)}
            onGenerateShadowing={() => goToStep(4)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {session.currentStep === 4 && (
          <Step4Shadowing
            settings={settings}
            selectedChunks={selectedChunks}
            reviewedSentences={session.reviewedSentences}
            selectedSentenceByChunk={session.selectedSentenceByChunk}
            shadowingItems={session.shadowingItems}
            shadowingSnapshot={session.shadowingSnapshot}
            onShadowingGenerated={handleShadowingGenerated}
            onBack={() => goToStep(3)}
            onNext={() => goToStep(5)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {session.currentStep === 5 && (
          <Step5AudioDrill
            settings={settings}
            session={session}
            shadowingItems={session.shadowingItems}
            speedMode={session.speedMode}
            onChangeSpeedMode={handleChangeSpeedMode}
            onBack={() => goToStep(4)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      {isSettingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {isLearnedRulesOpen && (
        <LearnedRulesModal
          rules={effectiveRules}
          onAddRule={handleAddCustomRule}
          onUpdateRule={handleUpdateCustomRule}
          onDeleteRule={handleDeleteCustomRule}
          onClose={() => setIsLearnedRulesOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
