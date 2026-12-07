import {
  AppSettings,
  AudioSpeedMode,
  CefrLevel,
  ChunkChatMessage,
  CustomExtractionRule,
  ExtractedChunk,
  GrammarSourceFile,
  PracticeCardData,
  ReviewedSentence,
  ShadowingItem,
} from '../types';
import { sanitizeMarkedHtml, stripMarkdownFormatting } from '../utils/sentences';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const PT_PT_SYSTEM_RULES = `
STRICT EUROPEAN PORTUGUESE (PT-PT) & PEDAGOGICAL RULES:
1. ALL instructions, explanations, usage notes, feedback, and clarification questions MUST be in clear, natural English.
2. ALL Portuguese examples, chunks, variations, journaling prompts, and transcriptions MUST be strictly European Portuguese (PT-PT, Lisbon standard).
3. NEVER use Brazilian Portuguese (PT-BR) vocabulary, grammar, or phrasing:
   - ALWAYS use "estar a + infinitive" (e.g. "estou a falar", "estava a pensar"), NEVER gerunds ("estou falando").
   - ALWAYS use PT-PT clitic pronoun placement: enclisis in affirmative main clauses ("disse-me", "sinto-me", "ajuda-me"), proclisis only after attractors ("não me disse", "que me ajuda", "já se sabe", "também te digo").
   - ALWAYS use PT-PT vocabulary (e.g. "pequeno-almoço", "autocarro", "comboio", "telemóvel", "fixe", "sumo", "casa de banho", "frigorífico", "ir ter com", "fazer anos").
   - NEVER mix "tu" verb forms with "você" pronouns or vice versa.
`;

const PT_PT_WEB_AUTHORITIES_PROMPT = `
PRIORITY 2 — FOUR CANONICAL 100% EUROPEAN PORTUGUESE (PT-PT) WEB AUTHORITIES:
Whenever verifying spelling, diacritics, verb government (prepositions), clitic pronoun placement (ênclise vs. próclise), collocations, or lexical acceptability in European Portuguese, cross-check against these four 100% PT-PT authorities ONLY:
1. Dicionário da Língua Portuguesa – Academia das Ciências de Lisboa (site:academia.pt) — codified European standard & Lisbon pronunciation.
2. CETEMPúblico / Linguateca (site:linguateca.pt) — authentic corpus of the Lisbon daily newspaper Público (contemporary standard PT-PT usage).
3. Portal da Língua Portuguesa – ILTEC, Lisbon (site:portaldalinguaportuguesa.org) — official Portuguese linguistic norm and orthographic legislation.
4. Infopédia – Porto Editora (site:infopedia.pt) — standard European Portuguese definitions, conjugations, and pronunciation; STRICTLY IGNORE or FLAG anything marked as "brasileirismo" or "Brasil".

When using Google Search grounding to check uncertain PT-PT grammar, spelling, or usage, restrict queries to site:academia.pt, site:linguateca.pt, site:portaldalinguaportuguesa.org, and site:infopedia.pt.

ZERO GUESSING RULE:
If a construction, preposition, or phrasing cannot be confirmed as natural European Portuguese (PT-PT) via Priority 1 or Priority 2 sources, NEVER invent a rule or accept a Brazilianism — explicitly note the distinction or ask the learner for clarification.
`;

const MAX_LOCAL_MD_CHARS = 60_000;
const MAX_TOTAL_PDF_BASE64_BYTES = 12 * 1024 * 1024;

function buildGroundingContext(
  grammarSources: GrammarSourceFile[] = [],
  customRules: CustomExtractionRule[] = []
): string {
  const mdFiles = grammarSources.filter((f) => f.kind === 'md' && f.textContent?.trim());
  const pdfFiles = grammarSources.filter((f) => f.kind === 'pdf' && f.base64Data);

  const mdBlocks: string[] = [];
  let charBudget = MAX_LOCAL_MD_CHARS;

  for (const file of mdFiles) {
    const content = (file.textContent || '').trim();
    if (!content || charBudget <= 0) continue;
    const clipped = content.length > charBudget ? `${content.slice(0, charBudget)}\n...[truncated]` : content;
    charBudget -= clipped.length;
    mdBlocks.push(`--- LOCAL GRAMMAR SOURCE: ${file.name} ---\n${clipped}`);
  }

  const pdfListNote =
    pdfFiles.length > 0
      ? `ATTACHED LOCAL PDF GRAMMAR SOURCES (HIGHEST PRIORITY — consult these attached PDF documents first):\n${pdfFiles
          .map((p, i) => `${i + 1}. ${p.name}`)
          .join('\n')}`
      : '';

  const learnedRulesBlock =
    customRules.length > 0
      ? `USER-REPORTED MISTAKES TO AVOID ("Learned Rules" — FOLLOW EVERY RULE STRICTLY):\n${customRules
          .map((rule, idx) =>
            rule.chunkContext
              ? `${idx + 1}. [Regarding "${rule.chunkContext}"]: ${rule.ruleText}`
              : `${idx + 1}. ${rule.ruleText}`
          )
          .join('\n')}`
      : '';

  return `
VERIFICATION HIERARCHY (FOLLOW STRICTLY):

PRIORITY 1 — LOCAL /grammar-sources/ KNOWLEDGE & LEARNER'S "LEARNED RULES" (HIGHEST PRIORITY):
Always consult the learner's local PT-PT grammar sources (including pt_pt_canon.md and any personal course notes or grammar handouts) and "Learned Rules" FIRST. Local course rules and canonical notes override generic assumptions.
${mdBlocks.length > 0 ? `\n${mdBlocks.join('\n\n')}\n` : ''}
${pdfListNote ? `\n${pdfListNote}\n` : ''}
${learnedRulesBlock ? `\n${learnedRulesBlock}\n` : ''}
${PT_PT_WEB_AUTHORITIES_PROMPT}
`;
}

type InlinePdfPart = {
  inlineData: {
    mimeType: 'application/pdf';
    data: string;
  };
};

function buildPdfInlineParts(grammarSources: GrammarSourceFile[] = []): InlinePdfPart[] {
  const parts: InlinePdfPart[] = [];
  let usedBytes = 0;

  for (const file of grammarSources) {
    if (file.kind !== 'pdf' || !file.base64Data) continue;
    if (usedBytes + file.base64Data.length > MAX_TOTAL_PDF_BASE64_BYTES) continue;
    usedBytes += file.base64Data.length;
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: file.base64Data,
      },
    });
  }

  return parts;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: {
          mimeType: string;
          data: string;
        };
      }>;
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: unknown;
  };
}

class GeminiApiError extends Error {
  status: number;
  isTransient: boolean;
  isDailyQuota: boolean;

