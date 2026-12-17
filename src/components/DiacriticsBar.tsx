import React, { useEffect, useRef, useState } from 'react';
import { ArrowBigUp, Check } from 'lucide-react';

const LOWERCASE_CHARS = ['á', 'â', 'ã', 'à', 'ç', 'é', 'ê', 'í', 'ó', 'ô', 'õ', 'ú'];
const UPPERCASE_CHARS = ['Á', 'Â', 'Ã', 'À', 'Ç', 'É', 'Ê', 'Í', 'Ó', 'Ô', 'Õ', 'Ú'];

export type EditableField = HTMLInputElement | HTMLTextAreaElement;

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

interface ContextualDiacriticsProps {
  /** Ref or getter pointing to the target input/textarea element */
  getTarget: () => EditableField | null;
  /** Layout variant for positioning the trigger button inside the field wrapper */
  variant?: 'input' | 'textarea';
  disabled?: boolean;
  children: React.ReactNode;
}

export const ContextualDiacritics: React.FC<ContextualDiacriticsProps> = ({
  getTarget,
  variant = 'textarea',
  disabled = false,
  children,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isUppercase, setIsUppercase] = useState(false);
  const [toastChar, setToastChar] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const chars = isUppercase ? UPPERCASE_CHARS : LOWERCASE_CHARS;

  const handleCharClick = (char: string) => {
    const targetField = getTarget();
    if (targetField && isEditableTextField(targetField)) {
      insertCharIntoField(targetField, char);
    }

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(char).catch(() => {});
    }

    setToastChar(char);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastChar(null);
    }, 1100);
  };

  return (
    <div className={`diacritics-field-wrap diacritics-field-${variant}`}>
      <div className="diacritics-input-shell">
        {children}
        <button
          type="button"
          className={`diacritics-trigger-btn ${isOpen ? 'active' : ''}`}
          disabled={disabled}
          aria-expanded={isOpen}
          aria-label="Toggle Portuguese special characters"
          title="Portuguese accents (á, â, ã, ç...)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setIsOpen((prev) => !prev)}
        >
          ãç
        </button>
      </div>

      {isOpen && (
        <div
          className="diacritics-inline-toolbar"
          role="toolbar"
          aria-label="Portuguese special characters"
        >
          <div className="diacritics-keys">
            {chars.map((char) => (
              <button
                key={char}
                type="button"
                className="diacritic-key"
                title={`Insert "${char}"`}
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
              title="Toggle uppercase / lowercase"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setIsUppercase((prev) => !prev)}
            >
              <ArrowBigUp size={13} strokeWidth={2.2} />
              Shift
            </button>
          </div>

          {toastChar && (
            <span className="diacritics-toast" aria-live="polite">
              <Check size={11} strokeWidth={2.8} />
              {toastChar}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
