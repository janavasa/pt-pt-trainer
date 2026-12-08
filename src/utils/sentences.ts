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

export type ShadowingToken =
  | { type: 'text'; text: string }
  | { type: 'stress'; text: string }
  | { type: 'pause' };

/**
 * Cleans a Shadowing Guide sentence into pure plain text (zero HTML tags),
 * normalizing `[[syllable]]` (and any legacy `<u>syllable</u>` or escaped entity artifacts)
 * into clean `**syllable**` markers.
 */
export function normalizeShadowingMarkedText(rawText: string): string {
  if (!rawText) return '';

  let cleaned = rawText
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  // Remove any corrupted legacy `<<u>u</u>>` / `< /<u>u</u> >` artifacts from older cached sessions
  cleaned = cleaned.replace(/<\s*\/?\s*<u>u<\/u>\s*>/gi, '');

  // Normalize [[syllable]] and legacy <u>syllable</u> markers to **syllable**
  cleaned = cleaned
    .replace(/<u>([^<>]+?)<\/u>/gi, '**$1**')
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, '**$1**');

  // Strip any remaining raw HTML tags
  cleaned = cleaned.replace(/<\/?[a-zA-Z][^>]*>/g, '');

  // Collapse any accidental triple+ asterisks into standard **...**
  cleaned = cleaned.replace(/\*{3,}([^*\n]+?)\*{3,}/g, '**$1**');

  return cleaned.trim();
}

/**
 * Parses a clean Shadowing Guide sentence (e.g. `o.lha pa.ra **trás**, / **há** o **pôr** de **sol** in.**crí**.vel.`)
 * into pure data tokens for safe React rendering (`<span>` / `<strong>`, without dangerouslySetInnerHTML).
 */
export function parseShadowingTokens(rawText: string): ShadowingToken[] {
  const normalized = normalizeShadowingMarkedText(rawText);
  if (!normalized) return [];

  const tokens: ShadowingToken[] = [];
  const tokenRegex = /\*\*([^*\n]+?)\*\*|\[\[([^\[\]\n]+?)\]\]|(?:\s+\/\s+|(?<!\d)\/(?!\d))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'text',
        text: normalized.slice(lastIndex, match.index),
      });
    }

    const stressed = match[1] ?? match[2];
    if (stressed !== undefined) {
      tokens.push({
        type: 'stress',
        text: stressed,
      });
    } else {
      tokens.push({ type: 'pause' });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < normalized.length) {
    tokens.push({
      type: 'text',
      text: normalized.slice(lastIndex),
    });
  }

  return tokens;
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
