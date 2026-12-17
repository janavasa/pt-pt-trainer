import type { IncomingMessage, ServerResponse } from 'node:http';

const LANGUAGETOOL_ENDPOINT = 'https://api.languagetool.org/v2/check';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

export interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (payload: unknown) => void;
}

interface ReportMistakeBody {
  originalSentence?: string;
  correctedSentence?: string;
  proposedRule?: string;
  chunkText?: string;
  geminiApiKey?: string;
  textModel?: string;
}

interface LtMatch {
  message?: string;
  offset?: number;
  length?: number;
  replacements?: Array<{ value?: string }>;
  rule?: {
    id?: string;
    issueType?: string;
    category?: { id?: string };
  };
}

function sendJson(res: VercelLikeResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function parseRequestBody(req: VercelLikeRequest): Promise<ReportMistakeBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as ReportMistakeBody;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as ReportMistakeBody;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as ReportMistakeBody;
}

async function checkPtPtLanguageTool(text: string, timeoutMs = 3000): Promise<string[]> {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const params = new URLSearchParams({
      text: trimmed,
      language: 'pt-PT',
    });

    const resp = await fetch(LANGUAGETOOL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params.toString(),
      signal: controller.signal,
    });

    if (!resp.ok) return [];
    const data = (await resp.json()) as { matches?: LtMatch[] };
    if (!Array.isArray(data.matches)) return [];

    return data.matches
      .filter((m) => {
        const cat = (m.rule?.category?.id || '').toUpperCase();
        const issueType = (m.rule?.issueType || '').toLowerCase();
        const ruleId = (m.rule?.id || '').toUpperCase();
        return cat !== 'STYLE' && issueType !== 'style' && ruleId !== 'WHITESPACE_RULE';
      })
      .map((m) => {
        const off = typeof m.offset === 'number' ? m.offset : 0;
        const len = typeof m.length === 'number' ? m.length : 0;
        const excerpt = trimmed.slice(off, off + len);
        const sug = (m.replacements || [])
          .map((r) => (r.value || '').trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(', ');
        return `[${m.rule?.id || 'GRAMMAR'}] on "${excerpt}": ${m.message || ''}${
          sug ? ` (suggestions: ${sug})` : ''
        }`;
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function verifyCorrectionWithGemini(params: {
  apiKey: string;
  model: string;
  originalSentence: string;
  correctedSentence: string;
  proposedRule: string;
  chunkText: string;
  ltOriginalIssues: string[];
  ltCorrectedIssues: string[];
}): Promise<{ isValidCorrection: boolean; ruleSummary: string; reason: string }> {
  const {
    apiKey,
    model,
    originalSentence,
    correctedSentence,
    proposedRule,
    chunkText,
    ltOriginalIssues,
    ltCorrectedIssues,
  } = params;

  const prompt = `
You are an objective European Portuguese (PT-PT, Lisbon standard) linguistic arbiter gating writes to a shared database of grammar generation rules.

Evaluate whether "originalSentence" genuinely contained an OBJECTIVE European Portuguese (PT-PT) grammatical, agreement, clitic-placement, preposition, diacritic, or Brazilian-Portuguese (PT-BR) error that "correctedSentence" accurately fixes.

INPUTS:
- Target PT-PT Chunk: "${chunkText || '(general PT-PT)'}"
- Original Sentence (bad_example): "${originalSentence}"
- Corrected Sentence (good_example): "${correctedSentence}"
- Proposed Rule: "${proposedRule}"
- LanguageTool (pt-PT) issues on Original Sentence:
${ltOriginalIssues.length > 0 ? ltOriginalIssues.join('\n') : 'None reported by LanguageTool'}
- LanguageTool (pt-PT) issues on Corrected Sentence:
${ltCorrectedIssues.length > 0 ? ltCorrectedIssues.join('\n') : 'None reported by LanguageTool'}

STRICT VERIFICATION CRITERIA:
1. Set "isValidCorrection": true ONLY IF:
   a) "originalSentence" genuinely had an objective error in standard European Portuguese (PT-PT) — such as mixing "tu" verb forms with 3rd-person possessives/pronouns ("seu/sua/você/lhe"), wrong verb conjugation, gender/number agreement error, PT-BR gerund ("estou falando" instead of "estou a falar"), PT-BR vocabulary, wrong PT-PT clitic placement (ênclise vs. próclise), wrong verb preposition, or missing/incorrect Portuguese diacritic; AND
   b) "correctedSentence" is 100% grammatically accurate, natural European Portuguese (PT-PT) with proper diacritics and no remaining grammar errors.
2. Set "isValidCorrection": false IF:
   - "originalSentence" was ALREADY grammatically correct and natural European Portuguese (PT-PT) and the change is merely a subjective stylistic paraphrase, OR
   - "correctedSentence" introduces a grammatical/diacritic error or Brazilianism.
3. If "isValidCorrection" is true, write "rule_summary": one concise, generalizable, crystal-clear rule in English (max 180 characters, no Markdown) teaching an AI generator how to avoid this exact PT-PT mistake in future sentences.

Return ONLY valid JSON:
{
  "isValidCorrection": boolean,
  "rule_summary": "string",
  "reason": "string"
}
`.trim();

  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });

    const data = (await resp.json().catch(() => ({}))) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };

    if (!resp.ok) {
      return {
        isValidCorrection: false,
        ruleSummary: '',
        reason: `Gemini verification HTTP ${resp.status}`,
      };
    }

    const rawText = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();

    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const jsonCandidate = fenced ? fenced[1].trim() : rawText;
    const parsed = JSON.parse(jsonCandidate) as {
      isValidCorrection?: boolean;
      rule_summary?: string;
      reason?: string;
    };

    return {
      isValidCorrection: Boolean(parsed.isValidCorrection),
      ruleSummary: String(parsed.rule_summary || proposedRule || '').trim(),
      reason: String(parsed.reason || '').trim(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  let body: ReportMistakeBody;
  try {
    body = await parseRequestBody(req);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Invalid JSON request body.' });
    return;
  }

  const originalSentence = (body.originalSentence || '').trim();
  const correctedSentence = (body.correctedSentence || '').trim();
  const proposedRule = (body.proposedRule || '').trim();
  const chunkText = (body.chunkText || '').trim();

  if (!originalSentence || !correctedSentence) {
    sendJson(res, 400, {
      ok: false,
      error: 'Both originalSentence and correctedSentence are required.',
    });
    return;
  }

  if (originalSentence === correctedSentence) {
    sendJson(res, 200, {
      ok: true,
      isValidCorrection: false,
      savedToSharedDb: false,
      reason: 'Original and corrected sentences are identical.',
    });
    return;
  }

  const supabaseUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (
    !supabaseUrl ||
    !serviceRoleKey ||
    supabaseUrl.startsWith('sem_vlož') ||
    serviceRoleKey.startsWith('sem_vlož')
  ) {
    sendJson(res, 200, {
      ok: true,
      savedToSharedDb: false,
      reason: 'Supabase server credentials are not configured.',
    });
    return;
  }

  const geminiApiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    body.geminiApiKey ||
    ''
  ).trim();

  if (!geminiApiKey) {
    sendJson(res, 200, {
      ok: true,
      savedToSharedDb: false,
      reason: 'No Gemini API key available for server-side verification.',
    });
    return;
  }

  const textModel = (body.textModel || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite';

  try {
    const [ltOriginalIssues, ltCorrectedIssues] = await Promise.all([
      checkPtPtLanguageTool(originalSentence, 3000),
      checkPtPtLanguageTool(correctedSentence, 3000),
    ]);

    const verdict = await verifyCorrectionWithGemini({
      apiKey: geminiApiKey,
      model: textModel,
      originalSentence,
      correctedSentence,
      proposedRule,
      chunkText,
      ltOriginalIssues,
      ltCorrectedIssues,
    });

    if (!verdict.isValidCorrection || !verdict.ruleSummary) {
      sendJson(res, 200, {
        ok: true,
        isValidCorrection: false,
        savedToSharedDb: false,
        reason: verdict.reason || 'Correction did not pass objective PT-PT verification.',
      });
      return;
    }

    const restUrl = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/learned_rules`;
    const insertResp = await fetch(restUrl, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        rule_summary: verdict.ruleSummary,
        bad_example: originalSentence,
        good_example: correctedSentence,
      }),
    });

    if (!insertResp.ok) {
      const errBody = (await insertResp.json().catch(() => ({}))) as { message?: string };
      sendJson(res, 200, {
        ok: false,
        isValidCorrection: true,
        savedToSharedDb: false,
        reason: errBody.message || `Supabase insert HTTP ${insertResp.status}`,
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      isValidCorrection: true,
      savedToSharedDb: true,
      ruleSummary: verdict.ruleSummary,
    });
  } catch (err) {
    sendJson(res, 200, {
      ok: false,
      savedToSharedDb: false,
      reason: err instanceof Error ? err.message : 'Verification failed.',
    });
  }
}
