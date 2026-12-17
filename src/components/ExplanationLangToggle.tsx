import React from 'react';
import { Languages } from 'lucide-react';
import { ExplanationLanguage } from '../types';
import { EXPLANATION_LANG_OPTIONS } from '../utils/localization';

interface ExplanationLangToggleProps {
  value: ExplanationLanguage;
  onChange: (lang: ExplanationLanguage) => void;
}

export const ExplanationLangToggle: React.FC<ExplanationLangToggleProps> = ({
  value,
  onChange,
}) => {
  return (
    <div
      className="lang-toggle-wrap"
      role="radiogroup"
      aria-label="Explanation language"
      title="Switch explanation language (PT-PT, English, or Czech)"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="lang-toggle-icon" aria-hidden="true">
        <Languages size={13} />
      </span>
      {EXPLANATION_LANG_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="radio"
          aria-checked={value === opt.id}
          className={`lang-toggle-btn ${value === opt.id ? 'active' : ''}`}
          onClick={() => onChange(opt.id)}
          title={opt.label}
        >
          {opt.short}
        </button>
      ))}
    </div>
  );
};
