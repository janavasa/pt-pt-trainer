import { createClient } from '@supabase/supabase-js';
import { CustomExtractionRule } from '../types';

const SUPABASE_READ_TIMEOUT_MS = 2500;

interface LearnedRuleRow {
  id?: string | number;
  rule_summary?: string;
  bad_example?: string;
  good_example?: string;
  created_at?: string;
}

function isConfiguredValue(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sem_vlož')) return false;
  return true;
}

function formatSharedRuleText(row: LearnedRuleRow): string {
  const summary = (row.rule_summary || '').trim();
  const bad = (row.bad_example || '').trim();
  const good = (row.good_example || '').trim();

  if (!summary) return '';
  if (bad && good && !summary.includes(bad)) {
    return `${summary} (Avoid: "${bad}" → Use: "${good}")`;
  }
  return summary;
}

/**
 * Fetches the 15 most recent verified PT-PT learned rules from Supabase `learned_rules`
 * using ONLY public browser env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
 * Enforces a strict 2.5-second timeout so a paused/sleeping free-tier Supabase project
 * or missing env config never freezes or throws in the UI.
 */
export async function fetchSharedLearnedRules(
  timeoutMs = SUPABASE_READ_TIMEOUT_MS
): Promise<CustomExtractionRule[]> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!isConfiguredValue(supabaseUrl) || !isConfiguredValue(supabaseAnonKey)) {
    return [];
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  const timedFetch: typeof fetch = (input, init) => {
    return fetch(input, {
      ...init,
      signal: controller.signal,
    });
  };

  try {
    const supabase = createClient(supabaseUrl.trim(), supabaseAnonKey.trim(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: timedFetch,
      },
    });

    const queryPromise = (async (): Promise<LearnedRuleRow[]> => {
      const primary = await supabase
        .from('learned_rules')
        .select('id, rule_summary, bad_example, good_example, created_at')
        .order('created_at', { ascending: false })
        .limit(15);

      if (!primary.error && Array.isArray(primary.data)) {
        return primary.data as LearnedRuleRow[];
      }

      // Fallback if table was created without `created_at` column
      const fallback = await supabase
        .from('learned_rules')
        .select('id, rule_summary, bad_example, good_example')
        .order('id', { ascending: false })
        .limit(15);

      if (!fallback.error && Array.isArray(fallback.data)) {
        return fallback.data as LearnedRuleRow[];
      }

      return [];
    })();

    const hardTimeoutPromise = new Promise<LearnedRuleRow[]>((resolve) => {
      window.setTimeout(() => resolve([]), timeoutMs);
    });

    const rows = await Promise.race([queryPromise, hardTimeoutPromise]);

    return rows
      .map((row, index): CustomExtractionRule | null => {
        const ruleText = formatSharedRuleText(row);
        if (!ruleText) return null;
        return {
          id: `shared-rule-${row.id ?? index}`,
          ruleText,
          createdAt:
            typeof row.created_at === 'string' && row.created_at
              ? row.created_at
              : new Date().toISOString(),
          isShared: true,
        };
      })
      .filter((r): r is CustomExtractionRule => Boolean(r));
  } catch {
    return [];
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export interface ReportMistakeApiPayload {
  originalSentence: string;
  correctedSentence: string;
  proposedRule: string;
  chunkText?: string;
  geminiApiKey?: string;
  textModel?: string;
}

export interface ReportMistakeApiResponse {
  ok: boolean;
  isValidCorrection?: boolean;
  savedToSharedDb?: boolean;
  ruleSummary?: string;
  reason?: string;
}

/**
 * Sends a reported & repaired sentence pair to `/api/report-mistake` so the server
 * can independently verify it via LanguageTool + Gemini and write objective rules
 * to Supabase using the server-only `SUPABASE_SERVICE_ROLE_KEY`.
 */
export async function submitMistakeForSharedVerification(
  payload: ReportMistakeApiPayload
): Promise<ReportMistakeApiResponse> {
  try {
    const response = await fetch('/api/report-mistake', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return { ok: false, savedToSharedDb: false };
    }

    return (await response.json()) as ReportMistakeApiResponse;
  } catch {
    return { ok: false, savedToSharedDb: false };
  }
}
