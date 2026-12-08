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
  // Also convert [[syllable]] markers directly into <u>syllable</u>
  const withBracketsConverted = rawHtml
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, '<u>$1</u>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<u>$1</u>');

  const placeholderOpen = '___U_OPEN___';
  const placeholderClose = '___U_CLOSE___';

  const protectedTags = withBracketsConverted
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
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'por',
  'pelo',
  'pela',
  'pelos',
  'pelas',
  'com',
  'para',
  'pra',
  'que',
  'se',
  'me',
  'te',
  'lhe',
  'lhes',
  'vos',
  'e',
  'ou',
  'mas',
  'ao',
  'aos',
  'à',
  'às',
]);

const ENCLITIC_PRONOUNS = new Set([
  'me',
  'te',
  'se',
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
  'vos',
  'lhe',
  'lhes',
  'mo',
  'to',
  'lho',
  'ma',
  'ta',
  'lha',
  'mos',
  'tos',
  'lhos',
  'mas',
  'tas',
  'lhas',
]);

interface IpaWordDescriptor {
  raw: string;
  isStressed: boolean;
  syllablesAfterStress?: number;
  skeleton: string;
}

function countIpaNuclei(ipaChunk: string): number {
  const cleaned = ipaChunk
    .normalize('NFD')
    .replace(/[\u0300-\u036fːˑ]/g, '')
    .toLowerCase();

  // Match IPA vowel + optional off-glide [jw], or standalone vowel
  // Hiatuses like "oɐ", "iɐ", "uɐ", "eɐ" remain separate matches so syllable counts stay exact
  const nuclei = cleaned.match(/[aeiouɐɛɔɨɯʊɪʏœø][jw]?/g);
  return nuclei ? nuclei.length : 0;
}

function makeConsonantSkeleton(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/lh/g, 'ʎ')
    .replace(/nh/g, 'ɲ')
    .replace(/ch/g, 'ʃ')
    .replace(/qu/g, 'k')
    .replace(/gu/g, 'g')
    .replace(/ç/g, 's')
    .replace(/[ʀɾr]/g, 'r')
    .replace(/[ʃʒsz]/g, 's')
    .replace(/[ɫl]/g, 'l')
    .replace(/[βv]/g, 'v')
    .replace(/[ɣg]/g, 'g')
    .replace(/[ðd]/g, 'd')
    .replace(/[^bcdfghjklmnpqrstvwxyzʎɲ]/g, '');
}

