import React, { useEffect, useRef, useState } from 'react';
import { ArrowBigUp, Check } from 'lucide-react';

const LOWERCASE_CHARS = ['á', 'à', 'â', 'ã', 'ç', 'é', 'ê', 'í', 'ó', 'ô', 'õ', 'ú'];
const UPPERCASE_CHARS = ['Á', 'À', 'Â', 'Ã', 'Ç', 'É', 'Ê', 'Í', 'Ó', 'Ô', 'Õ', 'Ú'];

type EditableField = HTMLInputElement | HTMLTextAreaElement;

function isEditableTextField(el: Element | null): el is EditableField {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLInputElement) {
    const allowedTypes = ['text', 'search', 'email', 'url', 'tel', ''];
    return (
      allowedTypes.includes((el.type || '').toLowerCase()) &&
      !el.disabled &&
      !el.readOnly
    );
  }
  return false;
}

function insertCharIntoField(field: EditableField, char: string): boolean {
  try {
    field.focus();

    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    const nextValue = field.value.slice(0, start) + char + field.value.slice(end);

    const proto =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

    if (nativeSetter) {
      nativeSetter.call(field, nextValue);
    } else {
      field.value = nextValue;
    }

    const nextCursor = start + char.length;
    field.setSelectionRange(nextCursor, nextCursor);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  } catch {
    return false;
  }
}

export const DiacriticsBar: React.FC = () => {
  const [isUppercase, setIsUppercase] = useState(false);
  const [toastChar, setToastChar] = useState<string | null>(null);
  const lastFocusedRef = useRef<EditableField | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (isEditableTextField(target)) {
        lastFocusedRef.current = target;
      }
    };

    document.addEventListener('focusin', handleFocusIn, true);
    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const chars = isUppercase ? UPPERCASE_CHARS : LOWERCASE_CHARS;

  const handleCharClick = (char: string) => {
    const activeEl = document.activeElement;
    let targetField: EditableField | null = null;

    if (isEditableTextField(activeEl)) {
      targetField = activeEl;
    } else if (
      lastFocusedRef.current &&
      lastFocusedRef.current.isConnected &&
      isEditableTextField(lastFocusedRef.current)
    ) {
      targetField = lastFocusedRef.current;
    }

    if (targetField) {
      insertCharIntoField(targetField, char);
    }

    // Simultaneously copy to clipboard
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(char).catch(() => {});
    }

    setToastChar(char);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastChar(null);
    }, 1400);
  };

  return (
    <div className="diacritics-bar-wrap" role="region" aria-label="Portuguese special characters">
      <div className="diacritics-bar">
        <span className="diacritics-label">PT-PT Accents</span>

        <div className="diacritics-keys" role="group" aria-label="Insert or copy Portuguese accented characters">
          {chars.map((char) => (
            <button
              key={char}
              type="button"
              className="diacritic-key"
              title={`Insert "${char}" at cursor (and copy)`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleCharClick(char)}
            >
              {char}
            </button>
          ))}

          <button
            type="button"
            className={`diacritic-shift-btn ${isUppercase ? 'active' : ''}`}
            aria-pressed={isUppercase}
            title="Toggle lowercase / uppercase Portuguese accents"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setIsUppercase((prev) => !prev)}
          >
            <ArrowBigUp size={14} strokeWidth={2.2} />
            Shift / CAPS
          </button>
        </div>

        <div className="diacritics-status" aria-live="polite">
          {toastChar ? (
            <span className="diacritics-toast">
              <Check size={12} strokeWidth={2.8} />
              Copied &ldquo;{toastChar}&rdquo;
            </span>
          ) : (
            <span className="diacritics-hint">Click to insert at cursor &amp; copy</span>
          )}
        </div>
      </div>
    </div>
  );
};
