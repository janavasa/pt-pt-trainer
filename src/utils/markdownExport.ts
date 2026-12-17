import { ExplanationLanguage, SessionState } from '../types';
import { getLocalizedText } from './localization';
import { parseLearnerSentences } from './sentences';

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.!?;:,—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitIntoSentences(text: string): string[] {
  if (!text || !text.trim()) return [];
  return text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Combines explanation and usage notes into a single, non-repetitive paragraph.
 */
function combineExplanationAndUsageNotes(explanation: string, usageNote: string): string {
  const cleanExp = explanation.trim();
  const cleanUsage = usageNote.trim();

  if (!cleanExp) return cleanUsage;
  if (!cleanUsage) return cleanExp;

  const normExp = normalizeForDedupe(cleanExp);
  const normUsage = normalizeForDedupe(cleanUsage);

  if (normExp === normUsage || normExp.includes(normUsage)) {
    return cleanExp;
  }
  if (normUsage.includes(normExp)) {
    return cleanUsage;
  }

  const expSentences = splitIntoSentences(cleanExp);
  const seen = new Set(expSentences.map(normalizeForDedupe));
  const uniqueUsageSentences = splitIntoSentences(cleanUsage).filter((sentence) => {
    const norm = normalizeForDedupe(sentence);
    if (!norm || seen.has(norm)) return false;
    seen.add(norm);
    return true;
  });

  if (uniqueUsageSentences.length === 0) {
    return cleanExp;
  }

  const expWithPunct = /[.!?]$/.test(cleanExp) ? cleanExp : `${cleanExp}.`;
  return `${expWithPunct} ${uniqueUsageSentences.join(' ')}`;
}

export function buildObsidianMarkdown(
  session: SessionState,
  explanationLanguage: ExplanationLanguage = 'pt-PT'
): string {
  const selectedChunks = session.selectedChunkIds
    .map((id) => session.extractedChunks.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const sections: string[] = [];

  selectedChunks.forEach((chunk) => {
    const practice = session.practiceByChunk[chunk.id];
    const reviewedForChunk = session.reviewedSentences.filter((s) => s.chunkId === chunk.id);
    const fallbackDraftSentences = parseLearnerSentences(session.draftsByChunk[chunk.id] || '');
    const userSentences =
      reviewedForChunk.length > 0
        ? reviewedForChunk.map((s) => s.currentText.trim()).filter(Boolean)
        : fallbackDraftSentences;

    const explanationText = getLocalizedText(
      chunk.explanation,
      chunk.explanationEn,
      explanationLanguage
    );
    const usageNoteText = practice
      ? getLocalizedText(practice.usageNote, practice.usageNoteEn, explanationLanguage)
      : '';
    const combinedNotes = combineExplanationAndUsageNotes(explanationText, usageNoteText);

    const sourceSentences = chunk.originalSentence
      ? chunk.originalSentence
          .split(/\r?\n+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const examples = (practice?.variationsPt || []).map((v) => v.trim()).filter(Boolean);

    const chunkLines: string[] = [
      `## ${chunk.chunk}`,
      '',
      '**Explanation & Usage notes:**',
      combinedNotes || '—',
      '',
      '**Source sentences:**',
      ...(sourceSentences.length > 0 ? sourceSentences.map((s) => `- ${s}`) : ['- —']),
      '',
      '**Examples:**',
      ...(examples.length > 0 ? examples.map((ex) => `- ${ex}`) : ['- —']),
      '',
      '**My examples:**',
      ...(userSentences.length > 0 ? userSentences.map((s) => `- ${s}`) : ['- —']),
    ];

    sections.push(chunkLines.join('\n'));
  });

  return sections.join('\n\n') + '\n';
}
