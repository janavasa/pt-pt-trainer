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

export type StressSegment = {
  text: string;
  stressed: boolean;
};

const UNSTRESSED_PT_WORDS = new Set([
  'o',
  'a',
  'os',
  'as',
  'um',
  'uma',
  'uns',
  'umas',
  'de',
  'do',
  'da',
  'dos',
  'das',
  'dum',
  'duma',
  'duns',
  'dumas',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'num',
  'numa',
  'nuns',
  'numas',
  'a',
  'ao',
  'aos',
  'por',
  'pelo',
  'pela',
  'pelos',
  'pelas',
  'para',
  'com',
  'sem',
  'sob',
  'e',
  'ou',
  'mas',
  'que',
  'se',
  'como',
  'me',
  'te',
  'lhe',
  'lhes',
  'nos',
  'vos',
  'lo',
  'la',
  'los',
  'las',
  'no-lo',
  'no-la',
]);

const UNSTRESSED_ENCLITICS = new Set([
  'me',
  'te',
  'se',
  'lhe',
  'lhes',
  'nos',
  'vos',
  'o',
  'a',
  'os',
  'as',
  'lo',
  'la',
  'los',
  'las',
  'no',
  'na',
  'nos',
  'nas',
]);

const PT_VOWEL_RE = /[aeiouáéíóúâêôãõàü]/i;
const PT_STRESS_DIACRITIC_RE = /[áéíóúâêôãõ]/i;

const INSEPARABLE_CLUSTERS = new Set([
  'bl', 'br', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'pl', 'pr', 'tl', 'tr', 'vr',
  'ch', 'lh', 'nh',
]);

function isPtVowel(ch: string): boolean {
  return PT_VOWEL_RE.test(ch);
}

function isFallingGlideSecond(v1: string, v2: string): boolean {
  const a = v1.toLowerCase();
  const b = v2.toLowerCase();
  // Accented second vowel (hiatus, e.g. sa-í, pa-ís, ba-ú, sa-ú-de, a-í) starts a new syllable
  if (/[íúáéóâêô]/.test(b)) return false;
  // Nasal diphthongs: ão, ãe, õe
  if ((a === 'ã' && (b === 'o' || b === 'e')) || (a === 'õ' && b === 'e')) return true;
  // Rising/falling oral diphthongs ending in semivowel i/u (ai, ei, oi, ui, au, eu, iu, ou, áu, éi, éu, ói)
  if ((b === 'i' || b === 'u') && a !== b) return true;
  // qu / gu + vowel
  return false;
}

/**
 * Syllabifies a single Portuguese word stem (preserving exact characters, no dots added).
 */
export function syllabifyPtWord(word: string): string[] {
  if (!word) return [];
  const chars = Array.from(word);
  const n = chars.length;

  // Group vowel nuclei ranges [start, end)
  const nuclei: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < n) {
    const lower = chars[i].toLowerCase();
    // 'qu' or 'gu' before vowel: keep 'u' attached to onset+nucleus
    if (
      (lower === 'q' || lower === 'g') &&
      i + 2 < n &&
      chars[i + 1].toLowerCase() === 'u' &&
      isPtVowel(chars[i + 2])
    ) {
      let end = i + 3;
      if (end < n && isPtVowel(chars[end]) && isFallingGlideSecond(chars[end - 1], chars[end])) {
        end++;
      }
      nuclei.push({ start: i + 1, end });
      i = end;
      continue;
    }

    if (isPtVowel(chars[i])) {
      let end = i + 1;
      while (end < n && isPtVowel(chars[end]) && isFallingGlideSecond(chars[end - 1], chars[end])) {
        end++;
      }
      nuclei.push({ start: i, end });
      i = end;
    } else {
      i++;
    }
  }

  if (nuclei.length <= 1) return [word];

  const boundaries: number[] = [0];
  for (let k = 0; k < nuclei.length - 1; k++) {
    const cStart = nuclei[k].end;
    const cEnd = nuclei[k + 1].start;
    const cLen = cEnd - cStart;

    if (cLen === 0) {
      boundaries.push(cEnd);
    } else if (cLen === 1) {
      boundaries.push(cStart);
    } else if (cLen === 2) {
      const pair = (chars[cStart] + chars[cStart + 1]).toLowerCase();
      if (pair === 'rr' || pair === 'ss') {
        boundaries.push(cStart + 1);
      } else if (INSEPARABLE_CLUSTERS.has(pair)) {
        boundaries.push(cStart);
      } else {
        boundaries.push(cStart + 1);
      }
    } else {
      const lastTwo = (chars[cEnd - 2] + chars[cEnd - 1]).toLowerCase();
      if (INSEPARABLE_CLUSTERS.has(lastTwo)) {
        boundaries.push(cEnd - 2);
      } else {
        boundaries.push(cEnd - 1);
      }
    }
  }
  boundaries.push(n);

  const syllables: string[] = [];
  for (let b = 0; b < boundaries.length - 1; b++) {
    const slice = chars.slice(boundaries[b], boundaries[b + 1]).join('');
    if (slice) syllables.push(slice);
  }
  return syllables.length > 0 ? syllables : [word];
}

