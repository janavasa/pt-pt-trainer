import { createClient } from '@supabase/supabase-js';
import { CustomExtractionRule } from '../types';

const SUPABASE_TIMEOUT_MS = 4000;

interface LearnedRuleRow {
  id?: string | number;
  rule_summary?: string;
  bad_example?: string | null;
  good_example?: string | null;
  created_at?: string;
}

export interface SupabaseRulesSyncResponse {
  connected: boolean;
  configured: boolean;
  rules: CustomExtractionRule[];
  source: 'api' | 'client' | 'local';
  error?: string;
}

export interface SupabaseRuleMutationResult {
  ok: boolean;
  rule?: CustomExtractionRule;
  error?: string;
}

function isConfiguredValue(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sem_vlož')) return false;
  return true;
}

export function isSupabaseClientConfigured(): boolean {
  return (
    isConfiguredValue(import.meta.env.VITE_SUPABASE_URL) &&
    isConfiguredValue(import.meta.env.VITE_SUPABASE_ANON_KEY)
  );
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

function mapRowToRule(row: LearnedRuleRow, fallbackIdx = 0): CustomExtractionRule | null {
  const ruleText = formatSharedRuleText(row);
  if (!ruleText) return null;
  return {
    id: `supabase-rule-${row.id ?? fallbackIdx}`,
    dbId: row.id,
    ruleText,
    badExample: (row.bad_example || '').trim() || undefined,
    goodExample: (row.good_example || '').trim() || undefined,
    createdAt:
      typeof row.created_at === 'string' && row.created_at
        ? row.created_at
        : new Date().toISOString(),
    isShared: true,
  };
}

function createTimedSupabaseClient(timeoutMs = SUPABASE_TIMEOUT_MS) {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!isConfiguredValue(supabaseUrl) || !isConfiguredValue(supabaseAnonKey)) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  const client = createClient(supabaseUrl.trim(), supabaseAnonKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: controller.signal }),
    },
  });

  return {
    client,
    cleanup: () => window.clearTimeout(timeoutId),
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = SUPABASE_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Fetches learned rules from Supabase (preferring the server `/api/learned-rules` route
 * backed by `SUPABASE_SERVICE_ROLE_KEY`, with automatic fallback to the browser Supabase client).
 */
export async function fetchSyncedLearnedRules(
  timeoutMs = SUPABASE_TIMEOUT_MS
): Promise<SupabaseRulesSyncResponse> {
  // 1. Try server-side API route first (full read/write access via service role key)
  try {
    const resp = await fetchWithTimeout('/api/learned-rules', { method: 'GET' }, timeoutMs);
    if (resp.ok) {
      const data = (await resp.json()) as {
        ok?: boolean;
        configured?: boolean;
        rules?: LearnedRuleRow[];
        error?: string;
      };
      if (data.ok && Array.isArray(data.rules)) {
        const mapped = data.rules
          .map((row, idx) => mapRowToRule(row, idx))
          .filter((r): r is CustomExtractionRule => Boolean(r));
        return {
          connected: true,
          configured: true,
          rules: mapped,
          source: 'api',
        };
      }
      if (data.configured === false) {
        // Fall through to client check
      } else if (data.error) {
        return {
          connected: false,
          configured: true,
          rules: [],
          source: 'api',
          error: data.error,
        };
      }
    }
  } catch {
    // Fall back to direct browser client below
  }

  // 2. Fallback: direct browser Supabase client (anon key)
  const bundle = createTimedSupabaseClient(timeoutMs);
  if (!bundle) {
    return {
      connected: false,
      configured: false,
      rules: [],
      source: 'local',
      error: 'Supabase is not configured in environment variables.',
    };
  }

  try {
    const primary = await bundle.client
      .from('learned_rules')
      .select('id, rule_summary, bad_example, good_example, created_at')
      .order('created_at', { ascending: false })
      .limit(50);

    if (!primary.error && Array.isArray(primary.data)) {
      const mapped = (primary.data as LearnedRuleRow[])
        .map((row, idx) => mapRowToRule(row, idx))
        .filter((r): r is CustomExtractionRule => Boolean(r));
      return {
        connected: true,
        configured: true,
        rules: mapped,
        source: 'client',
      };
    }

    const fallback = await bundle.client
      .from('learned_rules')
      .select('id, rule_summary, bad_example, good_example')
      .order('id', { ascending: false })
      .limit(50);

    if (!fallback.error && Array.isArray(fallback.data)) {
      const mapped = (fallback.data as LearnedRuleRow[])
        .map((row, idx) => mapRowToRule(row, idx))
        .filter((r): r is CustomExtractionRule => Boolean(r));
      return {
        connected: true,
        configured: true,
        rules: mapped,
        source: 'client',
      };
    }

    return {
      connected: false,
      configured: true,
      rules: [],
      source: 'client',
      error: fallback.error?.message || primary.error?.message || 'Could not read from Supabase.',
    };
  } catch (err) {
    return {
      connected: false,
      configured: true,
      rules: [],
      source: 'client',
      error: err instanceof Error ? err.message : 'Supabase connection timed out.',
    };
  } finally {
    bundle.cleanup();
  }
}

/**
 * Inserts a new learned rule into Supabase `learned_rules` so it persists across devices/sessions.
 */
export async function createSyncedLearnedRule(params: {
  ruleText: string;
  chunkContext?: string;
  badExample?: string;
  goodExample?: string;
}): Promise<SupabaseRuleMutationResult> {
  const ruleSummary = params.chunkContext?.trim()
    ? `[${params.chunkContext.trim()}] ${params.ruleText.trim()}`
    : params.ruleText.trim();

  if (!ruleSummary) {
    return { ok: false, error: 'Rule text cannot be empty.' };
  }

  // 1. Try server-side API route
  try {
    const resp = await fetchWithTimeout('/api/learned-rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rule_summary: ruleSummary,
        bad_example: params.badExample || '',
        good_example: params.goodExample || '',
      }),
    });

    if (resp.ok) {
      const data = (await resp.json()) as {
        ok?: boolean;
        rule?: LearnedRuleRow;
        error?: string;
      };
      if (data.ok && data.rule) {
        const mapped = mapRowToRule(data.rule);
        if (mapped) return { ok: true, rule: mapped };
      }
      if (data.error) {
        return { ok: false, error: data.error };
      }
    }
  } catch {
    // Fall back to direct browser client
  }

  // 2. Fallback: direct browser Supabase client
  const bundle = createTimedSupabaseClient();
  if (!bundle) {
    return { ok: false, error: 'Supabase is not configured.' };
  }

  try {
    const inserted = await bundle.client
      .from('learned_rules')
      .insert({
        rule_summary: ruleSummary,
        bad_example: params.badExample || '',
        good_example: params.goodExample || '',
      })
      .select('id, rule_summary, bad_example, good_example, created_at')
      .single();

    if (inserted.error || !inserted.data) {
      return { ok: false, error: inserted.error?.message || 'Insert into Supabase failed.' };
    }

    const mapped = mapRowToRule(inserted.data as LearnedRuleRow);
    return mapped ? { ok: true, rule: mapped } : { ok: false, error: 'Invalid row returned.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase write failed.' };
  } finally {
    bundle.cleanup();
  }
}

