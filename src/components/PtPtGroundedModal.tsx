import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { GrammarSourceFile } from '../types';
import { formatFileSize, PT_PT_WEB_AUTHORITIES } from '../utils/grammarSources';

interface PtPtGroundedModalProps {
  grammarSources: GrammarSourceFile[];
  isRefreshing: boolean;
  onRefreshFolder: () => Promise<void>;
  onUploadFiles: (files: FileList) => Promise<void>;
  onDeleteUploaded: (id: string) => Promise<void>;
  onClose: () => void;
}

export const PtPtGroundedModal: React.FC<PtPtGroundedModalProps> = ({
  grammarSources,
  isRefreshing,
  onRefreshFolder,
  onUploadFiles,
  onDeleteUploaded,
  onClose,
}) => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadError(null);
    setIsUploading(true);
    try {
      await onUploadFiles(files);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Could not load uploaded grammar file.'
      );
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ptpt-grounded-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h2
            id="ptpt-grounded-title"
            className="modal-title"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <ShieldCheck size={19} color="var(--accent-primary)" />
            PT-PT Grounded
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close PT-PT Grounded"
          >
            <X size={18} />
          </button>
        </div>

        <p className="modal-plain-intro">
          This trainer is strictly grounded in <strong>European Portuguese (PT-PT, Lisbon standard)</strong>{' '}
          and actively rejects Brazilian Portuguese phrasing. Whenever the app extracts phrases,
          builds examples, or reviews your sentences, it checks your local course notes first and
          cross-checks rules against four official Portuguese language references.
        </p>

        <div className="grounded-popover-section">
          <div className="grounded-section-head">
            <div>
              <div className="grounded-section-kicker">Priority 1 · Local Grammar Sources</div>
              <div className="grounded-section-title">
                <code>/grammar-sources/</code> &amp; Uploaded Notes ({grammarSources.length})
              </div>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '4px 8px', fontSize: 12 }}
              disabled={isRefreshing}
              onClick={onRefreshFolder}
              title="Rescan local /grammar-sources/ folder for newly added .md or .pdf files"
            >
              <RefreshCw size={12} className={isRefreshing ? 'spin' : ''} />
              Refresh
            </button>
          </div>

          {grammarSources.length === 0 ? (
            <div className="grounded-empty">
              No local files loaded yet. Drop <code>.md</code> or <code>.pdf</code> files into{' '}
              <code>/grammar-sources/</code> or upload your own study notes below.
            </div>
          ) : (
            <ul className="grounded-files-list">
              {grammarSources.map((file) => (
                <li key={file.id} className="grounded-file-row">
                  <div className="grounded-file-main">
                    {file.kind === 'pdf' ? (
                      <FileText size={14} color="var(--accent-warm)" style={{ flexShrink: 0 }} />
                    ) : (
                      <FileCode2
                        size={14}
                        color="var(--accent-primary)"
                        style={{ flexShrink: 0 }}
                      />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div className="grounded-file-name" title={file.relativePath}>
                        {file.name}
                      </div>
                      <div className="grounded-file-meta">
                        {file.kind.toUpperCase()} · {formatFileSize(file.sizeBytes)} ·{' '}
                        {file.origin === 'folder' ? (
                          <span className="grounded-origin-tag">
                            <FolderOpen size={10} /> /grammar-sources/
                          </span>
                        ) : (
                          <span className="grounded-origin-tag">Uploaded (Local Browser DB)</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {file.origin === 'uploaded' && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '4px 6px', color: 'var(--danger)' }}
                      onClick={() => onDeleteUploaded(file.id)}
                      aria-label={`Remove ${file.name}`}
                      title="Remove uploaded file"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {uploadError && <div className="chunk-chat-error">{uploadError}</div>}

          <div style={{ marginTop: 10 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.pdf,text/markdown,application/pdf"
              multiple
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ width: '100%' }}
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {isUploading ? (
                <>
                  <Loader2 size={13} className="spin" />
                  Loading file...
                </>
              ) : (
                <>
                  <Upload size={13} />
                  Upload .md / .pdf Grammar Source
                </>
              )}
            </button>
            <p className="grounded-upload-hint">
              Add your personal PT-PT grammar notes (<code>.md</code> or <code>.pdf</code>) in{' '}
              <code>/grammar-sources/</code> or upload them directly here.
            </p>
          </div>
        </div>

        <div className="grounded-popover-divider" />

        <div className="grounded-popover-section">
          <div className="grounded-section-kicker">
            Priority 2 · 4 Canonical PT-PT Language Authorities
          </div>
          <p className="grounded-auth-note">
            Uncertain grammar, spelling, or collocations are verified strictly against these
            European Portuguese references:
          </p>
          <ul className="grounded-auth-list">
            {PT_PT_WEB_AUTHORITIES.map((auth) => (
              <li key={auth.id} className="grounded-auth-item">
                <a
                  href={auth.url}
                  target="_blank"
                  rel="noreferrer"
                  className="grounded-auth-link"
                >
                  <span>{auth.name}</span>
                  <ExternalLink size={11} style={{ flexShrink: 0 }} />
                </a>
                <span className="grounded-auth-role">{auth.role}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="modal-footer-bar">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
