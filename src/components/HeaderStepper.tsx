import React from 'react';
import { BookOpen, Check, KeyRound, RotateCcw } from 'lucide-react';
import { GrammarSourceFile, StepId } from '../types';
import { DiacriticsBar } from './DiacriticsBar';
import { PtPtGroundedPopover } from './PtPtGroundedPopover';

interface HeaderStepperProps {
  currentStep: StepId;
  maxReachedStep: StepId;
  hasApiKey: boolean;
  learnedRulesCount: number;
  grammarSources: GrammarSourceFile[];
  isRefreshingSources: boolean;
  onSelectStep: (step: StepId) => void;
  onOpenLearnedRules: () => void;
  onRefreshGrammarSources: () => Promise<void>;
  onUploadGrammarFiles: (files: FileList) => Promise<void>;
  onDeleteUploadedGrammar: (id: string) => Promise<void>;
  onOpenSettings: () => void;
  onResetSession: () => void;
}

const STEPS: Array<{ id: StepId; short: string; label: string }> = [
  { id: 1, short: 'Step 1', label: 'Extraction' },
  { id: 2, short: 'Step 2', label: 'Practice' },
  { id: 3, short: 'Step 3', label: 'Review' },
  { id: 4, short: 'Step 4', label: 'Shadowing' },
  { id: 5, short: 'Step 5', label: 'Audio Drill' },
];

export const HeaderStepper: React.FC<HeaderStepperProps> = ({
  currentStep,
  maxReachedStep,
  hasApiKey,
  learnedRulesCount,
  grammarSources,
  isRefreshingSources,
  onSelectStep,
  onOpenLearnedRules,
  onRefreshGrammarSources,
  onUploadGrammarFiles,
  onDeleteUploadedGrammar,
  onOpenSettings,
  onResetSession,
}) => {
  return (
    <header className="top-header">
      <div className="header-bar">
        <div className="brand">
          <div className="brand-flag" aria-hidden="true" title="European Portuguese (PT-PT)">
            <svg
              width="28"
              height="19"
              viewBox="0 0 28 19"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              style={{ display: 'block' }}
            >
              <clipPath id="pt-flag-clip">
                <rect width="28" height="19" rx="3.5" />
              </clipPath>
              <g clipPath="url(#pt-flag-clip)">
                <rect x="0" y="0" width="11.2" height="19" fill="#0A5C2B" />
                <rect x="11.2" y="0" width="16.8" height="19" fill="#C8102E" />
                {/* Simplified minimalist gold armillary sphere & shield */}
                <circle cx="11.2" cy="9.5" r="3.6" fill="#E8B931" />
                <rect x="9.8" y="7.7" width="2.8" height="3.5" rx="1.1" fill="#C8102E" />
                <rect x="10.4" y="8.3" width="1.6" height="2.2" rx="0.5" fill="#FFFFFF" />
              </g>
              <rect
                x="0.35"
                y="0.35"
                width="27.3"
                height="18.3"
                rx="3.15"
                stroke="rgba(26, 34, 48, 0.12)"
                strokeWidth="0.7"
              />
            </svg>
          </div>
          <div>
            <h1 className="brand-title">
              Active Phrase &amp; Pronunciation Trainer
              <span className="pt-badge">PT-PT</span>
            </h1>
            <p className="brand-subtitle">
              European Portuguese chunk extraction, active journaling &amp; Lisbon shadowing
            </p>
          </div>
        </div>

        <div className="header-actions">
          <PtPtGroundedPopover
            grammarSources={grammarSources}
            isRefreshing={isRefreshingSources}
            onRefreshFolder={onRefreshGrammarSources}
            onUploadFiles={onUploadGrammarFiles}
            onDeleteUploaded={onDeleteUploadedGrammar}
          />

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onOpenLearnedRules}
            title="View, edit, or delete custom extraction rules you taught the app"
          >
            <BookOpen size={15} />
            Learned Rules
            {learnedRulesCount > 0 && (
              <span className="count-pill">{learnedRulesCount}</span>
            )}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onOpenSettings}
            title="Configure your Google Gemini API key and voice settings"
          >
            <span
              className={`status-dot ${hasApiKey ? 'connected' : 'missing'}`}
              aria-hidden="true"
            />
            <KeyRound size={15} />
            {hasApiKey ? 'API Settings' : 'Set API Key'}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onResetSession}
            title="Clear current session and start over"
          >
            <RotateCcw size={15} />
            New Session
          </button>
        </div>
      </div>

      <nav className="stepper-wrap" aria-label="Learning workflow progress">
        <div className="stepper">
          {STEPS.map((step) => {
            const isActive = step.id === currentStep;
            const isCompleted = step.id < currentStep || (step.id < maxReachedStep && !isActive);
            const isClickable = step.id <= maxReachedStep;

            const className = [
              'step-btn',
              isActive ? 'active' : '',
              isCompleted ? 'completed' : '',
              isClickable ? 'clickable' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={step.id}
                type="button"
                className={className}
                disabled={!isClickable}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => {
                  if (isClickable) onSelectStep(step.id);
                }}
              >
                <span className="step-num">
                  {isCompleted ? <Check size={13} strokeWidth={3} /> : step.id}
                </span>
                <span className="step-meta">
                  <span className="step-kicker">{step.short}</span>
                  <span className="step-label">{step.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {currentStep <= 3 && <DiacriticsBar />}
    </header>
  );
};
