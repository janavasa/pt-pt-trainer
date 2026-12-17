import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppSettings,
  ChunkChatMessage,
  CustomExtractionRule,
  ExtractedChunk,
  GrammarSourceFile,
  PracticeCardData,
  ReviewedSentence,
  SessionState,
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
import {
  createSyncedLearnedRule,
  deleteSyncedLearnedRule,
  fetchSyncedLearnedRules,
  updateSyncedLearnedRule,
} from './services/supabaseRules';
import { HeaderStepper } from './components/HeaderStepper';
import { AppFooter } from './components/AppFooter';
import { SettingsModal } from './components/SettingsModal';
import { LearnedRulesModal } from './components/LearnedRulesModal';
import { PtPtGroundedModal } from './components/PtPtGroundedModal';
import { Step1Extraction } from './components/Step1Extraction';
import { Step2Practice } from './components/Step2Practice';
import { Step3Review } from './components/Step3Review';
import { Step4AudioDrill } from './components/Step4AudioDrill';

type SupabaseSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [session, setSession] = useState<SessionState>(() => loadSession());
  const [customRules, setCustomRules] = useState<CustomExtractionRule[]>(() =>
    loadCustomExtractionRules()
  );
  const [sharedRules, setSharedRules] = useState<CustomExtractionRule[]>([]);
  const [supabaseSyncStatus, setSupabaseSyncStatus] = useState<SupabaseSyncStatus>('idle');
  const [supabaseSyncMessage, setSupabaseSyncMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [grammarSources, setGrammarSources] = useState<GrammarSourceFile[]>([]);
  const [isRefreshingSources, setIsRefreshingSources] = useState(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLearnedRulesOpen, setIsLearnedRulesOpen] = useState(false);
  const [isGroundedOpen, setIsGroundedOpen] = useState(false);

  const handleRefreshGrammarSources = useCallback(async () => {
    setIsRefreshingSources(true);
    try {
      const loaded = await loadAllGrammarSources();
      setGrammarSources(loaded);
    } finally {
      setIsRefreshingSources(false);
    }
  }, []);

  const handleSyncLearnedRules = useCallback(async () => {
    setSupabaseSyncStatus('syncing');
    setSupabaseSyncMessage(null);
    const result = await fetchSyncedLearnedRules(4000);
    if (result.connected) {
      setSharedRules(result.rules);
      setSupabaseSyncStatus('synced');
      setLastSyncedAt(new Date().toISOString());
      setSupabaseSyncMessage(null);
    } else if (!result.configured) {
      setSupabaseSyncStatus('offline');
      setSupabaseSyncMessage(result.error || 'Supabase is not configured.');
    } else {
      setSupabaseSyncStatus('error');
      setSupabaseSyncMessage(result.error || 'Could not reach Supabase database.');
    }
  }, []);

  useEffect(() => {
    void handleRefreshGrammarSources();
    void handleSyncLearnedRules();
  }, [handleRefreshGrammarSources, handleSyncLearnedRules]);

  const effectiveRules = useMemo(() => {
    const seen = new Set<string>();
    const merged: CustomExtractionRule[] = [];

    // Prefer Supabase-synced rules first so database state is authoritative
    for (const r of sharedRules) {
      const key = r.ruleText.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    for (const r of customRules) {
      const key = r.ruleText.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    return merged;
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

  const handleAddRule = async (
    ruleText: string,
    chunkContext?: string,
    examples?: { badExample?: string; goodExample?: string }
  ) => {
    const trimmed = ruleText.trim();
    if (!trimmed) return;

    const remoteRes = await createSyncedLearnedRule({
      ruleText: trimmed,
      chunkContext,
      badExample: examples?.badExample,
      goodExample: examples?.goodExample,
    });

    if (remoteRes.ok && remoteRes.rule) {
      setSharedRules((prev) => [remoteRes.rule!, ...prev.filter((r) => r.id !== remoteRes.rule!.id)]);
      setSupabaseSyncStatus('synced');
      setLastSyncedAt(new Date().toISOString());
      setSupabaseSyncMessage('Saved and synced to Supabase.');
      return;
    }

    // Fallback: store locally if Supabase write failed or is offline
    const localRule: CustomExtractionRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ruleText: trimmed,
      chunkContext: chunkContext?.trim() || undefined,
      createdAt: new Date().toISOString(),
      isShared: false,
    };
    setCustomRules((prev) => [localRule, ...prev]);
    if (remoteRes.error) {
      setSupabaseSyncMessage(`Saved locally (Supabase sync failed: ${remoteRes.error})`);
    }
  };

  const handleUpdateRule = async (rule: CustomExtractionRule, nextText: string) => {
    const trimmed = nextText.trim();
    if (!trimmed) return;

    if (rule.isShared && rule.dbId !== undefined) {
      const res = await updateSyncedLearnedRule(rule.dbId, trimmed);
      if (res.ok && res.rule) {
        setSharedRules((prev) => prev.map((r) => (r.id === rule.id ? res.rule! : r)));
        setSupabaseSyncStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        setSupabaseSyncMessage('Updated rule in Supabase.');
      } else {
        setSupabaseSyncStatus('error');
        setSupabaseSyncMessage(res.error || 'Could not update rule in Supabase.');
      }
      return;
    }

    setCustomRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, ruleText: trimmed } : r))
    );
  };

  const handleDeleteRule = async (rule: CustomExtractionRule) => {
    if (rule.isShared && rule.dbId !== undefined) {
      const res = await deleteSyncedLearnedRule(rule.dbId);
      if (res.ok) {
        setSharedRules((prev) => prev.filter((r) => r.id !== rule.id));
        // Also remove any matching local duplicate
        const key = rule.ruleText.trim().toLowerCase();
        setCustomRules((prev) => prev.filter((r) => r.ruleText.trim().toLowerCase() !== key));
        setSupabaseSyncStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        setSupabaseSyncMessage('Deleted rule from Supabase.');
      } else {
        setSupabaseSyncStatus('error');
        setSupabaseSyncMessage(res.error || 'Could not delete rule from Supabase.');
      }
      return;
    }

    setCustomRules((prev) => prev.filter((r) => r.id !== rule.id));
  };

  const handleOpenLearnedRules = () => {
    setIsLearnedRulesOpen(true);
    void handleSyncLearnedRules();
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

  const handleUpdateReviewChat = (sentenceId: string, messages: ChunkChatMessage[]) => {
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

  return (
    <div className="app-shell">
      <HeaderStepper
        currentStep={session.currentStep}
        maxReachedStep={session.maxReachedStep}
        hasApiKey={Boolean(settings.apiKey.trim())}
        onSelectStep={goToStep}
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
            onChangeSourceText={(text) =>
              setSession((prev) => ({ ...prev, sourceText: text }))
            }
            onChunksExtracted={handleChunksExtracted}
            onCustomChunkAdded={handleCustomChunkAdded}
            onToggleChunk={handleToggleChunk}
            onUpdateChunkChat={handleUpdateChunkChat}
            onReportMistake={handleAddRule}
            onOpenLearnedRules={handleOpenLearnedRules}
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
            onProceedToAudioDrill={() => goToStep(4)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {session.currentStep === 4 && (
          <Step4AudioDrill
            settings={settings}
            session={session}
            onBack={() => goToStep(3)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      <AppFooter
        grammarSourcesCount={grammarSources.length}
        learnedRulesCount={effectiveRules.length}
        supabaseSyncStatus={supabaseSyncStatus}
        onOpenGrounded={() => setIsGroundedOpen(true)}
        onOpenLearnedRules={handleOpenLearnedRules}
      />

      {isSettingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {isGroundedOpen && (
        <PtPtGroundedModal
          grammarSources={grammarSources}
          isRefreshing={isRefreshingSources}
          onRefreshFolder={handleRefreshGrammarSources}
          onUploadFiles={handleUploadGrammarFiles}
          onDeleteUploaded={handleDeleteUploadedGrammar}
          onClose={() => setIsGroundedOpen(false)}
        />
      )}

      {isLearnedRulesOpen && (
        <LearnedRulesModal
          rules={effectiveRules}
          syncStatus={supabaseSyncStatus}
          syncMessage={supabaseSyncMessage}
          lastSyncedAt={lastSyncedAt}
          onSyncNow={handleSyncLearnedRules}
          onAddRule={handleAddRule}
          onUpdateRule={handleUpdateRule}
          onDeleteRule={handleDeleteRule}
          onClose={() => setIsLearnedRulesOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