  constructor(
    message: string,
    opts: { status?: number; isTransient?: boolean; isDailyQuota?: boolean } = {}
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = opts.status ?? 0;
    this.isTransient = Boolean(opts.isTransient);
    this.isDailyQuota = Boolean(opts.isDailyQuota);
  }
}

const RETRY_DELAYS_MS = [6500, 8000];
const REQUEST_TIMEOUT_MS = 65_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertApiKey(settings: AppSettings): string {
  const key = settings.apiKey.trim();
  if (!key) {
    throw new Error(
      'Missing Gemini API Key. Click "API Settings" in the top bar to enter your key.'
    );
  }
  return key;
}

async function callGemini(
  settings: AppSettings,
  model: string,
  body: Record<string, unknown>
): Promise<GeminiResponse> {
  const apiKey = assertApiKey(settings);
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new GeminiApiError(
        isAbort
          ? 'Google AI servers are temporarily busy or minute rate limit was reached. Please wait 30–60 seconds and try again.'
          : 'Network connection to Google AI failed. Please check your internet connection and try again.',
        { isTransient: true }
      );
    }
    clearTimeout(timeoutId);

    const data = (await response.json().catch(() => ({}))) as GeminiResponse;

    if (!response.ok || data.error) {
      const status = response.status || data.error?.code || 0;
      const errorStatus = (data.error?.status || '').toUpperCase();
      const rawMessage = data.error?.message || '';
      const detailsText = data.error?.details ? JSON.stringify(data.error.details) : '';
      const combinedLower = `${rawMessage} ${detailsText}`.toLowerCase();

      const isServerBusy =
        status === 503 ||
        status === 502 ||
        status === 504 ||
        errorStatus === 'UNAVAILABLE' ||
        combinedLower.includes('overloaded') ||
        combinedLower.includes('temporarily unavailable') ||
        combinedLower.includes('service unavailable');

      const isRateOrQuota =
        status === 429 ||
        errorStatus === 'RESOURCE_EXHAUSTED' ||
        combinedLower.includes('rate limit') ||
        combinedLower.includes('quota') ||
        combinedLower.includes('too many requests') ||
        combinedLower.includes('resource has been exhausted');

      const hasMinuteIndicator = /\bper[\s_-]*minute\b|perminute|\brpm\b|\btpm\b/i.test(
        combinedLower
      );
      const hasDailyIndicator =
        /\bper[\s_-]*day\b|perday|\bdaily\b|\brpd\b|requests[\s_-]*per[\s_-]*day/i.test(
          combinedLower
        );

      const isDailyQuota =
        isRateOrQuota &&
        !hasMinuteIndicator &&
        (hasDailyIndicator ||
          (/\bquota exceeded\b/i.test(combinedLower) &&
            !/retry in \d/i.test(combinedLower) &&
            !combinedLower.includes('rate-limits')));

      // Automatically retry short-term 429 (RPM / burst) and 503 (temporary Google server load)
      if ((isServerBusy || (isRateOrQuota && !isDailyQuota)) && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }

      if (isDailyQuota) {
        throw new GeminiApiError(
          'Daily Gemini API quota (requests per day) has been exceeded for this API key or model. Please try again tomorrow, or switch your API key / model in API Settings.',
          { status, isDailyQuota: true }
        );
      }

      if (isServerBusy || isRateOrQuota) {
        throw new GeminiApiError(
          'Google AI servers are temporarily busy or minute rate limit was reached. Please wait 30–60 seconds and try again.',
          { status, isTransient: true }
        );
      }

      const msg =
        rawMessage ||
        `Gemini API request failed (HTTP ${response.status} ${response.statusText}).`;
      throw new GeminiApiError(msg, { status });
    }

    return data;
  }

  throw new GeminiApiError(
    'Google AI servers are temporarily busy or minute rate limit was reached. Please wait 30–60 seconds and try again.',
    { isTransient: true }
  );
}

/**
 * Calls Gemini with Google Search grounding enabled, automatically falling back
 * to a standard call ONLY if the API/model rejects search grounding tools.
 */
async function callGeminiWithSearchFallback(
  settings: AppSettings,
  model: string,
  body: Record<string, unknown>
): Promise<GeminiResponse> {
  try {
    return await callGemini(settings, model, {
      ...body,
      tools: [{ google_search: {} }],
    });
  } catch (err) {
    if (
      err instanceof GeminiApiError &&
      (err.isTransient || err.isDailyQuota || err.status === 401 || err.status === 403)
    ) {
      throw err;
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isAuthOrQuota =
      msg.includes('api key') ||
      msg.includes('quota') ||
      msg.includes('permission') ||
      msg.includes('rate limit') ||
      msg.includes('temporarily busy');
    if (isAuthOrQuota) {
      throw err;
    }
    // Graceful fallback without google_search tool
    return callGemini(settings, model, body);
  }
}

function extractTextFromResponse(data: GeminiResponse): string {
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts
    .map((p) => p.text || '')
    .join('')
    .trim();

  if (!text) {
    throw new Error('Gemini returned an empty response. Please try again.');
  }
  return text;
}

function parseJsonResponse<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Fallback: extract first JSON object or array
    const firstBrace = candidate.indexOf('{');
    const firstBracket = candidate.indexOf('[');
    let start = -1;
    let end = -1;

    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      start = firstBrace;
      end = candidate.lastIndexOf('}');
    } else if (firstBracket !== -1) {
      start = firstBracket;
      end = candidate.lastIndexOf(']');
    }

    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }

    throw new Error('Could not parse structured JSON returned by Gemini. Please try again.');
  }
}

/**
 * Step 1: Extract European Portuguese text from an uploaded image (textbook page / handwritten notes).
 */
