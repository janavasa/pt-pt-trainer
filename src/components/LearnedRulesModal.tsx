import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Cloud,
  CloudOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { CustomExtractionRule } from '../types';

interface LearnedRulesModalProps {
  rules: CustomExtractionRule[];
  syncStatus: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  syncMessage: string | null;
  lastSyncedAt: string | null;
  onSyncNow: () => Promise<void>;
  onAddRule: (ruleText: string, chunkContext?: string) => Promise<void>;
  onUpdateRule: (rule: CustomExtractionRule, ruleText: string) => Promise<void>;
  onDeleteRule: (rule: CustomExtractionRule) => Promise<void>;
  onClose: () => void;
}

export const LearnedRulesModal: React.FC<LearnedRulesModalProps> = ({
  rules,
  syncStatus,
  syncMessage,
  lastSyncedAt,
  onSyncNow,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onClose,
}) => {
  const [newRuleText, setNewRuleText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingId) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, editingId]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRuleText.trim();
    if (!trimmed || isAdding) return;
    setIsAdding(true);
    try {
      await onAddRule(trimmed);
      setNewRuleText('');
    } finally {
      setIsAdding(false);
    }
  };

  const handleStartEdit = (rule: CustomExtractionRule) => {
    setEditingId(rule.id);
    setEditingText(rule.ruleText);
  };

  const handleSaveEdit = async (rule: CustomExtractionRule) => {
    const trimmed = editingText.trim();
    if (!trimmed || busyRuleId) return;
    setBusyRuleId(rule.id);
    try {
      await onUpdateRule(rule, trimmed);
      setEditingId(null);
      setEditingText('');
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDelete = async (rule: CustomExtractionRule) => {
    if (busyRuleId) return;
    setBusyRuleId(rule.id);
    try {
      await onDeleteRule(rule);
    } finally {
      setBusyRuleId(null);
    }
  };

  const syncedCount = rules.filter((r) => r.isShared).length;
  const formattedSyncTime = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="learned-rules-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h2
            id="learned-rules-title"
            className="modal-title"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <BookOpen size={19} color="var(--accent-primary)" />
            Learned Rules ({rules.length})
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close Learned Rules"
          >
            <X size={18} />
          </button>
        </div>

        <p className="modal-plain-intro">
          <strong>Learned Rules</strong> are European Portuguese (PT-PT) grammar and phrasing
          notes you teach the app. Whenever you report a mistake or add a rule here, it is saved
          and automatically applied in future sessions so the AI avoids making the same mistake
          again.
        </p>

        {/* Live Supabase Read/Write Synchronization Bar */}
        <div className={`sync-status-bar ${syncStatus}`}>
          <div className="sync-status-info">
            {syncStatus === 'syncing' ? (
              <Loader2 size={14} className="spin" />
            ) : syncStatus === 'synced' ? (
              <Cloud size={14} />
            ) : (
              <CloudOff size={14} />
            )}
            <span>
              {syncStatus === 'syncing' && 'Syncing with Supabase database...'}
              {syncStatus === 'synced' && (
                <>
                  <strong>Supabase Connected (Read &amp; Write)</strong> · {syncedCount} synced rule
                  {syncedCount === 1 ? '' : 's'}
                  {formattedSyncTime ? ` · Updated ${formattedSyncTime}` : ''}
                </>
              )}
              {syncStatus === 'offline' && (
                <>
                  <strong>Local browser storage only</strong> · Supabase not reachable
                </>
              )}
              {syncStatus === 'error' && (
                <>
                  <strong>Supabase Sync Issue</strong>
                  {syncMessage ? ` · ${syncMessage}` : ''}
                </>
              )}
              {syncStatus === 'idle' && 'Checking Supabase connection...'}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '4px 8px', fontSize: 12 }}
            disabled={syncStatus === 'syncing'}
            onClick={() => void onSyncNow()}
            title="Refresh rules from Supabase"
          >
            <RefreshCw size={12} className={syncStatus === 'syncing' ? 'spin' : ''} />
            Sync
          </button>
        </div>

        {syncMessage && syncStatus !== 'error' && (
          <div className="sync-feedback-note" role="status">
            <AlertCircle size={13} style={{ flexShrink: 0 }} />
            <span>{syncMessage}</span>
          </div>
        )}

        <form onSubmit={handleAdd} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            type="text"
            className="input"
            style={{ padding: '9px 12px', fontSize: 14 }}
            placeholder='Add a PT-PT rule (e.g., "Never confuse estar + adjective with estar a + infinitive")'
            value={newRuleText}
            disabled={isAdding}
            onChange={(e) => setNewRuleText(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={isAdding || !newRuleText.trim()}
          >
            {isAdding ? <Loader2 size={14} className="spin" /> : <Plus size={15} />}
            {isAdding ? 'Saving...' : 'Add Rule'}
          </button>
        </form>

        {rules.length === 0 ? (
          <div className="card-subtle" style={{ textAlign: 'center', padding: '24px 16px' }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-primary)' }}>
              No learned rules saved yet
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
              Use <strong>&ldquo;Report mistake&rdquo;</strong> on a chunk or example, or add a
              rule above to save it directly to Supabase.
            </p>
          </div>
        ) : (
          <div className="rules-list">
            {rules.map((rule) => {
              const isEditing = editingId === rule.id;
              const isBusy = busyRuleId === rule.id;

              return (
                <div key={rule.id} className="rule-item">
                  {isEditing ? (
                    <div
                      style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}
                    >
                      <input
                        type="text"
                        className="input"
                        style={{ padding: '8px 11px', fontSize: 14 }}
                        value={editingText}
                        disabled={isBusy}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveEdit(rule);
                          } else if (e.key === 'Escape') {
                            setEditingId(null);
                          }
                        }}
                        autoFocus
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isBusy}
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={isBusy || !editingText.trim()}
                          onClick={() => void handleSaveEdit(rule)}
                        >
                          {isBusy ? (
                            <Loader2 size={13} className="spin" />
                          ) : (
                            <Check size={14} />
                          )}
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="rule-meta-row">
                          {rule.isShared ? (
                            <span className="rule-context-tag">Synced · Supabase</span>
                          ) : (
                            <span className="rule-context-tag local">Local only</span>
                          )}
                          {rule.chunkContext && (
                            <span className="rule-context-note">
                              Chunk: &ldquo;{rule.chunkContext}&rdquo;
                            </span>
                          )}
                        </div>
                        <div className="rule-item-text">{rule.ruleText}</div>
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '6px 8px' }}
                          disabled={Boolean(busyRuleId)}
                          onClick={() => handleStartEdit(rule)}
                          aria-label="Edit rule"
                          title="Edit rule"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '6px 8px', color: 'var(--danger)' }}
                          disabled={Boolean(busyRuleId)}
                          onClick={() => void handleDelete(rule)}
                          aria-label="Delete rule"
                          title={
                            rule.isShared
                              ? 'Delete rule from Supabase database'
                              : 'Delete local rule'
                          }
                        >
                          {isBusy ? (
                            <Loader2 size={14} className="spin" />
                          ) : (
                            <Trash2 size={14} />
                          )}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="modal-footer-bar">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
