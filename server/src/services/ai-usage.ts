import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.ts';

export type AiUsageFeature = 'summary' | 'assist' | 'companion_digest' | 'companion_recap' | 'scan';

export interface RecordAiUsageInput {
  userId: string;
  bookId?: string | null;
  feature: AiUsageFeature;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  status: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  resetsAt?: number | null;
  elapsedMs?: number;
  createdAt?: number;
}

export interface AiUsageTotals {
  requests: number;
  successCount: number;
  errorCount: number;
  rateLimitedCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiUsageSummary {
  days: number;
  scope: 'all' | 'user';
  today: AiUsageTotals;
  period: AiUsageTotals;
  allTime: AiUsageTotals;
  lastRateLimit: {
    at: number;
    model: string;
    resetsAt: number | null;
    message: string;
  } | null;
  byFeature: Array<{
    feature: string;
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  }>;
  byModel: Array<{
    model: string;
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  }>;
  daily: Array<{
    day: string;
    requests: number;
    totalTokens: number;
    errorCount: number;
  }>;
  recent: Array<{
    id: string;
    userId: string;
    bookId: string | null;
    feature: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    status: number;
    errorCode: string | null;
    elapsedMs: number;
    createdAt: number;
  }>;
}

export interface ParsedUpstreamError {
  code: string;
  message: string;
  resetsAt: number | null;
}

/**
 * Parses OpenAI-compatible error payloads (including 429 rate-limit / quota-exhausted
 * bodies carrying `resets_at` or `resets_in_seconds`) into a clean user-facing message.
 */
export function parseUpstreamAiError(status: number, rawBody: string, now = Date.now()): ParsedUpstreamError {
  let code = status === 429 ? 'AI_RATE_LIMITED' : 'AI_REQUEST_FAILED';
  let detail = '';
  let resetsAt: number | null = null;
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        type?: unknown;
        code?: unknown;
        message?: unknown;
        resets_at?: unknown;
        resets_in_seconds?: unknown;
      };
    };
    const err = parsed?.error;
    if (err && typeof err === 'object') {
      if (typeof err.type === 'string' && err.type.trim()) code = err.type.trim();
      else if (typeof err.code === 'string' && err.code.trim()) code = err.code.trim();
      if (typeof err.message === 'string' && err.message.trim()) detail = err.message.trim();
      if (typeof err.resets_at === 'number' && Number.isFinite(err.resets_at)) {
        resetsAt = err.resets_at < 1e12 ? Math.round(err.resets_at * 1000) : Math.round(err.resets_at);
      } else if (typeof err.resets_in_seconds === 'number' && Number.isFinite(err.resets_in_seconds)) {
        resetsAt = now + Math.max(0, Math.round(err.resets_in_seconds * 1000));
      }
    }
  } catch {
    // non-JSON upstream error body
  }

  if (status === 429) {
    const waitHint =
      resetsAt && resetsAt > now ? `，预计约 ${Math.max(1, Math.ceil((resetsAt - now) / 60_000))} 分钟后重置` : '';
    return {
      code,
      resetsAt,
      message: `AI 上游额度已达上限（HTTP 429${waitHint}）`,
    };
  }
  return {
    code,
    resetsAt,
    message: detail ? `AI 请求失败（HTTP ${status}：${detail.slice(0, 120)}）` : `AI 请求失败（HTTP ${status}）`,
  };
}