/**
 * Updates an existing learned rule in Supabase `learned_rules`.
 */
export async function updateSyncedLearnedRule(
  dbId: string | number,
  ruleText: string
): Promise<SupabaseRuleMutationResult> {
  const trimmed = ruleText.trim();
  if (!trimmed) return { ok: false, error: 'Rule text cannot be empty.' };

  try {
    const resp = await fetchWithTimeout('/api/learned-rules', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: dbId, rule_summary: trimmed }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        ok?: boolean;
        rule?: LearnedRuleRow;
        error?: string;
      };
      if (data.ok && data.rule) {
        const mapped = mapRowToRule(data.rule);
        if (mapped) return { ok: true, rule: mapped };
      }
      if (data.error) return { ok: false, error: data.error };
    }
  } catch {
    // Fall back to direct browser client
  }

  const bundle = createTimedSupabaseClient();
  if (!bundle) return { ok: false, error: 'Supabase is not configured.' };

  try {
    const updated = await bundle.client
      .from('learned_rules')
      .update({ rule_summary: trimmed })
      .eq('id', dbId)
      .select('id, rule_summary, bad_example, good_example, created_at')
      .single();

    if (updated.error || !updated.data) {
      return { ok: false, error: updated.error?.message || 'Update failed.' };
    }
    const mapped = mapRowToRule(updated.data as LearnedRuleRow);
    return mapped ? { ok: true, rule: mapped } : { ok: false, error: 'Invalid row returned.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase update failed.' };
  } finally {
    bundle.cleanup();
  }
}

/**
 * Deletes a learned rule from Supabase `learned_rules` by its database primary key.
 */
export async function deleteSyncedLearnedRule(
  dbId: string | number
): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetchWithTimeout(
      `/api/learned-rules?id=${encodeURIComponent(String(dbId))}`,
      { method: 'DELETE' }
    );
    if (resp.ok) {
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (data.ok) return { ok: true };
      if (data.error) return { ok: false, error: data.error };
    }
  } catch {
    // Fall back to direct browser client
  }

  const bundle = createTimedSupabaseClient();
  if (!bundle) return { ok: false, error: 'Supabase is not configured.' };

  try {
    const deleted = await bundle.client.from('learned_rules').delete().eq('id', dbId);
    if (deleted.error) {
      return { ok: false, error: deleted.error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase delete failed.' };
  } finally {
    bundle.cleanup();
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