function parseIpaGroupTokens(ipaGroup: string): IpaWordDescriptor[] {
  const stripped = ipaGroup
    .replace(/^[\s/|[\]]+|[\s/|[\]]+$/g, '')
    .replace(/[.,!?;:()"“”«»]/g, ' ')
    .trim();

  if (!stripped) return [];

  const rawTokens = stripped.split(/\s+/).filter(Boolean);
  const mergedTokens: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if ((tok === 'ˈ' || tok === "'" || tok === '’' || tok === 'ˌ') && i + 1 < rawTokens.length) {
      mergedTokens.push(`ˈ${rawTokens[i + 1]}`);
      i++;
    } else {
      mergedTokens.push(tok);
    }
  }

  return mergedTokens.map((raw) => {
    const normalizedStress = raw.replace(/['’]/g, 'ˈ');
    const stressIdx = normalizedStress.lastIndexOf('ˈ');
    if (stressIdx === -1) {
      return {
        raw,
        isStressed: false,
        skeleton: makeConsonantSkeleton(normalizedStress),
      };
    }

    const afterStress = normalizedStress.slice(stressIdx + 1);
    const nucleiCount = countIpaNuclei(afterStress);
    const syllablesAfterStress = Math.max(0, nucleiCount - 1);

    return {
      raw,
      isStressed: true,
      syllablesAfterStress,
      skeleton: makeConsonantSkeleton(normalizedStress),
    };
  });
}

const PT_VOWEL_RE = /[aeiouáàâãéêíóôõúAEIOUÁÀÂÃÉÊÍÓÔÕÚ]/;

function isInseparableCluster(c1: string, c2: string): boolean {
  const pair = `${c1}${c2}`.toLowerCase();
  if (pair === 'ch' || pair === 'lh' || pair === 'nh' || pair === 'qu' || pair === 'gu') {
    return true;
  }
  return /^[pbtdcgfv][rl]$/.test(pair);
}

function isPtDiphthong(v1: string, v2: string, nextChar: string): boolean {
  const pair = `${v1}${v2}`.toLowerCase();
  // Nasal diphthongs are always single syllable nuclei
  if (pair === 'ão' || pair === 'ãe' || pair === 'õe' || pair === 'ui') {
    return true;
  }
  // If second vowel carries its own acute/circumflex accent (e.g. "saída", "país", "baú"), it forms a hiatus!
  if (/[áéíóúâêô]/i.test(v2)) {
    return false;
  }
  // If followed by syllable-closing nasal/liquid before consonant or end (e.g. "a-in-da", "ru-im", "sa-ir"), it is a hiatus
  if (/^[iu]$/i.test(v2) && /^[nmrlz]$/i.test(nextChar)) {
    return false;
  }
  return /^(?:ai|ei|oi|ui|au|eu|ou|iu|ãu|ãi|õi)$/i.test(pair);
}

/**
 * Splits a single Portuguese orthographic word stem into syllables.
 */
function syllabifyPtStem(word: string): string[] {
  if (word.length <= 2) return [word];

  // Identify vowel nucleus spans [start, endExclusive]
  const nuclei: Array<[number, number]> = [];
  let i = 0;

  while (i < word.length) {
    // Keep u inside qu/gu before vowel attached to the onset rather than its own vowel nucleus
    if (
      (word[i] === 'q' || word[i] === 'Q' || word[i] === 'g' || word[i] === 'G') &&
      (word[i + 1] === 'u' || word[i + 1] === 'U') &&
      i + 2 < word.length &&
      PT_VOWEL_RE.test(word[i + 2])
    ) {
      i += 2;
      continue;
    }

    if (PT_VOWEL_RE.test(word[i])) {
      const start = i;
      i++;
      while (
        i < word.length &&
        PT_VOWEL_RE.test(word[i]) &&
        isPtDiphthong(word[i - 1], word[i], word[i + 1] || '')
      ) {
        i++;
      }
      nuclei.push([start, i]);
    } else {
      i++;
    }
  }

  if (nuclei.length <= 1) return [word];

  const boundaries: number[] = [0];

  for (let n = 0; n < nuclei.length - 1; n++) {
    const endPrev = nuclei[n][1];
    const startNext = nuclei[n + 1][0];
    const consCount = startNext - endPrev;

    if (consCount <= 0) {
      boundaries.push(startNext);
    } else if (consCount === 1) {
      boundaries.push(endPrev);
    } else if (consCount === 2) {
      const c1 = word[endPrev];
      const c2 = word[endPrev + 1];
      if (isInseparableCluster(c1, c2)) {
        boundaries.push(endPrev);
      } else {
        boundaries.push(endPrev + 1);
      }
    } else {
      // 3+ consonants between vowels: check if last 2 form an inseparable onset cluster
      const cPrev = word[startNext - 2];
      const cLast = word[startNext - 1];
      if (isInseparableCluster(cPrev, cLast)) {
        boundaries.push(startNext - 2);
      } else {
        boundaries.push(startNext - 1);
      }
    }
  }

  boundaries.push(word.length);

  const syllables: string[] = [];
  for (let b = 0; b < boundaries.length - 1; b++) {
    const slice = word.slice(boundaries[b], boundaries[b + 1]);
    if (slice) syllables.push(slice);
  }

  return syllables.length > 0 ? syllables : [word];
}

function highlightSinglePtStem(stem: string, ipaSyllablesAfterStress?: number): string {
  const syllables = syllabifyPtStem(stem);
  if (syllables.length === 1) {
    return `<u>${syllables[0]}</u>`;
  }

  // 1. Graphic acute / circumflex accent always marks primary stress in Portuguese
  const acuteIdx = syllables.findIndex((s) => /[áéíóúâêôÁÉÍÓÚÂÊÔ]/.test(s));
  if (acuteIdx !== -1) {
    return syllables
      .map((s, idx) => (idx === acuteIdx ? `<u>${s}</u>` : s))
      .join('');
  }

  // 2. Graphic tilde (~) marks primary stress when no acute/circumflex is present
  const tildeIdx = syllables.findIndex((s) => /[ãõÃÕ]/.test(s));
  if (tildeIdx !== -1) {
    return syllables
      .map((s, idx) => (idx === tildeIdx ? `<u>${s}</u>` : s))
      .join('');
  }

  // 3. Position derived directly from IPA ˈ stress marker
  if (typeof ipaSyllablesAfterStress === 'number') {
    const fromIpaIdx = syllables.length - 1 - ipaSyllablesAfterStress;
    if (fromIpaIdx >= 0 && fromIpaIdx < syllables.length) {
      return syllables
        .map((s, idx) => (idx === fromIpaIdx ? `<u>${s}</u>` : s))
        .join('');
    }
  }

  // 4. Standard Portuguese phonological stress rules
  const isOxytone = /(?:[rlzxiu]|[iu]s|[iu]m|[iu]ns|(?:[aeo]i|[aeio]u)s?)$/i.test(stem);
  const targetIdx = isOxytone ? syllables.length - 1 : Math.max(0, syllables.length - 2);

  return syllables
    .map((s, idx) => (idx === targetIdx ? `<u>${s}</u>` : s))
    .join('');
}

function highlightPtWord(word: string, ipaSyllablesAfterStress?: number): string {
  if (!word.includes('-')) {
    return highlightSinglePtStem(word, ipaSyllablesAfterStress);
  }

  const parts = word.split('-');
  // Check if trailing hyphenated parts are unstressed enclitic pronouns (e.g. "disse-me", "ajudá-lo")
  if (parts.length >= 2 && ENCLITIC_PRONOUNS.has(parts[parts.length - 1].toLowerCase())) {
    const verbHost = parts[0];
    const clitics = parts.slice(1).join('-');
    return `${highlightSinglePtStem(verbHost, ipaSyllablesAfterStress)}-${clitics}`;
  }

  // Compound word (e.g. "pequeno-almoço"): stress each content component
  return parts
    .map((part, idx) =>
      part.length >= 2 && !UNSTRESSED_PT_WORDS.has(part.toLowerCase())
        ? highlightSinglePtStem(part, idx === parts.length - 1 ? ipaSyllablesAfterStress : undefined)
        : part
    )
    .join('-');
}

function applyIpaGuidedStressToSegment(segmentText: string, ipaSegment: string): string {
  const ipaTokens = parseIpaGroupTokens(ipaSegment);
  const wordRegex = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:-[A-Za-zÀ-ÖØ-öø-ÿ]+)*/g;

  const matches: Array<{ word: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = wordRegex.exec(segmentText)) !== null) {
    matches.push({ word: m[0], index: m.index });
  }

  if (matches.length === 0) return segmentText;

  // Align orthographic words to IPA tokens sequentially using skeleton similarity
  let ipaCursor = 0;
  const decisions = matches.map(({ word }) => {
    const lower = word.toLowerCase();
    const wordSkeleton = makeConsonantSkeleton(lower);
    let matchedIpa: IpaWordDescriptor | undefined;

    if (ipaTokens.length > 0 && ipaCursor < ipaTokens.length) {
      const lookaheadMax = Math.min(ipaTokens.length, ipaCursor + 3);
      for (let k = ipaCursor; k < lookaheadMax; k++) {
        const candidate = ipaTokens[k];
        const sameLead =
          wordSkeleton.length > 0 &&
          candidate.skeleton.length > 0 &&
          wordSkeleton[0] === candidate.skeleton[0];
        const bothVowelOnly = wordSkeleton.length === 0 && candidate.skeleton.length === 0;
        if (sameLead || bothVowelOnly || (k === ipaCursor && matches.length === ipaTokens.length)) {
          matchedIpa = candidate;
          ipaCursor = k + 1;
          break;
        }
      }
    }

    if (matchedIpa) {
      // Never stress known unstressed prepositions/articles unless single-word emphasis
      if (!matchedIpa.isStressed) {
        return { shouldStress: false as const };
      }
      if (UNSTRESSED_PT_WORDS.has(lower) && matches.length > 1) {
        return { shouldStress: false as const };
      }
      return {
        shouldStress: true as const,
        syllablesAfterStress: matchedIpa.syllablesAfterStress,
      };
    }

    // Fallback if IPA coalesced vowels across word boundaries
    const isContentWord = !UNSTRESSED_PT_WORDS.has(lower);
    return {
      shouldStress: isContentWord,
      syllablesAfterStress: undefined,
    };
  });

  // Guarantee at least 1 stressed syllable if the segment has words and IPA had a stress mark
  if (
    decisions.every((d) => !d.shouldStress) &&
    ipaTokens.some((t) => t.isStressed) &&
    matches.length > 0
  ) {
    const lastIdx = decisions.length - 1;
    const lastStressedIpa = [...ipaTokens].reverse().find((t) => t.isStressed);
    decisions[lastIdx] = {
      shouldStress: true,
      syllablesAfterStress: lastStressedIpa?.syllablesAfterStress,
    };
  }

  let out = '';
  let lastPos = 0;
  matches.forEach(({ word, index }, idx) => {
    out += segmentText.slice(lastPos, index);
    const decision = decisions[idx];
    if (decision.shouldStress) {
      out += highlightPtWord(word, decision.syllablesAfterStress);
    } else {
      out += word;
    }
    lastPos = index + word.length;
  });
  out += segmentText.slice(lastPos);

  return out;
}

/**
 * Renders Shadowing Guide marked text into safe HTML with <u>...</u> stressed syllables
 * and `/` pause markers. Converts `[[syllable]]` tags directly, and falls back to deriving
 * stressed syllables from `ˈ` / `'` positions in the IPA transcription if any segment
 * is missing stress tags.
 */
export function renderShadowingMarkedHtml(rawMarked: string, ipa = ''): string {
  const sanitized = sanitizeMarkedHtml(rawMarked);
  if (!sanitized) return '';

  // Split sentence on spaced pause slashes (" / ") while keeping delimiters
  const textPauseParts = sanitized.split(/(\s*\/\s*)/);
  const cleanIpaInner = ipa.trim().replace(/^\/|\/$/g, '');
  const ipaGroups = cleanIpaInner ? cleanIpaInner.split(/\s*[|/]\s*/) : [];

  let groupIdx = 0;
  const processedParts = textPauseParts.map((part) => {
    if (/^\s*\/\s*$/.test(part)) {
      return part;
    }
    const currentGroup = groupIdx++;
    const hasLetters = /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(part);
    const alreadyHasStress = /<u>[\s\S]+?<\/u>/i.test(part);

    if (!hasLetters || alreadyHasStress) {
      return part;
    }

    const matchingIpa =
      ipaGroups.length > 1 && currentGroup < ipaGroups.length
        ? ipaGroups[currentGroup]
        : cleanIpaInner;

    return applyIpaGuidedStressToSegment(part, matchingIpa);
  });

  return processedParts.join('');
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