function findStressedSyllableIndex(syllables: string[], fullWordLower: string): number {
  if (syllables.length <= 1) return 0;

  // 1. Explicit primary stress diacritic (acute, circumflex, tilde: á, é, í, ó, ú, â, ê, ô, ã, õ)
  // If multiple exist (e.g. órgão -> acute wins over tilde; otherwise rightmost tilde/accent)
  let acuteOrCircIdx = -1;
  let tildeIdx = -1;
  syllables.forEach((syl, idx) => {
    if (/[áéíóúâêô]/i.test(syl)) {
      acuteOrCircIdx = idx;
    } else if (/[ãõ]/i.test(syl)) {
      tildeIdx = idx;
    }
  });
  if (acuteOrCircIdx !== -1) return acuteOrCircIdx;
  if (tildeIdx !== -1) return tildeIdx;

  // 2. Standard Portuguese oxytones (stress on final syllable):
  // - ends in r, l, z, x
  // - ends in i, is, u, us, im, ins, um, uns, om, ons
  // - ends in oral falling diphthongs (ai, ais, ei, eis, eu, eus, oi, ois, ou, ui, uis, au, aus)
  if (
    /(?:[rlzx]|i|is|u|us|im|ins|um|uns|om|ons|ai|ais|ei|eis|eu|eus|oi|ois|ou|ui|uis|au|aus)$/i.test(
      fullWordLower
    ) &&
    !/^(?:que|porque)$/i.test(fullWordLower)
  ) {
    return syllables.length - 1;
  }

  // 3. Default Portuguese paroxytone rule (penultimate syllable: -a(s), -e(s), -o(s), -am, -em, -ens)
  return Math.max(0, syllables.length - 2);
}

/**
 * Deterministically segments a European Portuguese sentence into normal readable text
 * with stressed syllables marked (`stressed: true`) — zero IPA and zero inter-syllable dots.
 */
export function buildPtStressSegments(sentence: string): StressSegment[] {
  if (!sentence) return [];

  // Strip any accidental legacy syllable dots or markdown markers if present, keeping normal punctuation
  const cleanSentence = sentence
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, '$1');

  const rawSegments: StressSegment[] = [];
  const wordRegex = /[\p{L}]+(?:-[\p{L}]+)*/gu;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushSeg = (text: string, stressed: boolean) => {
    if (!text) return;
    const prev = rawSegments[rawSegments.length - 1];
    if (prev && prev.stressed === stressed) {
      prev.text += text;
    } else {
      rawSegments.push({ text, stressed });
    }
  };

  while ((match = wordRegex.exec(cleanSentence)) !== null) {
    if (match.index > lastIndex) {
      pushSeg(cleanSentence.slice(lastIndex, match.index), false);
    }

    const token = match[0];
    const parts = token.split('-');

    if (parts.length === 1) {
      const lower = token.toLowerCase();
      if (UNSTRESSED_PT_WORDS.has(lower) || !PT_VOWEL_RE.test(token)) {
        pushSeg(token, false);
      } else {
        const syllables = syllabifyPtWord(token);
        if (syllables.length === 1) {
          // Single-syllable content word (e.g. há, pôr, sol, trás, não, bem, vou, tens, à)
          const isStressedMonosyllable =
            !UNSTRESSED_PT_WORDS.has(lower) &&
            (PT_STRESS_DIACRITIC_RE.test(token) || lower === 'à' || lower === 'às' || lower.length >= 2);
          pushSeg(token, isStressedMonosyllable);
        } else {
          const stressIdx = findStressedSyllableIndex(syllables, lower);
          syllables.forEach((syl, idx) => {
            pushSeg(syl, idx === stressIdx);
          });
        }
      }
    } else {
      // Hyphenated word: e.g. enclisis ("sinto-me", "dá-me", "fazê-lo"), mesoclisis, or compound ("pequeno-almoço", "quarta-feira")
      parts.forEach((part, pIdx) => {
        if (pIdx > 0) {
          pushSeg('-', false);
        }
        const lowerPart = part.toLowerCase();
        const isTrailingClitic = pIdx > 0 && UNSTRESSED_ENCLITICS.has(lowerPart);
        if (isTrailingClitic || UNSTRESSED_PT_WORDS.has(lowerPart) || !PT_VOWEL_RE.test(part)) {
          pushSeg(part, false);
        } else {
          const syllables = syllabifyPtWord(part);
          const stressIdx = findStressedSyllableIndex(syllables, lowerPart);
          syllables.forEach((syl, idx) => {
            pushSeg(syl, idx === stressIdx);
          });
        }
      });
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < cleanSentence.length) {
    pushSeg(cleanSentence.slice(lastIndex), false);
  }

  return rawSegments;
}

/**
 * Removes trailing external reference citations such as `(Ref.: ...)` or `(Sources: ...)`
 * from explanation/hint strings so correction cards stay clean and distraction-free.
 */
export function stripReferenceCitations(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*\((?:Ref\.?|Reference|Sources?|Fonte|Fontes)\s*:[^)]*\)\s*\.?/gi, '')
    .replace(/\s*(?:Ref\.?|Reference|Sources?)\s*:\s*(?:Local Grammar Sources?|Infop[eé]dia|Portal da L[ií]ngua Portuguesa)[^\n.]*\.?/gi, '')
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
