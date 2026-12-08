import React, { useState } from 'react';
import { BookOpen, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { CustomExtractionRule } from '../types';

interface LearnedRulesModalProps {
  rules: CustomExtractionRule[];
  onAddRule: (ruleText: string, chunkContext?: string) => void;
  onUpdateRule: (id: string, ruleText: string) => void;
  onDeleteRule: (id: string) => void;
  onClose: () => void;
}

export const LearnedRulesModal: React.FC<LearnedRulesModalProps> = ({
  rules,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onClose,
}) => {
  const [newRuleText, setNewRuleText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRuleText.trim();
    if (!trimmed) return;
    onAddRule(trimmed);
    setNewRuleText('');
  };

  const handleStartEdit = (rule: CustomExtractionRule) => {
    setEditingId(rule.id);
    setEditingText(rule.ruleText);
  };

  const handleSaveEdit = (id: string) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    onUpdateRule(id, trimmed);
    setEditingId(null);
    setEditingText('');
  };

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
      <div className="modal-card" style={{ maxWidth: 600 }}>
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

        <p style={{ margin: '0 0 16px', fontSize: 13.5, color: 'var(--ink-secondary)' }}>
          Every rule below is saved locally in <code>customExtractionRules</code> and automatically
          appended as <strong>USER-REPORTED MISTAKES TO AVOID</strong> in every future Step 1 chunk
          extraction.
        </p>

        <form onSubmit={handleAdd} style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
          <input
            type="text"
            className="input"
            style={{ padding: '9px 12px', fontSize: 14 }}
            placeholder='Add a custom rule (e.g., "Never confuse estar + adjective with estar a + infinitive")'
            value={newRuleText}
            onChange={(e) => setNewRuleText(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!newRuleText.trim()}
          >
            <Plus size={15} />
            Add Rule
          </button>
        </form>

        {rules.length === 0 ? (
          <div className="card-subtle" style={{ textAlign: 'center', padding: '24px 16px' }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-primary)' }}>
              No custom rules taught yet
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
              Click <strong>&ldquo;Report mistake&rdquo;</strong> on any extracted chunk card in
              Step 1, or add a rule above to guide future extractions.
            </p>
          </div>
        ) : (
          <div className="rules-list">
            {rules.map((rule) => {
              const isEditing = editingId === rule.id;

              return (
                <div key={rule.id} className="rule-item">
                  {isEditing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
                      <input
                        type="text"
                        className="input"
                        style={{ padding: '8px 11px', fontSize: 14 }}
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEdit(rule.id);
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
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!editingText.trim()}
                          onClick={() => handleSaveEdit(rule.id)}
                        >
                          <Check size={14} />
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {rule.isShared ? (
                          <div className="rule-context-tag">
                            Verified Shared Rule (Supabase)
                          </div>
                        ) : (
                          rule.chunkContext && (
                            <div className="rule-context-tag">
                              Reported on: &ldquo;{rule.chunkContext}&rdquo;
                            </div>
                          )
                        )}
                        <div className="rule-item-text">{rule.ruleText}</div>
                      </div>
                      {!rule.isShared && (
                        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '6px 8px' }}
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
                            onClick={() => onDeleteRule(rule.id)}
                            aria-label="Delete rule"
                            title="Delete rule"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            marginTop: 20,
            paddingTop: 14,
            borderTop: '1px solid var(--border)',
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
