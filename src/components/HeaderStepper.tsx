import React from 'react';
import { Check, KeyRound, RotateCcw } from 'lucide-react';
import { StepId } from '../types';

interface HeaderStepperProps {
  currentStep: StepId;
  maxReachedStep: StepId;
  hasApiKey: boolean;
  onSelectStep: (step: StepId) => void;
  onOpenSettings: () => void;
  onResetSession: () => void;
}

const STEPS: Array<{ id: StepId; label: string }> = [
  { id: 1, label: 'Extraction' },
  { id: 2, label: 'Writing Practice' },
  { id: 3, label: 'Review' },
  { id: 4, label: 'Audio Drill & Markdown Export' },
];

export const HeaderStepper: React.FC<HeaderStepperProps> = ({
  currentStep,
  maxReachedStep,
  hasApiKey,
  onSelectStep,
  onOpenSettings,
  onResetSession,
}) => {
  return (
    <header className="top-header">
      <div className="header-bar">
        <div className="brand">
          <div className="brand-flag" aria-hidden="true" title="European Portuguese (PT-PT)">
            <svg
              width="24"
              height="16"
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
          <h1 className="brand-title">
            Active Phrase Trainer
            <span className="pt-badge">PT-PT</span>
          </h1>
        </div>

        <nav className="mini-stepper" aria-label="4-step learning progress">
          {STEPS.map((step, index) => {
            const isActive = step.id === currentStep;
            const isCompleted =
              step.id < currentStep || (step.id < maxReachedStep && !isActive);
            const isClickable = step.id <= maxReachedStep;

            const pillClass = [
              'mini-step-pill',
              isActive ? 'active' : '',
              isCompleted ? 'completed' : '',
              isClickable ? 'clickable' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <React.Fragment key={step.id}>
                <button
                  type="button"
                  className={pillClass}
                  disabled={!isClickable}
                  aria-current={isActive ? 'step' : undefined}
                  aria-label={`Step ${step.id}: ${step.label}`}
                  title={`Step ${step.id}: ${step.label}`}
                  onClick={() => {
                    if (isClickable) onSelectStep(step.id);
                  }}
                >
                  <span className="mini-step-num">
                    {isCompleted ? <Check size={11} strokeWidth={3} /> : step.id}
                  </span>
                  {isActive && <span className="mini-step-label">{step.label}</span>}
                </button>
                {index < STEPS.length - 1 && (
                  <span
                    className={`mini-step-connector ${
                      step.id < maxReachedStep ? 'reached' : ''
                    }`}
                    aria-hidden="true"
                  />
                )}
              </React.Fragment>
            );
          })}
        </nav>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm header-minimal-btn"
            onClick={onResetSession}
            title="Clear current session and start over"
          >
            <RotateCcw size={14} />
            New Session
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-sm header-icon-btn ${
              !hasApiKey ? 'needs-key' : ''
            }`}
            onClick={onOpenSettings}
            title={
              hasApiKey
                ? 'API & Explanation Language Settings'
                : 'Set your Google Gemini API Key'
            }
            aria-label="API Settings"
          >
            <span
              className={`status-dot ${hasApiKey ? 'connected' : 'missing'}`}
              aria-hidden="true"
            />
            <KeyRound size={14} />
            <span className="header-api-label">
              {hasApiKey ? 'API Settings' : 'Set API Key'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};