export async function extractTextFromImage(
  settings: AppSettings,
  base64Data: string,
  mimeType: string
): Promise<string> {
  const data = await callGemini(settings, settings.textModel, {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Transcribe ALL European Portuguese (PT-PT) text visible in this image accurately, preserving original punctuation, accents, and paragraph breaks. Do NOT translate it, do NOT add commentary, and do NOT convert European Portuguese spellings into Brazilian Portuguese. Output ONLY the extracted Portuguese text.`,
          },
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
    },
  });

  return extractTextFromResponse(data);
}

/**
 * Step 1: Extract 5 to 6 high-frequency, natural PT-PT chunks from source text,
 * enforcing strict PT-PT grammatical verification, local /grammar-sources/ grounding,
 * and user-reported rules.
 */
export async function extractChunks(
  settings: AppSettings,
  sourceText: string,
  cefrLevel: CefrLevel,
  customRules: CustomExtractionRule[] = [],
  grammarSources: GrammarSourceFile[] = []
): Promise<ExtractedChunk[]> {
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);

  const prompt = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

TASK:
Analyze the following European Portuguese (PT-PT) source text for a learner targeting CEFR level ${cefrLevel} (whose native language is Czech / a Slavic language).

Extract **5 to 6 high-frequency, natural PT-PT chunks** from the text. Prioritize:
- Idiomatic expressions and everyday conversational connectors
- Natural collocations and fixed verb+preposition or reflexive frames
- Structures that cannot be translated word-for-word from Czech/Slavic languages (e.g. "estar a + inf", "dar jeito", "fazer sentido", "ir ter com", "acabar por + inf", "valer a pena", "ficar com", "pois é", etc.)

STRICT SOURCE VERIFICATION (NO HALLUCINATIONS — MANDATORY):
1. Every extracted "chunk" MUST literally exist (either verbatim or in its base/infinitive form corresponding to a conjugated form that actually appears) inside the EXACT "originalSentence" quoted beneath it.
2. "originalSentence" MUST be copied verbatim from the SOURCE TEXT — never fabricated, paraphrased, or stitched from unrelated sentences.
3. NEVER pair an extracted chunk with an unrelated sentence from the text, and NEVER invent or suggest phrases that do not actually appear in the SOURCE TEXT.
4. Before returning JSON, verify every single item: confirm the chunk (or its conjugated form) genuinely occurs inside its paired "originalSentence". If not, replace it with a real chunk from the source text.

STRICT PT-PT GRAMMATICAL VERIFICATION (MANDATORY BEFORE LABELING ANY CHUNK):
1. Verify the exact part of speech and syntax of every word in the original sentence before naming or explaining the grammatical structure.
2. EXPLICIT NEGATIVE EXAMPLE TO AVOID: NEVER misclassify \`estar + adjective/participle\` (such as "Não estou atrasada", where "atrasada" is an adjective/participle, or "estou cansado", "está pronto", "está aberto") as the European Portuguese continuous aspect **"estar a + infinitive"**.
   - **"estar a + infinitive"** STRICTLY requires the standalone preposition **"a"** directly followed by an infinitive verb ending in **-ar, -er, -ir, or -or** (e.g., "estou a falar", "estava a pensar", "estamos a ir").
   - If there is NO preposition "a" + infinitive verb, do NOT call it continuous aspect or "estar a + infinitive"! Label it accurately as \`estar + adjective\` / state expression.
3. Ensure every chunk's English explanation accurately matches its real part of speech, transitivity, reflexivity, and syntax in the source sentence.

For EACH chunk, provide:
- "chunk": the concise reusable PT-PT chunk (exact natural PT-PT phrasing)
- "originalSentence": the EXACT original sentence copied from the source text where this chunk appears
- "explanationEn": a clear, simple, grammatically accurate explanation in natural English (1–2 sentences max)
- "sample_answer": 1 natural, personal European Portuguese (PT-PT) sample sentence calibrated to CEFR level ${cefrLevel} showing how a learner can naturally use this chunk (100% accurate PT-PT diacritics, never PT-BR)

SOURCE TEXT:
"""
${sourceText}
"""

Return ONLY valid JSON matching this schema:
{
  "chunks": [
    {
      "chunk": "string",
      "originalSentence": "string",
      "explanationEn": "string",
      "sample_answer": "string"
    }
  ]
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [...pdfParts, { text: prompt }] }],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    chunks: Array<{
      chunk: string;
      originalSentence: string;
      explanationEn: string;
      sample_answer?: string;
    }>;
  }>(extractTextFromResponse(data));

  if (!Array.isArray(parsed.chunks) || parsed.chunks.length === 0) {
    throw new Error('No PT-PT chunks could be extracted from that text. Try pasting a longer passage.');
  }

  return parsed.chunks.slice(0, 6).map((item, index) => ({
    id: `chunk-${Date.now()}-${index}`,
    chunk: String(item.chunk || '').trim(),
    originalSentence: String(item.originalSentence || '').trim(),
    explanationEn: String(item.explanationEn || '').trim(),
    sampleAnswerPt: item.sample_answer ? String(item.sample_answer).trim() : undefined,
  }));
}

/**
 * Step 1: Locate the exact matching source sentence and generate a PT-PT English explanation
 * for a learner-submitted custom chunk from the source text.
 */
export async function explainCustomChunk(
  settings: AppSettings,
  sourceText: string,
  userChunk: string,
  cefrLevel: CefrLevel,
  customRules: CustomExtractionRule[] = [],
  grammarSources: GrammarSourceFile[] = []
): Promise<ExtractedChunk> {
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);

  const prompt = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

TASK:
A learner of European Portuguese (PT-PT, targeting CEFR ${cefrLevel}) manually selected the following PT-PT phrase/chunk from the source text below:

LEARNER'S CHUNK: "${userChunk}"

SOURCE TEXT:
"""
${sourceText}
"""

INSTRUCTIONS:
1. Locate the EXACT verbatim sentence in the SOURCE TEXT where this chunk (or its conjugated/inflected form) appears, and copy that exact sentence into "originalSentence".
   - Do NOT pair it with an unrelated sentence or invent a sentence. If the phrase genuinely does not appear anywhere in the source text, return "" for "originalSentence".
2. Return "chunk" cleanly formatted in standard European Portuguese (PT-PT) preserving the learner's chosen phrase.
3. Write "explanationEn": a clear, concise, grammatically accurate explanation in natural English (1–2 sentences) explaining what the chunk means and how it works grammatically in this exact PT-PT context.
4. Write "sample_answer": 1 natural, personal European Portuguese (PT-PT) sample sentence calibrated to CEFR level ${cefrLevel} using this chunk (strictly PT-PT with accurate diacritics).
5. STRICT GRAMMATICAL VERIFICATION: Never misclassify \`estar + adjective/participle\` (e.g. "Não estou atrasada") as \`estar a + infinitive\` (which strictly requires standalone "a" + infinitive ending in -ar/-er/-ir/-or). Verify the true part of speech and syntax.

Return ONLY valid JSON matching this schema:
{
  "chunk": "string",
  "originalSentence": "string",
  "explanationEn": "string",
  "sample_answer": "string"
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [...pdfParts, { text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    chunk: string;
    originalSentence: string;
    explanationEn: string;
    sample_answer?: string;
  }>(extractTextFromResponse(data));

  return {
    id: `chunk-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    chunk: String(parsed.chunk || userChunk).trim(),
    originalSentence: String(parsed.originalSentence || '').trim(),
    explanationEn: String(parsed.explanationEn || '').trim(),
    sampleAnswerPt: parsed.sample_answer ? String(parsed.sample_answer).trim() : undefined,
    isCustom: true,
  };
}

/**
 * Step 1: Per-chunk inline Q&A micro-chat for clarifying PT-PT nuances, grammar, and usage,
 * grounded in local /grammar-sources/ + Google Search restricted to the 4 PT-PT authorities.
 */
export async function askAboutChunk(
  settings: AppSettings,
  params: {
    sourceText: string;
    chunk: ExtractedChunk;
    cefrLevel: CefrLevel;
    history: ChunkChatMessage[];
    question: string;
    customRules?: CustomExtractionRule[];
    grammarSources?: GrammarSourceFile[];
  }
): Promise<string> {
  const {
    sourceText,
    chunk,
    cefrLevel,
    history,
    question,
    customRules = [],
    grammarSources = [],
  } = params;

  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);

  const systemText = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

ROLE & CONTEXT:
You are a concise, helpful European Portuguese (PT-PT) tutor inside an inline micro-chat attached to a specific extracted chunk in Step 1.

TARGET PHRASE CONTEXT:
- Target PT-PT Chunk: "${chunk.chunk}"
- Original Source Sentence: "${chunk.originalSentence || '(not quoted)'}"
- English Explanation: "${chunk.explanationEn}"
- Learner Target CEFR Level: ${cefrLevel} (calibrate your example sentences to ${cefrLevel}, but answer any grammar question accurately regardless of level)

FULL SOURCE TEXT:
"""
${sourceText}
"""

RESPONSE GUIDELINES:
1. Answer concisely and clearly in English — UNLESS the learner explicitly writes their question in Czech (in which case reply concisely in natural Czech).
2. Focus strictly on European Portuguese (PT-PT) norms (never Brazilian Portuguese).
3. Include 1–2 short, practical PT-PT examples when helpful to illustrate the nuance or contrast.
4. Keep your answer compact and easy to scan inside a small inline chat panel (no long essays or unnecessary preambles).
5. SOURCE ATTRIBUTION (REQUIRED): End your response on a new line with a brief, clean plain-text attribution noting which Priority 1 or Priority 2 source backs your explanation, e.g.:
   Reference: Local Grammar Sources / PT-PT Canon
   or: Reference: Local Grammar Sources / Infopédia (PT-PT)
   or: Reference: Infopédia / Portal da Língua Portuguesa (PT-PT)
6. PLAIN TEXT ONLY (STRICT): Respond in clean plain text ONLY. NEVER use Markdown formatting symbols such as **bold**, *italics*, __underline__, # headers, backticks, or bullet asterisks (*). Use standard quotation marks ("..."), natural paragraphs, simple dashes (- ) or numbered lines, and clean line breaks instead.
`;

  const contents = [
    ...(pdfParts.length > 0
      ? [
          {
            role: 'user',
            parts: [
              ...pdfParts,
              {
                text: 'Local PT-PT grammar PDF source files attached above (Priority 1). Use them as primary authority when answering.',
              },
            ],
          },
          {
            role: 'model',
            parts: [
              {
                text: 'Understood. I will prioritize the attached local PT-PT grammar sources and cross-check with the four canonical PT-PT authorities.',
              },
            ],
          },
        ]
      : []),
    ...history.map((msg) => ({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.text }],
    })),
    {
      role: 'user',
      parts: [{ text: question }],
    },
  ];

  const data = await callGeminiWithSearchFallback(settings, settings.textModel, {
    systemInstruction: {
      parts: [{ text: systemText }],
    },
    contents,
    generationConfig: {
      temperature: 0.35,
    },
  });

  return stripMarkdownFormatting(extractTextFromResponse(data));
}

/**
 * Step 2: Generate practice card data (usage note, 2-3 PT-PT variations, 1 personal journaling question)
 * calibrated to the selected CEFR level for the 3 selected chunks.
 */
export async function generatePracticeCards(
  settings: AppSettings,
  chunks: ExtractedChunk[],
  cefrLevel: CefrLevel
): Promise<Record<string, PracticeCardData>> {
  const chunkList = chunks
    .map(
      (c, i) =>
        `${i + 1}. id="${c.id}" | chunk="${c.chunk}" | originalSentence="${c.originalSentence}" | explanation="${c.explanationEn}"`
    )
    .join('\n');

  const prompt = `
${PT_PT_SYSTEM_RULES}

TASK:
Create written practice materials for the following European Portuguese (PT-PT) chunks, strictly calibrated to CEFR level **${cefrLevel}**.

CEFR Calibration Guide for YOUR generated examples & prompts:
- A1: Very common everyday vocabulary, short simple present-tense sentences, clear familiar topics.
- A2: Everyday routines, work/home/travel, clear accessible structures and common connectors.
- B1: Natural personal experiences, opinions, plans, varied tenses used clearly in everyday PT-PT.
- B2: Nuanced, idiomatic everyday and professional PT-PT contexts, natural spoken register.

For EACH chunk, generate:
1. "usageNoteEn": A brief, practical usage note in English (1–2 sentences: how/when Portuguese speakers use it, any preposition/enclisis pattern to watch).
2. "variationsPt": An array of **2 to 3 natural European Portuguese (PT-PT)** example sentences showing the chunk in realistic contexts calibrated to ${cefrLevel}. Strictly PT-PT (never PT-BR).
3. "journalingPromptPt": **1 personal journaling question** in strictly European Portuguese (PT-PT), calibrated to ${cefrLevel}, using natural "tu" address, designed to inspire a personal answer using that chunk.
4. "sample_answer": **1 natural personal sample answer** in strictly European Portuguese (PT-PT), calibrated to ${cefrLevel}, directly answering "journalingPromptPt" using the target chunk (kept hidden in the UI until the learner clicks "Need help? Show sample answer").

CHUNKS:
${chunkList}

Return ONLY valid JSON matching this schema:
{
  "cards": [
    {
      "chunkId": "string (exact id from input)",
      "usageNoteEn": "string",
      "variationsPt": ["string", "string", "string"],
      "journalingPromptPt": "string",
      "sample_answer": "string"
    }
  ]
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.5,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    cards: Array<{
      chunkId: string;
      usageNoteEn: string;
      variationsPt: string[];
      journalingPromptPt: string;
      sample_answer?: string;
    }>;
  }>(extractTextFromResponse(data));

  const result: Record<string, PracticeCardData> = {};
  for (const chunk of chunks) {
    const match = parsed.cards?.find((c) => c.chunkId === chunk.id);
    if (match) {
      const promptPt = String(match.journalingPromptPt || '').trim();
      result[chunk.id] = {
        chunkId: chunk.id,
        usageNoteEn: String(match.usageNoteEn || '').trim(),
        variationsPt: (match.variationsPt || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 3),
        journalingPromptPt: promptPt,
        previousPromptsPt: promptPt ? [promptPt] : [],
        sampleAnswerPt:
          String(match.sample_answer || '').trim() || chunk.sampleAnswerPt || undefined,
      };
    }
  }

  return result;
}

