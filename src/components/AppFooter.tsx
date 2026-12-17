import React from 'react';
import { BookOpen, ShieldCheck } from 'lucide-react';

interface AppFooterProps {
  grammarSourcesCount: number;
  learnedRulesCount: number;
  supabaseSyncStatus: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  onOpenGrounded: () => void;
  onOpenLearnedRules: () => void;
}

export const AppFooter: React.FC<AppFooterProps> = ({
  grammarSourcesCount,
  learnedRulesCount,
  supabaseSyncStatus,
  onOpenGrounded,
  onOpenLearnedRules,
}) => {
  return (
    <footer className="app-footer">
      <div className="app-footer-inner">
        <span className="app-footer-note">
          European Portuguese (PT-PT) · Local-first session storage
        </span>

        <div className="app-footer-links">
          <button
            type="button"
            className="footer-control-btn"
            onClick={onOpenGrounded}
            title="Learn how PT-PT grammar grounding works and manage local reference files"
          >
            <ShieldCheck size={13} />
            <span>PT-PT Grounded</span>
            {grammarSourcesCount > 0 && (
              <span className="footer-meta-count">{grammarSourcesCount}</span>
            )}
          </button>

          <span className="footer-sep" aria-hidden="true">
            ·
          </span>

          <button
            type="button"
            className="footer-control-btn"
            onClick={onOpenLearnedRules}
            title="View and manage Learned Rules synced with Supabase"
          >
            <span
              className={`footer-sync-dot ${supabaseSyncStatus}`}
              aria-hidden="true"
            />
            <BookOpen size={13} />
            <span>Learned Rules</span>
            {learnedRulesCount > 0 && (
              <span className="footer-meta-count">{learnedRulesCount}</span>
            )}
          </button>
        </div>
      </div>
    </footer>
  );
};
