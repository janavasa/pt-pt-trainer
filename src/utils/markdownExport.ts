import { SessionState } from '../types';
import { normalizeShadowingMarkedText } from './sentences';

export function buildObsidianMarkdown(session: SessionState): string {
  const today = new Date().toISOString().slice(0, 10);
  const selectedChunks = session.selectedChunkIds
    .map((id) => session.extractedChunks.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const lines: string[] = [
    '---',
    `title: "PT-PT Active Phrase & Pronunciation Drill (${today})"`,
    `date: ${today}`,
    'language: pt-PT',
    `cefr: ${session.cefrLevel}`,
    'tags:',
    '  - portuguese',
    '  - pt-pt',
    '  - active-phrases',
    '  - shadowing',
    '---',
    '',
    `# Active Phrase & Pronunciation Drill (PT-PT · ${session.cefrLevel})`,
    '',
    `> Generated on ${today} with **Active Phrase & Pronunciation Trainer (PT-PT)**.`,
    '',
  ];

  selectedChunks.forEach((chunk, idx) => {
    const practice = session.practiceByChunk[chunk.id];
    const chunkSentences = session.reviewedSentences.filter((s) => s.chunkId === chunk.id);
    const chosenSentenceId = session.selectedSentenceByChunk[chunk.id];
    const shadowing = session.shadowingItems.find((item) => item.chunkId === chunk.id);

    lines.push(`## ${idx + 1}. ${chunk.chunk}`);
    lines.push('');
    lines.push(`- **English Explanation:** ${chunk.explanationEn}`);
    if (chunk.originalSentence) {
      lines.push(`- **Source Sentence:** *${chunk.originalSentence}*`);
    }
    if (practice?.usageNoteEn) {
      lines.push(`- **Usage Note:** ${practice.usageNoteEn}`);
    }
    lines.push('');

    if (practice?.variationsPt?.length) {
      lines.push('### Natural PT-PT Variations');
      lines.push('');
      practice.variationsPt.forEach((variation) => {
        lines.push(`- ${variation}`);
      });
      lines.push('');
    }

    lines.push('### My Personal Sentences');
    lines.push('');
    if (chunkSentences.length > 0) {
      chunkSentences.forEach((sentence, sIdx) => {
        const isChosen = sentence.id === chosenSentenceId;
        const badge = isChosen ? ' ⭐ **[Selected for Drill]**' : '';
        lines.push(`${sIdx + 1}. ${sentence.currentText}${badge}`);
      });
    } else {
      lines.push('_No personal sentences recorded._');
    }
    lines.push('');

    lines.push('### Shadowing Guide');
    lines.push('');
    if (shadowing) {
      const cleanMarked = normalizeShadowingMarkedText(
        shadowing.markedSentence || shadowing.markedHtml || shadowing.plainSentence
      );
      lines.push(`- **Marked Sentence:** ${cleanMarked}`);
      lines.push(`- **IPA (Lisbon PT-PT):** \`${shadowing.ipa}\``);
    } else {
      lines.push('_Shadowing guide not yet generated._');
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n').trim() + '\n';
}
