const LANGUAGETOOL_ENDPOINT = 'https://api.languagetool.org/v2/check';
const DEFAULT_LT_TIMEOUT_MS = 3000;

export interface LanguageToolIssue {
  message: string;
  ruleId: string;
  categoryId: string;
  excerpt: string;
  suggestions: string[];
  offset: number;
  length: number;
}

interface RawLanguageToolMatch {
  message?: string;
  offset?: number;
  length?: number;
  replacements?: Array<{ value?: string }>;
  rule?: {
    id?: string;
    issueType?: string;
    category?: {
      id?: string;
    };
  };
}

interface RawLanguageToolResponse {
  matches?: RawLanguageToolMatch[];
}

function isIgnoredStyleMatch(match: RawLanguageToolMatch): boolean {
  const categoryId = (match.rule?.category?.id || '').toUpperCase();
  const issueType = (match.rule?.issueType || '').toLowerCase();
  const ruleId = (match.rule?.id || '').toUpperCase();

  if (categoryId === 'STYLE' || issueType === 'style') {
    return true;
  }
  if (ruleId === 'WHITESPACE_RULE') {
    return true;
  }
  return false;
}

/**
 * Checks a single European Portuguese (pt-PT) text via the free public LanguageTool API.
 * Enforces a strict 3-second timeout and silently returns [] if unreachable so UI never blocks.
 */
export async function checkTextWithLanguageTool(
  text: string,
  timeoutMs = DEFAULT_LT_TIMEOUT_MS
): Promise<LanguageToolIssue[]> {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const params = new URLSearchParams({
      text: trimmed,
      language: 'pt-PT',
    });

    const response = await fetch(LANGUAGETOOL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as RawLanguageToolResponse;
    if (!Array.isArray(data.matches)) {
      return [];
    }

    return data.matches
      .filter((m) => !isIgnoredStyleMatch(m))
      .map((m) => {
        const offset = typeof m.offset === 'number' ? m.offset : 0;
        const length = typeof m.length === 'number' ? m.length : 0;
        const suggestions = (m.replacements || [])
          .map((r) => (r.value || '').trim())
          .filter(Boolean)
          .slice(0, 4);

        return {
          message: (m.message || 'Grammar or agreement issue detected.').trim(),
          ruleId: (m.rule?.id || 'PT_GRAMMAR').trim(),
          categoryId: (m.rule?.category?.id || 'GRAMMAR').trim(),
          excerpt: trimmed.slice(offset, offset + length),
          suggestions,
          offset,
          length,
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Checks multiple PT-PT sentences in ONE single LanguageTool API request (separated by `\n\n`)
 * and maps any non-STYLE grammar/agreement issues back to each sentence's 0-based index.
 */
export async function checkSentencesBatchWithLanguageTool(
  sentences: string[],
  timeoutMs = DEFAULT_LT_TIMEOUT_MS
): Promise<Map<number, LanguageToolIssue[]>> {
  const resultMap = new Map<number, LanguageToolIssue[]>();
  if (sentences.length === 0) return resultMap;

  const ranges: Array<{ index: number; start: number; end: number; text: string }> = [];
  let combined = '';

  sentences.forEach((raw, idx) => {
    const clean = raw.trim();
    if (!clean) return;
    if (combined.length > 0) {
      combined += '\n\n';
    }
    const start = combined.length;
    combined += clean;
    const end = combined.length;
    ranges.push({ index: idx, start, end, text: clean });
  });

  if (!combined) return resultMap;

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const params = new URLSearchParams({
      text: combined,
      language: 'pt-PT',
    });

    const response = await fetch(LANGUAGETOOL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return resultMap;
    }

    const data = (await response.json()) as RawLanguageToolResponse;
    if (!Array.isArray(data.matches)) {
      return resultMap;
    }

    for (const m of data.matches) {
      if (isIgnoredStyleMatch(m)) continue;
      const offset = typeof m.offset === 'number' ? m.offset : -1;
      const length = typeof m.length === 'number' ? m.length : 0;
      if (offset < 0) continue;

      const owner = ranges.find((r) => offset >= r.start && offset < r.end);
      if (!owner) continue;

      const localOffset = offset - owner.start;
      const suggestions = (m.replacements || [])
        .map((r) => (r.value || '').trim())
        .filter(Boolean)
        .slice(0, 4);

      const issue: LanguageToolIssue = {
        message: (m.message || 'Grammar or agreement issue detected.').trim(),
        ruleId: (m.rule?.id || 'PT_GRAMMAR').trim(),
        categoryId: (m.rule?.category?.id || 'GRAMMAR').trim(),
        excerpt: owner.text.slice(localOffset, localOffset + length),
        suggestions,
        offset: localOffset,
        length,
      };

      const existing = resultMap.get(owner.index) || [];
      existing.push(issue);
      resultMap.set(owner.index, existing);
    }

    return resultMap;
  } catch {
    return resultMap;
  } finally {
    clearTimeout(timerId);
  }
}

export function formatLanguageToolIssuesForPrompt(issues: LanguageToolIssue[]): string {
  if (issues.length === 0) return 'None';
  return issues
    .map((issue, i) => {
      const sug =
        issue.suggestions.length > 0 ? ` | Suggested: ${issue.suggestions.join(', ')}` : '';
      const exc = issue.excerpt ? ` [on "${issue.excerpt}"]` : '';
      return `${i + 1}. [${issue.ruleId}]${exc}: ${issue.message}${sug}`;
    })
    .join('\n');
}
