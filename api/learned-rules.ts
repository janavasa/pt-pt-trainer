import type { IncomingMessage, ServerResponse } from 'node:http';

export interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

export interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (payload: unknown) => void;
}

interface LearnedRuleRow {
  id?: string | number;
  rule_summary?: string;
  bad_example?: string | null;
  good_example?: string | null;
  created_at?: string;
}

function sendJson(res: VercelLikeResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function parseJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as Record<string, unknown>;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function isConfigured(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return Boolean(trimmed) && !trimmed.startsWith('sem_vlož');
}

function getSupabaseRestConfig(): { restUrl: string; headers: Record<string, string> } | null {
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!isConfigured(supabaseUrl) || !isConfigured(key)) {
    return null;
  }

  const restUrl = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/learned_rules`;
  return {
    restUrl,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  };
}

function getQueryParam(req: VercelLikeRequest, name: string): string | null {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    return url.searchParams.get(name);
  } catch {
    return null;
  }
}

async function parseSupabaseError(resp: Response): Promise<string> {
  try {
    const data = (await resp.json()) as { message?: string; error?: string; hint?: string };
    return data.message || data.error || data.hint || `Supabase HTTP ${resp.status}`;
  } catch {
    return `Supabase HTTP ${resp.status}`;
  }
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const cfg = getSupabaseRestConfig();
  if (!cfg) {
    sendJson(res, 200, {
      ok: false,
      configured: false,
      rules: [],
      error: 'Supabase credentials are not configured.',
    });
    return;
  }

  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET') {
      let resp = await fetch(
        `${cfg.restUrl}?select=id,rule_summary,bad_example,good_example,created_at&order=created_at.desc&limit=50`,
        { method: 'GET', headers: cfg.headers }
      );

      if (!resp.ok) {
        // Fallback if table has no `created_at` column
        resp = await fetch(
          `${cfg.restUrl}?select=id,rule_summary,bad_example,good_example&order=id.desc&limit=50`,
          { method: 'GET', headers: cfg.headers }
        );
      }

      if (!resp.ok) {
        const error = await parseSupabaseError(resp);
        sendJson(res, 200, { ok: false, configured: true, rules: [], error });
        return;
      }

      const rows = (await resp.json()) as LearnedRuleRow[];
      sendJson(res, 200, {
        ok: true,
        configured: true,
        rules: Array.isArray(rows) ? rows : [],
      });
      return;
    }

    if (method === 'POST') {
      const body = await parseJsonBody(req);
      const ruleSummary = String(body.rule_summary || body.ruleText || '').trim();
      const badExample = String(body.bad_example || body.badExample || '').trim();
      const goodExample = String(body.good_example || body.goodExample || '').trim();

      if (!ruleSummary) {
        sendJson(res, 400, { ok: false, error: 'rule_summary is required.' });
        return;
      }

      const resp = await fetch(cfg.restUrl, {
        method: 'POST',
        headers: {
          ...cfg.headers,
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          rule_summary: ruleSummary,
          bad_example: badExample,
          good_example: goodExample,
        }),
      });

      if (!resp.ok) {
        const error = await parseSupabaseError(resp);
        sendJson(res, 200, { ok: false, configured: true, error });
        return;
      }

      const rows = (await resp.json()) as LearnedRuleRow[];
      const created = Array.isArray(rows) ? rows[0] : rows;
      sendJson(res, 201, {
        ok: true,
        configured: true,
        rule: created,
      });
      return;
    }

    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      const id = body.id;
      const ruleSummary = String(body.rule_summary || body.ruleText || '').trim();

      if (id === undefined || id === null || id === '' || !ruleSummary) {
        sendJson(res, 400, { ok: false, error: 'Both id and rule_summary are required.' });
        return;
      }

      const resp = await fetch(
        `${cfg.restUrl}?id=eq.${encodeURIComponent(String(id))}`,
        {
          method: 'PATCH',
          headers: {
            ...cfg.headers,
            Prefer: 'return=representation',
          },
          body: JSON.stringify({ rule_summary: ruleSummary }),
        }
      );

      if (!resp.ok) {
        const error = await parseSupabaseError(resp);
        sendJson(res, 200, { ok: false, configured: true, error });
        return;
      }

      const rows = (await resp.json()) as LearnedRuleRow[];
      const updated = Array.isArray(rows) ? rows[0] : rows;
      sendJson(res, 200, {
        ok: true,
        configured: true,
        rule: updated,
      });
      return;
    }

    if (method === 'DELETE') {
      let id: string | number | null = getQueryParam(req, 'id');
      if (!id) {
        const body = await parseJsonBody(req).catch(() => ({}));
        if (body.id !== undefined && body.id !== null && body.id !== '') {
          id = body.id as string | number;
        }
      }

      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Rule id is required to delete.' });
        return;
      }

      const resp = await fetch(
        `${cfg.restUrl}?id=eq.${encodeURIComponent(String(id))}`,
        {
          method: 'DELETE',
          headers: {
            ...cfg.headers,
            Prefer: 'return=representation',
          },
        }
      );

      if (!resp.ok) {
        const error = await parseSupabaseError(resp);
        sendJson(res, 200, { ok: false, configured: true, error });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        configured: true,
        deletedId: id,
      });
      return;
    }

    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(res, 200, {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Supabase operation failed.',
    });
  }
}
