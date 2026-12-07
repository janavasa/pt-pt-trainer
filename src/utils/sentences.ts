const ABBREVIATIONS = /\b(?:Sr|Sra|Srs|Dr|Dra|Prof|Eng|p\.ex|etc)\.$/i;

/**
 * Splits a learner's textarea input into individual PT-PT sentences.
 * Handles both newline-separated sentences and multi-sentence paragraphs.
 */
export function parseLearnerSentences(rawText: string): string[] {
  if (!rawText || !rawText.trim()) return [];

  const lines = rawText
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);

  const sentences: string[] = [];

  for (const line of lines) {
    // Split on punctuation followed by whitespace while protecting common abbreviations
    const rawParts = line.split(/(?<=[.!?…])\s+/);
    let buffer = '';

    for (const part of rawParts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      if (buffer) {
        buffer = `${buffer} ${trimmed}`;
      } else {
        buffer = trimmed;
      }

      if (!ABBREVIATIONS.test(buffer)) {
        sentences.push(buffer);
        buffer = '';
      }
    }

    if (buffer) {
      sentences.push(buffer);
    }
  }

  return sentences.filter((s) => s.replace(/[.!?…\s]/g, '').length >= 2);
}

/**
 * Ensures the marked sentence HTML only allows <u>...</u> tags and plain text,
 * preventing unsafe HTML injection and accidentally uppercase shouting.
 */
export function sanitizeMarkedHtml(rawHtml: string): string {
  // Replace anything other than <u> and </u> with escaped entities
  const placeholderOpen = '___U_OPEN___';
  const placeholderClose = '___U_CLOSE___';

  const protectedTags = rawHtml
    .replace(/<u>/gi, placeholderOpen)
    .replace(/<\/u>/gi, placeholderClose);

  const escaped = protectedTags
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return escaped
    .replace(new RegExp(placeholderOpen, 'g'), '<u>')
    .replace(new RegExp(placeholderClose, 'g'), '</u>')
    .trim();
}

/**
 * Strips raw Markdown formatting symbols (**, *, __, headings, backticks)
 * so inline chat replies always render as clean, natural plain text.
 */
export function stripMarkdownFormatting(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    // Strip heading prefixes like "## Heading"
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    // Convert bullet asterisks "* item" to clean dash bullets "- item"
    .replace(/^[ \t]*\*[ \t]+/gm, '- ')
    // Unwrap bold/italic/underline/code wrappers
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    // Remove any stray remaining **, *, or __ markers
    .replace(/\*\*|__|\*/g, '')
    // Collapse excessive blank lines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