/**
 * Step 2: Generate an alternative personal PT-PT journaling question + pre-baked sample answer
 * in a single call (so clicking "Need help? Show sample answer" consumes 0 extra API calls).
 */
export async function generateNewJournalingQuestion(
  settings: AppSettings,
  chunk: ExtractedChunk,
  cefrLevel: CefrLevel,
  previousPromptsPt: string[]
): Promise<{ journalingPromptPt: string; sampleAnswerPt?: string }> {
  const prevList = previousPromptsPt.map((p, i) => `${i + 1}. ${p}`).join('\n');

  const prompt = `
${PT_PT_SYSTEM_RULES}

TASK:
Generate **1 fresh, alternative personal journaling question** in strictly European Portuguese (PT-PT) calibrated to CEFR level **${cefrLevel}**, designed to naturally elicit a personal response using the chunk: "${chunk.chunk}" (${chunk.explanationEn}), PLUS **1 matching PT-PT sample answer** ("sample_answer") calibrated to ${cefrLevel}.

Requirements:
- Use natural PT-PT ("tu" form, never PT-BR).
- Choose a noticeably different everyday angle/topic from these previous questions:
${prevList || '(none)'}

Return ONLY valid JSON:
{
  "journalingPromptPt": "string",
  "sample_answer": "string"
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.8,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    journalingPromptPt: string;
    sample_answer?: string;
  }>(extractTextFromResponse(data));
  return {
    journalingPromptPt: String(parsed.journalingPromptPt || '').trim(),
    sampleAnswerPt: parsed.sample_answer ? String(parsed.sample_answer).trim() : undefined,
  };
}

/**
 * Step 2: Generate 1 natural PT-PT sample answer to a specific journaling prompt using the target chunk,
 * calibrated to the selected CEFR level.
 */
export async function generateSampleAnswer(
  settings: AppSettings,
  chunk: ExtractedChunk,
  journalingPromptPt: string,
  cefrLevel: CefrLevel
): Promise<string> {
  const prompt = `
${PT_PT_SYSTEM_RULES}

TASK:
Write **1 natural, personal sample answer** in strictly European Portuguese (PT-PT) calibrated to CEFR level **${cefrLevel}** that directly answers the journaling question below while naturally incorporating the target chunk.

Inputs:
- Target PT-PT chunk: "${chunk.chunk}" (${chunk.explanationEn})
- Journaling question (PT-PT): "${journalingPromptPt}"

Requirements:
- Strictly European Portuguese (PT-PT): use "estar a + infinitive", proper PT-PT enclisis/proclisis, natural Lisbon vocabulary, and 100% accurate Portuguese diacritics (~, ´, ^, \`, ç).
- Calibrate vocabulary and sentence complexity to CEFR level **${cefrLevel}** so it serves as a clear, approachable structural model (1–2 natural sentences).
- Output ONLY the PT-PT sample answer in JSON.

Return ONLY valid JSON:
{
  "sampleAnswerPt": "string"
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.5,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{ sampleAnswerPt: string }>(
    extractTextFromResponse(data)
  );
  return String(parsed.sampleAnswerPt || '').trim();
}

export interface SentenceForReviewInput {
  id: string;
  chunkId: string;
  chunkText: string;
  sentence: string;
}

/**
 * Step 3: Selective Review & Intentional Grammar Override, grounded in local /grammar-sources/
 * and the 4 canonical PT-PT web authorities with Google Search grounding.
 */
export async function reviewLearnerSentences(
  settings: AppSettings,
  items: SentenceForReviewInput[],
  cefrLevel: CefrLevel,
  customRules: CustomExtractionRule[] = [],
  grammarSources: GrammarSourceFile[] = []
): Promise<
  Array<{
    id: string;
    status: 'ok' | 'needs_clarification';
    clarificationQuestionEn?: string;
    resolutionNoteEn?: string;
  }>
> {
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);

  const batchJson = JSON.stringify(
    items.map((item) => ({
      id: item.id,
      chunk: item.chunkText,
      sentence: item.sentence,
    })),
    null,
    2
  );

  const prompt = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

TASK:
Perform a **SINGLE-BATCH SELECTIVE, SOCRATIC REVIEW** of ALL learner sentences in the JSON array below. Evaluate EVERY item independently and map each result back to its exact "id".

CRITICAL PEDAGOGICAL RULES (FOLLOW STRICTLY):
1. **Selective Error Filtering + STRICT Diacritics Enforcement:**
   - IGNORE minor stylistic imperfections, slight word-order preferences that remain natural/understandable, or optional comma choices.
   - FLAG ("needs_clarification") ONLY:
     a) Significant errors that block comprehension or noticeably distort the intended meaning, OR
     b) Violations of European Portuguese (PT-PT) norms (such as PT-BR gerunds like "estou fazendo", PT-BR vocabulary like "ônibus"/"celular"/"legal", wrong clitic placement like starting a sentence with "Me disse...", or broken verb/gender/preposition syntax that breaks clarity), OR
     c) Clear misuse of the target chunk, OR
     d) **MISSING OR INCORRECT PORTUGUESE DIACRITICS (STRICT — ALWAYS FLAG):** You MUST ALWAYS flag any missing or wrong Portuguese diacritic, especially the tilde (~, e.g., writing "nao" instead of "não", "pao" instead of "pão", "amanha", "irmao", "coracao"), acute accents (´, e.g., "cafe", "tambem", "esta" vs "está", "so", "ate"), circumflex accents (^, e.g., "voce", "portugues", "mes", "tres"), grave accent (à/às), and cedilla (ç, e.g., "almoco", "comecar"). Never dismiss missing Portuguese diacritics as minor typos — they directly change pronunciation and meaning in European Portuguese!
2. **Allow Intentional Advanced Grammar (VERY IMPORTANT):**
   - The learner's selected CEFR level (${cefrLevel}) applies ONLY to AI-generated examples and prompts — NEVER as a restriction on the learner!
   - If the learner correctly uses more advanced grammar than ${cefrLevel} (e.g., pretérito perfeito, pretérito imperfeito, future, conditional, subjunctive, complex clauses, or advanced vocabulary), DO NOT flag it as an error and DO NOT ask them to simplify it to present tense. Mark it "ok"!
3. **STRICT Socratic / Minimal-Hint Feedback (English ONLY — NEVER Reveal the Answer):**
   - When flagging a sentence ("needs_clarification"), **NEVER give away, write out, or reveal the exact corrected Portuguese word, spelling, accented form, or corrected phrase** in your feedback!
   - Instead, write ONE short, minimal Socratic hint in clean plain-text English (no Markdown symbols like ** or *) pointing out ONLY:
     • What type of error occurred (e.g., missing diacritic/tilde, verb conjugation, preposition choice, gender agreement, PT-PT ongoing-action structure, clitic placement), AND
     • Roughly where in the sentence to look.
   - End every "clarificationQuestionEn" with a brief plain-text source attribution, e.g.:
     "Check the missing Portuguese diacritic (tilde) on the first word. (Reference: Local Grammar Sources / Portal da Língua Portuguesa)"
   - FORBIDDEN (NEVER DO THIS):
     • Do NOT write: "Change 'nao' to 'não'."
     • Do NOT write: "It should be 'estou a falar' instead of 'estou falando'."
     • Do NOT include the corrected Portuguese word anywhere in "clarificationQuestionEn".
   - When a sentence passes ("ok"), include a very brief 3–8 word positive note in English (e.g. "Natural PT-PT phrasing — ready to go.").

LEARNER SENTENCES BATCH (JSON):
${batchJson}

Return ONLY valid JSON (no Markdown commentary outside JSON) matching this schema:
{
  "results": [
    {
      "id": "string (exact id from input)",
      "status": "ok" | "needs_clarification",
      "clarificationQuestionEn": "string (required if needs_clarification, omit or empty if ok)",
      "resolutionNoteEn": "string (brief note if ok)"
    }
  ]
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [...pdfParts, { text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    results: Array<{
      id: string;
      status: 'ok' | 'needs_clarification';
      clarificationQuestionEn?: string;
      resolutionNoteEn?: string;
    }>;
  }>(extractTextFromResponse(data));

  return items.map((item) => {
    const found = parsed.results?.find((r) => r.id === item.id);
    if (!found) {
      return {
        id: item.id,
        status: 'ok' as const,
        resolutionNoteEn: 'Accepted.',
      };
    }
    return {
      id: item.id,
      status: found.status === 'needs_clarification' ? 'needs_clarification' : 'ok',
      clarificationQuestionEn: found.clarificationQuestionEn
        ? stripMarkdownFormatting(found.clarificationQuestionEn)
        : undefined,
      resolutionNoteEn: found.resolutionNoteEn
        ? stripMarkdownFormatting(found.resolutionNoteEn)
        : undefined,
    };
  });
}

export interface FlaggedSentenceBatchInput {
  id: string;
  chunk: string;
  originalSentence: string;
  previousHint: string;
  learnerRevisionOrReply: string;
  priorUserAttempts: number;
}

/**
 * Step 3: Batch re-check ALL still-flagged sentences in 1 SINGLE Gemini API call
 * (attaching system prompt, PT-PT canon, and learned rules only once per batch).
 */
export async function recheckFlaggedSentencesBatch(
  settings: AppSettings,
  items: FlaggedSentenceBatchInput[],
  cefrLevel: CefrLevel,
  customRules: CustomExtractionRule[] = [],
  grammarSources: GrammarSourceFile[] = []
): Promise<
  Array<{
    id: string;
    resolved: boolean;
    updatedSentence: string;
    feedbackEn: string;
  }>
> {
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);
  const batchJson = JSON.stringify(items, null, 2);

  const prompt = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

TASK:
Re-evaluate ALL flagged European Portuguese (PT-PT) sentences in the JSON array below in ONE single batch call, mapping each result strictly back to its exact "id".

RULES:
1. Remember: CEFR level (${cefrLevel}) does NOT restrict the learner's grammar. Never reject valid past/future/subjunctive or advanced PT-PT grammar.
2. Check strictly for Portuguese diacritics (~, ´, ^, \`, ç) as well as PT-PT norms and clarity. Do NOT mark "resolved": true if a missing/wrong Portuguese diacritic (e.g., "nao" instead of "não") is still unfixed in "learnerRevisionOrReply".
3. If "learnerRevisionOrReply" is a revised PT-PT sentence that is now clear, uses proper diacritics, and is valid PT-PT (even with minor stylistic imperfections), set "resolved": true, set "updatedSentence" to that revised PT-PT sentence, and write a brief, encouraging plain-text English confirmation in "feedbackEn".
4. If the learner clarified their intended meaning in English and their sentence actually makes sense in PT-PT (with correct diacritics), set "resolved": true, keep "updatedSentence" as their PT-PT sentence, and confirm in English.
5. If an error or missing diacritic still remains:
   - If "priorUserAttempts" is 0 (their FIRST revision attempt), stay Socratic: set "resolved": false, keep "updatedSentence" as their latest PT-PT attempt, and give ONE focused minimal hint in clean plain-text English WITHOUT revealing the exact corrected word yet, ending with a brief source note like "(Reference: Local Grammar Sources / Infopédia PT-PT)".
   - If "priorUserAttempts" >= 1 (2nd+ attempt) or they explicitly asked for the correction, you may provide the natural PT-PT phrasing as "updatedSentence" and set "resolved": true with a brief plain-text English explanation plus "(Reference: ...)".
6. PLAIN TEXT ONLY in "feedbackEn" (no Markdown **, *, __, or #).

FLAGGED SENTENCES BATCH (JSON):
${batchJson}

Return ONLY valid JSON matching this schema:
{
  "results": [
    {
      "id": "string (exact id from input)",
      "resolved": boolean,
      "updatedSentence": "string (the PT-PT sentence)",
      "feedbackEn": "string (short plain-text English response)"
    }
  ]
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [...pdfParts, { text: prompt }] }],
    generationConfig: {
      temperature: 0.25,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    results: Array<{
      id: string;
      resolved: boolean;
      updatedSentence: string;
      feedbackEn: string;
    }>;
  }>(extractTextFromResponse(data));

  return items.map((item) => {
    const found = parsed.results?.find((r) => r.id === item.id);
    if (!found) {
      return {
        id: item.id,
        resolved: false,
        updatedSentence: item.learnerRevisionOrReply || item.originalSentence,
        feedbackEn: 'Could not verify this sentence in the batch. Please try again or keep your original sentence.',
      };
    }
    return {
      id: item.id,
      resolved: Boolean(found.resolved),
      updatedSentence: String(
        found.updatedSentence || item.learnerRevisionOrReply || item.originalSentence
      ).trim(),
      feedbackEn: stripMarkdownFormatting(String(found.feedbackEn || 'Updated!').trim()),
    };
  });
}

/**
 * Step 3: Process the learner's Socratic reply to a flagged sentence.
 */
export async function resolveSentenceClarification(
  settings: AppSettings,
  chunk: ExtractedChunk,
  sentence: ReviewedSentence,
  userReply: string,
  cefrLevel: CefrLevel,
  customRules: CustomExtractionRule[] = [],
  grammarSources: GrammarSourceFile[] = []
): Promise<{
  resolved: boolean;
  updatedSentence: string;
  feedbackEn: string;
}> {
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);

  const transcript = sentence.history
    .map((m) => `${m.role === 'ai' ? 'Tutor' : 'Learner'}: ${m.text}`)
    .join('\n');

  const prompt = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

TASK:
You are having a brief Socratic clarification exchange in English with a European Portuguese (PT-PT) learner.

Context:
- Target PT-PT chunk: "${chunk.chunk}" (${chunk.explanationEn})
- Learner's current sentence: "${sentence.currentText}"
- Conversation so far:
${transcript}
- Learner's new reply: "${userReply}"

RULES:
1. Remember: CEFR level (${cefrLevel}) does NOT restrict the learner's grammar. Never reject valid past/future/subjunctive or advanced PT-PT grammar.
2. Check strictly for Portuguese diacritics (~, ´, ^, \`, ç) as well as PT-PT norms and clarity. Do NOT mark "resolved": true if a missing/wrong Portuguese diacritic (e.g., "nao" instead of "não") is still unfixed in the learner's revised sentence.
3. If the learner wrote a revised PT-PT sentence that is now clear, uses proper diacritics, and is valid PT-PT (even with minor stylistic imperfections), set "resolved": true, set "updatedSentence" to their revised PT-PT sentence, and write a brief, encouraging plain-text English confirmation in "feedbackEn".
4. If the learner explained their intended meaning in English and their original sentence actually makes sense in PT-PT (with correct diacritics) for that meaning, set "resolved": true, keep "updatedSentence" as their sentence, and confirm in English.
5. If an error or missing diacritic still remains:
   - On their FIRST follow-up reply, stay Socratic: set "resolved": false, keep "updatedSentence" as their latest PT-PT attempt, and give ONE more focused minimal hint in clean plain-text English WITHOUT revealing the exact corrected word yet (unless they explicitly asked for the answer), ending with a brief plain-text source note like "(Reference: Local Grammar Sources / Infopédia PT-PT)".
   - If this is already their 2nd+ reply (or they explicitly asked for the correction), you may provide the natural PT-PT phrasing as "updatedSentence" and set "resolved": true with a brief plain-text English explanation of why it works plus "(Reference: ...)".
6. PLAIN TEXT ONLY in "feedbackEn" (no Markdown **, *, __, or #).

Return ONLY valid JSON:
{
  "resolved": boolean,
  "updatedSentence": "string (the PT-PT sentence)",
  "feedbackEn": "string (short plain-text English response)"
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [...pdfParts, { text: prompt }] }],
    generationConfig: {
      temperature: 0.25,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    resolved: boolean;
    updatedSentence: string;
    feedbackEn: string;
  }>(extractTextFromResponse(data));

  return {
    resolved: Boolean(parsed.resolved),
    updatedSentence: String(parsed.updatedSentence || sentence.currentText).trim(),
    feedbackEn: stripMarkdownFormatting(String(parsed.feedbackEn || 'Updated!').trim()),
  };
}

/**
 * Step 3: Per-sentence inline Q&A micro-chat on flagged sentences so the learner can ask
 * why a correction was requested or discuss alternative PT-PT phrasings, grounded in
 * local /grammar-sources/ and Google Search restricted to the 4 PT-PT authorities.
 */
export async function askAboutCorrection(
  settings: AppSettings,
  params: {
    chunk: ExtractedChunk;
    sentence: ReviewedSentence;
    cefrLevel: CefrLevel;
    history: ChunkChatMessage[];
    question: string;
    customRules?: CustomExtractionRule[];
    grammarSources?: GrammarSourceFile[];
  }
): Promise<string> {
  const {
    chunk,
    sentence,
    cefrLevel,
    history,
    question,
    customRules = [],
    grammarSources = [],
  } = params;
  const groundingContext = buildGroundingContext(grammarSources, customRules);
  const pdfParts = buildPdfInlineParts(grammarSources);
  const initialHint =
    sentence.history.find((m) => m.role === 'ai')?.text ||
    sentence.clarificationQuestionEn ||
    '(flagged for clarification)';

  const systemText = `
${PT_PT_SYSTEM_RULES}
${groundingContext}

ROLE & CONTEXT:
You are a concise, Socratic European Portuguese (PT-PT) tutor inside an inline micro-chat attached to a flagged learner sentence in Step 3 (Review).

FLAGGED SENTENCE CONTEXT:
- Target PT-PT Chunk: "${chunk.chunk}" (${chunk.explanationEn})
- Learner's Original Sentence: "${sentence.originalText}"
- Learner's Current Version: "${sentence.currentText}"
- Initial Socratic Hint / Feedback: "${initialHint}"
- Selected CEFR Level: ${cefrLevel} (Remember: CEFR level only guides AI examples — NEVER penalize or ask to simplify intentional advanced grammar used correctly by the learner.)

RESPONSE GUIDELINES:
1. Maintain the Socratic / Minimal-Hint rule: when explaining WHY the sentence was flagged, clearly explain the underlying European Portuguese (PT-PT) grammar rule, diacritic rule, or nuance WITHOUT immediately handing over the complete rewritten sentence — unless the learner explicitly asks for a specific comparison or asks whether a specific alternative wording works.
2. Answer concisely and clearly in English by default — OR in natural Czech if the learner writes their question in Czech.
3. Stay strictly loyal to European Portuguese (PT-PT) norms (never Brazilian Portuguese).
4. SOURCE ATTRIBUTION (REQUIRED): End your response on a new line with a brief, clean plain-text attribution stating which Priority 1 or Priority 2 source backs the rule, e.g.:
   Reference: Local Grammar Sources / PT-PT Canon
   or: Reference: Local Grammar Sources / Infopédia (PT-PT)
   or: Reference: Infopédia / Portal da Língua Portuguesa (PT-PT)
5. PLAIN TEXT ONLY (STRICT): Respond in clean plain text ONLY. NEVER use Markdown formatting symbols such as **bold**, *italics*, __underline__, # headers, backticks, or bullet asterisks (*). Use standard quotation marks ("..."), natural paragraphs, simple dashes (- ) or numbered lines, and clean line breaks instead.
`;

  const contents = [
    ...(pdfParts.length > 0
      ? [
          {
            role: 'user',
            parts: [
              ...pdfParts,
              {
                text: 'Local PT-PT grammar PDF source files attached above (Priority 1). Use them as primary authority when explaining PT-PT rules.',
              },
            ],
          },
          {
            role: 'model',
            parts: [
              {
                text: 'Understood. I will prioritize the attached local PT-PT grammar sources and verify against the four canonical PT-PT authorities.',
              },
            ],
          },
        ]
      : []),
    ...history.map((msg) => ({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: msg.text }],
    })),
    {
      role: 'user',
      parts: [{ text: question }],
    },
  ];

  const data = await callGeminiWithSearchFallback(settings, settings.textModel, {
    systemInstruction: {
      parts: [{ text: systemText }],
    },
    contents,
    generationConfig: {
      temperature: 0.3,
    },
  });

  return stripMarkdownFormatting(extractTextFromResponse(data));
}

/**
 * Step 4: Generate Clean Shadowing Guide (underlined stressed syllables + / pauses + Lisbon PT-PT IPA).
 */
export async function generateShadowingGuides(
  settings: AppSettings,
  selections: Array<{
    chunkId: string;
    sentenceId: string;
    sentence: string;
  }>
): Promise<ShadowingItem[]> {
  const inputList = selections
    .map((s, i) => `${i + 1}. chunkId="${s.chunkId}" | sentenceId="${s.sentenceId}" | sentence="${s.sentence}"`)
    .join('\n');

  const prompt = `
${PT_PT_SYSTEM_RULES}

TASK:
Create a clean, distraction-free European Portuguese (Lisbon standard PT-PT) Shadowing Guide for each of the following 3 personal sentences.

For EACH sentence, produce ONLY:
1. "markedHtml":
   - Keep the EXACT wording and standard capitalization of the original sentence (**NEVER use ALL CAPS**).
   - Mark the primary stressed syllable of each stressed content word using HTML underline tags: <u>...</u> (e.g., "Eu es<u>tou</u> a pen<u>sar</u> / em <u>ir</u> a Lis<u>bo</u>a / ama<u>nhã</u>.").
   - Mark natural thought-group pauses using " / " (spaced forward slash) where a native Lisbon speaker naturally pauses for rhythm/breath.
   - Do NOT add any extra tags other than <u> and </u>.
2. "ipa":
   - Accurate European Portuguese (Lisbon standard) narrow/phonemic IPA transcription enclosed in /.../ (e.g., "/ew ʃˈto ɐ pẽˈsaɾ | ɐ̃j ˈiɾ ɐ liʒˈboɐ | ɐmɐˈɲɐ̃/").
   - Include primary stress marks (ˈ) before stressed syllables.
   - Strictly reflect authentic European Portuguese (Lisbon) phonology (unstressed vowel reduction [ɐ, ɨ, u], coda sibilants [ʃ, ʒ], dark/velarized [ɫ], European nasal diphthongs, etc. — NEVER Brazilian pronunciation).

Do NOT include any phonetic theory, tips, or explanations.

SENTENCES:
${inputList}

Return ONLY valid JSON:
{
  "guides": [
    {
      "chunkId": "string",
      "sentenceId": "string",
      "markedHtml": "string",
      "ipa": "string"
    }
  ]
}
`;

  const data = await callGemini(settings, settings.textModel, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.15,
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseJsonResponse<{
    guides: Array<{
      chunkId: string;
      sentenceId: string;
      markedHtml: string;
      ipa: string;
    }>;
  }>(extractTextFromResponse(data));

  return selections.map((sel) => {
    const found = parsed.guides?.find((g) => g.sentenceId === sel.sentenceId || g.chunkId === sel.chunkId);
    const rawMarked = found?.markedHtml?.trim() || sel.sentence;
    return {
      chunkId: sel.chunkId,
      sentenceId: sel.sentenceId,
      plainSentence: sel.sentence,
      markedHtml: sanitizeMarkedHtml(rawMarked),
      ipa: (found?.ipa || '').trim() || '/.../',
    };
  });
}

/**
 * Step 5 (Tier 2 Audio): Synthesize ALL drill sentences in ONE SINGLE Gemini TTS API call
 * (gemini-2.5-flash-preview-tts), leaving clean ~1-second silent pauses between sentences so
 * the client audio engine can split them and insert comfortable repetition silence pauses.
 */
export async function synthesizePtPtBatchDrill(
  settings: AppSettings,
  sentences: string[],
  speedMode: AudioSpeedMode
): Promise<{ base64Data: string; mimeType: string }> {
  const paceInstruction =
    speedMode === 'slow'
      ? 'Speak slowly and clearly (around 0.85x speed) with crisp, deliberate Lisbon European Portuguese (pt-PT) pronunciation suitable for shadowing practice.'
      : 'Speak at a natural, clear conversational Lisbon European Portuguese (pt-PT) pace (1.0x–1.05x natural everyday rhythm).';

  const joinedSentences = sentences.map((s) => s.trim()).filter(Boolean).join('\n\n');

  const ttsPrompt = `Read each of the following European Portuguese sentences aloud in order as a native speaker from Lisbon, Portugal (strictly European Portuguese, pt-PT accent — NEVER Brazilian Portuguese). ${paceInstruction}

IMPORTANT AUDIO PACING RULES:
- Leave a clean, distinct 1-second silent pause between each sentence.
- Do NOT say numbers, labels, intros, transitions, or commentary — speak ONLY the exact Portuguese sentences below in order:

${joinedSentences}`;

  const data = await callGemini(settings, settings.ttsModel, {
    contents: [
      {
        role: 'user',
        parts: [{ text: ttsPrompt }],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: settings.ttsVoice || 'Kore',
          },
        },
      },
    },
  });

  const parts = data.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p.inlineData?.data);

  if (!audioPart?.inlineData?.data) {
    throw new Error(
      'Gemini TTS did not return audio data. Check your API key permissions and TTS model name in Settings.'
    );
  }

  return {
    base64Data: audioPart.inlineData.data,
    mimeType: audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
  };
}

/**
 * Step 5: Synthesize European Portuguese (PT-PT) speech via Gemini TTS (gemini-2.5-flash-preview-tts).
 */
export async function synthesizePtPtSpeech(
  settings: AppSettings,
  sentence: string,
  speedMode: AudioSpeedMode
): Promise<{ base64Data: string; mimeType: string }> {
  const paceInstruction =
    speedMode === 'slow'
      ? 'Speak slowly and clearly (around 0.85x speed) with crisp, deliberate Lisbon European Portuguese (pt-PT) pronunciation suitable for shadowing practice.'
      : 'Speak at a natural, brisk conversational Lisbon European Portuguese (pt-PT) pace (1.0x–1.1x natural everyday rhythm).';

  const ttsPrompt = `Read the following sentence aloud as a native speaker from Lisbon, Portugal (strictly European Portuguese, pt-PT accent — NEVER Brazilian Portuguese). ${paceInstruction} Output ONLY the spoken sentence itself with no introduction, no commentary, and no extra words:

${sentence}`;

  const data = await callGemini(settings, settings.ttsModel, {
    contents: [
      {
        role: 'user',
        parts: [{ text: ttsPrompt }],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: settings.ttsVoice || 'Kore',
          },
        },
      },
    },
  });

  const parts = data.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p.inlineData?.data);

  if (!audioPart?.inlineData?.data) {
    throw new Error(
      'Gemini TTS did not return audio data. Check your API key permissions and TTS model name in Settings.'
    );
  }

  return {
    base64Data: audioPart.inlineData.data,
    mimeType: audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
  };
}
