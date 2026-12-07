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
} from 'lucide-react';
import { GrammarSourceFile } from '../types';
import {
  formatFileSize,
  PT_PT_WEB_AUTHORITIES,
} from '../utils/grammarSources';

interface PtPtGroundedPopoverProps {
  grammarSources: GrammarSourceFile[];
  isRefreshing: boolean;
  onRefreshFolder: () => Promise<void>;
  onUploadFiles: (files: FileList) => Promise<void>;
  onDeleteUploaded: (id: string) => Promise<void>;
}

export const PtPtGroundedPopover: React.FC<PtPtGroundedPopoverProps> = ({
  grammarSources,
  isRefreshing,
  onRefreshFolder,
  onUploadFiles,
  onDeleteUploaded,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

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
    <div className="grounded-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`grounded-pill-btn ${isOpen ? 'open' : ''}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        title="Inspect active local PT-PT grammar sources and authoritative web references"
      >
        <ShieldCheck size={14} strokeWidth={2.3} />
        PT-PT Grounded
      </button>

      {isOpen && (
        <div
          className="grounded-popover"
          role="dialog"
          aria-label="PT-PT Grounding Sources"
        >
          <div className="grounded-popover-section">
            <div className="grounded-section-head">
              <div>
                <div className="grounded-section-kicker">Priority 1 · Local Knowledge</div>
                <div className="grounded-section-title">
                  <code>/grammar-sources/</code> &amp; Course Notes ({grammarSources.length})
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
                <code>/grammar-sources/</code> or upload below.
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
                            <span className="grounded-origin-tag">Uploaded (Local DB)</span>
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
                Drop your personal PT-PT grammar notes (<code>.md</code> / <code>.pdf</code>) in{' '}
                <code>/grammar-sources/</code> or upload here (saved persistently in your browser).
              </p>
            </div>
          </div>

          <div className="grounded-popover-divider" />

          <div className="grounded-popover-section">
            <div className="grounded-section-kicker">
              Priority 2 · 4 Canonical PT-PT Web Authorities
            </div>
            <p className="grounded-auth-note">
              Google Search grounding is restricted to these 100% European Portuguese references
              (strictly rejecting PT-BR / brasileirismos):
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
        </div>
      )}
    </div>
  );
};