export function extractTokenUsage(body: unknown): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} {
  const usage = (body as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== 'object') {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }
  const promptTokens = toNonNegInt(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = toNonNegInt(usage.completion_tokens ?? usage.output_tokens);
  const totalTokens = toNonNegInt(usage.total_tokens) || promptTokens + completionTokens;
  return { promptTokens, completionTokens, totalTokens };
}

function toNonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function normalizeTotals(row?: Partial<AiUsageTotals> | null): AiUsageTotals {
  return {
    requests: Number(row?.requests ?? 0),
    successCount: Number(row?.successCount ?? 0),
    errorCount: Number(row?.errorCount ?? 0),
    rateLimitedCount: Number(row?.rateLimitedCount ?? 0),
    promptTokens: Number(row?.promptTokens ?? 0),
    completionTokens: Number(row?.completionTokens ?? 0),
    totalTokens: Number(row?.totalTokens ?? 0),
  };
}

/**
 * Records every upstream AI call (tokens, latency, HTTP status, 429 reset windows)
 * and aggregates quota/usage statistics for admins and readers.
 */
export class AiUsageService {
  constructor(private readonly db: Pick<Db, 'get' | 'all' | 'run'>) {
    db.run(`
      CREATE TABLE IF NOT EXISTS ai_usage_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        book_id TEXT,
        feature TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        status INTEGER NOT NULL DEFAULT 200,
        error_code TEXT,
        error_message TEXT,
        resets_at INTEGER,
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )
    `);
    db.run('CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_logs(created_at DESC)');
    db.run('CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage_logs(user_id, created_at DESC)');
  }

  record(input: RecordAiUsageInput): void {
    const prompt = Math.max(0, Math.trunc(input.promptTokens ?? 0));
    const completion = Math.max(0, Math.trunc(input.completionTokens ?? 0));
    const total = Math.max(0, Math.trunc(input.totalTokens ?? prompt + completion));
    this.db.run(
      `INSERT INTO ai_usage_logs
       (id, user_id, book_id, feature, model, prompt_tokens, completion_tokens, total_tokens, status, error_code, error_message, resets_at, elapsed_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      input.userId,
      input.bookId ?? null,
      input.feature,
      input.model,
      prompt,
      completion,
      total,
      input.status,
      input.errorCode ?? null,
      input.errorMessage ?? null,
      input.resetsAt ?? null,
      Math.max(0, Math.trunc(input.elapsedMs ?? 0)),
      input.createdAt ?? Date.now(),
    );
  }

  summary(options: { userId?: string; days?: number } = {}): AiUsageSummary {
    const days = Math.min(365, Math.max(1, Math.trunc(options.days ?? 30)));
    const now = Date.now();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const todayStart = startOfToday.getTime();
    const periodStart = now - days * 86_400_000;

    const userFilter = options.userId ? ' AND user_id = ?' : '';
    const userParams = options.userId ? [options.userId] : [];

    const totalsSql = (sinceClause: string) => `
      SELECT
        COUNT(*) AS requests,
        SUM(CASE WHEN status >= 200 AND status < 300 THEN 1 ELSE 0 END) AS successCount,
        SUM(CASE WHEN status < 200 OR status >= 300 THEN 1 ELSE 0 END) AS errorCount,
        SUM(CASE WHEN status = 429 THEN 1 ELSE 0 END) AS rateLimitedCount,
        COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
        COALESCE(SUM(completion_tokens), 0) AS completionTokens,
        COALESCE(SUM(total_tokens), 0) AS totalTokens
      FROM ai_usage_logs
      WHERE ${sinceClause}${userFilter}
    `;

    const today = normalizeTotals(this.db.get<AiUsageTotals>(totalsSql('created_at >= ?'), todayStart, ...userParams));
    const period = normalizeTotals(
      this.db.get<AiUsageTotals>(totalsSql('created_at >= ?'), periodStart, ...userParams),
    );
    const allTime = normalizeTotals(this.db.get<AiUsageTotals>(totalsSql('1 = 1'), ...userParams));

    const last429 = this.db.get<{
      created_at: number;
      model: string;
      resets_at: number | null;
      error_message: string | null;
    }>(
      `SELECT created_at, model, resets_at, error_message
       FROM ai_usage_logs
       WHERE status = 429${userFilter}
       ORDER BY created_at DESC
       LIMIT 1`,
      ...userParams,
    );

    const byFeature = this.db
      .all<{
        feature: string;
        requests: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      }>(
        `SELECT
           feature,
           COUNT(*) AS requests,
           COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
           COALESCE(SUM(completion_tokens), 0) AS completionTokens,
           COALESCE(SUM(total_tokens), 0) AS totalTokens
         FROM ai_usage_logs
         WHERE created_at >= ?${userFilter}
         GROUP BY feature
         ORDER BY totalTokens DESC, requests DESC`,
        periodStart,
        ...userParams,
      )
      .map((r) => ({
        feature: r.feature,
        requests: Number(r.requests),
        promptTokens: Number(r.promptTokens),
        completionTokens: Number(r.completionTokens),
        totalTokens: Number(r.totalTokens),
      }));

    const byModel = this.db
      .all<{
        model: string;
        requests: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      }>(
        `SELECT
           model,
           COUNT(*) AS requests,
           COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
           COALESCE(SUM(completion_tokens), 0) AS completionTokens,
           COALESCE(SUM(total_tokens), 0) AS totalTokens
         FROM ai_usage_logs
         WHERE created_at >= ?${userFilter}
         GROUP BY model
         ORDER BY totalTokens DESC, requests DESC`,
        periodStart,
        ...userParams,
      )
      .map((r) => ({
        model: r.model,
        requests: Number(r.requests),
        promptTokens: Number(r.promptTokens),
        completionTokens: Number(r.completionTokens),
        totalTokens: Number(r.totalTokens),
      }));

    const daily = this.db
      .all<{ day: string; requests: number; totalTokens: number; errorCount: number }>(
        `SELECT
           strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', 'localtime') AS day,
           COUNT(*) AS requests,
           COALESCE(SUM(total_tokens), 0) AS totalTokens,
           SUM(CASE WHEN status < 200 OR status >= 300 THEN 1 ELSE 0 END) AS errorCount
         FROM ai_usage_logs
         WHERE created_at >= ?${userFilter}
         GROUP BY day
         ORDER BY day DESC
         LIMIT 30`,
        periodStart,
        ...userParams,
      )
      .map((r) => ({
        day: r.day,
        requests: Number(r.requests),
        totalTokens: Number(r.totalTokens),
        errorCount: Number(r.errorCount),
      }));

    const recent = this.db
      .all<{
        id: string;
        user_id: string;
        book_id: string | null;
        feature: string;
        model: string;
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
        status: number;
        error_code: string | null;
        elapsed_ms: number;
        created_at: number;
      }>(
        `SELECT id, user_id, book_id, feature, model, prompt_tokens, completion_tokens, total_tokens, status, error_code, elapsed_ms, created_at
         FROM ai_usage_logs
         WHERE 1 = 1${userFilter}
         ORDER BY created_at DESC
         LIMIT 20`,
        ...userParams,
      )
      .map((r) => ({
        id: r.id,
        userId: r.user_id,
        bookId: r.book_id,
        feature: r.feature,
        model: r.model,
        promptTokens: Number(r.prompt_tokens),
        completionTokens: Number(r.completion_tokens),
        totalTokens: Number(r.total_tokens),
        status: Number(r.status),
        errorCode: r.error_code,
        elapsedMs: Number(r.elapsed_ms),
        createdAt: Number(r.created_at),
      }));

    return {
      days,
      scope: options.userId ? 'user' : 'all',
      today,
      period,
      allTime,
      lastRateLimit: last429
        ? {
            at: Number(last429.created_at),
            model: last429.model,
            resetsAt: last429.resets_at !== null ? Number(last429.resets_at) : null,
            message: last429.error_message || 'AI 上游额度已达上限（HTTP 429）',
          }
        : null,
      byFeature,
      byModel,
      daily,
      recent,
    };
  }
}
