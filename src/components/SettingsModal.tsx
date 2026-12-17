import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import { AppSettings, ExplanationLanguage } from '../types';
import { EXPLANATION_LANG_OPTIONS } from '../utils/localization';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

const GEMINI_VOICES = [
  { id: 'Kore', label: 'Kore (Balanced, Clear)' },
  { id: 'Aoede', label: 'Aoede (Warm, Natural)' },
  { id: 'Leda', label: 'Leda (Crisp, Articulate)' },
  { id: 'Puck', label: 'Puck (Upbeat, Conversational)' },
  { id: 'Charon', label: 'Charon (Deep, Steady)' },
  { id: 'Fenrir', label: 'Fenrir (Grounded, Clear)' },
  { id: 'Orus', label: 'Orus (Calm, Measured)' },
  { id: 'Zephyr', label: 'Zephyr (Light, Natural)' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onSave,
  onClose,
}) => {
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [textModel, setTextModel] = useState(settings.textModel);
  const [ttsModel, setTtsModel] = useState(settings.ttsModel);
  const [ttsVoice, setTtsVoice] = useState(settings.ttsVoice);
  const [explanationLanguage, setExplanationLanguage] = useState<ExplanationLanguage>(
    settings.explanationLanguage
  );
  const [showKey, setShowKey] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      apiKey: apiKey.trim(),
      textModel: textModel.trim() || 'gemini-3.5-flash-lite',
      ttsModel: ttsModel.trim() || 'gemini-2.5-flash-preview-tts',
      ttsVoice: ttsVoice || 'Kore',
      explanationLanguage,
    });
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2
            id="settings-modal-title"
            className="modal-title"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <KeyRound size={19} color="var(--accent-primary)" />
            API &amp; Learning Settings
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="gemini-api-key" className="field-label">
              Google Gemini API Key
            </label>
            <div className="input-with-action">
              <input
                id="gemini-api-key"
                type={showKey ? 'text' : 'password'}
                className="input"
                placeholder="AIzaSy..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="field-hint">
              Stored locally in your browser&apos;s <code>localStorage</code> (or loaded from{' '}
              <code>VITE_GEMINI_API_KEY</code> in <code>.env</code>). Used directly for Vision OCR,
              PT-PT text analysis, Socratic review, and European Portuguese TTS.
            </p>
          </div>

          <div className="form-group">
            <span className="field-label">Explanation Language</span>
            <div className="segmented" role="radiogroup" aria-label="Explanation language">
              {EXPLANATION_LANG_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={explanationLanguage === opt.id}
                  className={`segmented-btn ${explanationLanguage === opt.id ? 'active' : ''}`}
                  onClick={() => setExplanationLanguage(opt.id)}
                >
                  {opt.short}
                </button>
              ))}
            </div>
            <p className="field-hint">
              Primary explanations default to learner-friendly European Portuguese (PT-PT), with
              instant switching to English (EN) or Czech (CZ).
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="gemini-text-model" className="field-label">
              Text &amp; Vision Model
            </label>
            <input
              id="gemini-text-model"
              type="text"
              className="input"
              value={textModel}
              onChange={(e) => setTextModel(e.target.value)}
            />
            <p className="field-hint">
              Recommended: <code>gemini-3.5-flash-lite</code>
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="gemini-tts-model" className="field-label">
              European Portuguese (PT-PT) TTS Model
            </label>
            <input
              id="gemini-tts-model"
              type="text"
              className="input"
              value={ttsModel}
              onChange={(e) => setTtsModel(e.target.value)}
            />
            <p className="field-hint">
              Recommended: <code>gemini-2.5-flash-preview-tts</code>
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="gemini-tts-voice" className="field-label">
              TTS Voice Profile
            </label>
            <select
              id="gemini-tts-voice"
              className="select"
              value={ttsVoice}
              onChange={(e) => setTtsVoice(e.target.value)}
            >
              {GEMINI_VOICES.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.label}
                </option>
              ))}
            </select>
          </div>

          <div className="modal-footer-bar" style={{ gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
