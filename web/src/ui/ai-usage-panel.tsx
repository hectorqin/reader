import { useCallback, useEffect, useState, type JSX } from 'react';
import { formatApiError, formatDate, formatNumber, t, useI18n, type MessageKey } from '../shared/i18n/index.ts';
import { Callout } from './toolkit.tsx';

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

const FEATURE_LABELS: Record<string, Extract<MessageKey, `admin.aiUsage.feature.${string}`>> = {
  summary: 'admin.aiUsage.feature.summary',
  assist: 'admin.aiUsage.feature.assist',
  companion_digest: 'admin.aiUsage.feature.companion_digest',
  companion_recap: 'admin.aiUsage.feature.companion_recap',
  scan: 'admin.aiUsage.feature.scan',
};

/** The worded name of a feature the server logs, or its raw id for one this build does not know. */
function featureLabel(feature: string): string {
  const key = Object.hasOwn(FEATURE_LABELS, feature) ? FEATURE_LABELS[feature] : undefined;
  return key ? t(key) : feature;
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return formatNumber(n);
}

function fmtTime(ts: number): string {
  try {
    return formatDate(ts, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(ts);
  }
}

/**
 * Displays AI token consumption, request counts, 429 rate-limit status,
 * feature/model breakdowns, and recent call logs inside Admin Services → AI.
 */
export function AiUsagePanel({
  load,
  Select,
}: {
  load(days: number): Promise<AiUsageSummary>;
  Select: any;
}): JSX.Element {
  const { t, tParts } = useI18n();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AiUsageSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(
    async (targetDays: number) => {
      setBusy(true);
      setError('');
      try {
        setData(await load(targetDays));
      } catch (err) {
        setError(err instanceof Error ? formatApiError(err) : t('admin.aiUsage.loadFailed'));
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  useEffect(() => {
    void refresh(days);
  }, [days, refresh]);

  const rateLimitActive = Boolean(data?.lastRateLimit?.resetsAt && data.lastRateLimit.resetsAt > Date.now());

  return (
    <section className="ai-usage-panel" aria-label={t('admin.aiUsage.title')}>
      <div className="ai-usage-head">
        <h3>{t('admin.aiUsage.title')}</h3>
        <div className="ai-usage-controls">
          <Select
            aria-label={t('admin.aiUsage.period')}
            value={String(days)}
            disabled={busy}
            onChange={(event: { currentTarget: { value: string } }) => setDays(Number(event.currentTarget.value))}
          >
            {[7, 30, 90].map((count) => (
              <option key={count} value={String(count)}>
                {t('admin.aiUsage.days', { count })}
              </option>
            ))}
          </Select>
          <button type="button" className="button" disabled={busy} onClick={() => void refresh(days)}>
            {t(busy ? 'admin.aiUsage.refreshing' : 'admin.aiUsage.refresh')}
          </button>
        </div>
      </div>

      {error && (
        <Callout tone="warning">
          <p>{error}</p>
        </Callout>
      )}

      {data?.lastRateLimit && (
        <Callout tone={rateLimitActive ? 'warning' : 'info'}>
          <p>
            {tParts('admin.aiUsage.rateLimit.line', {
              title: <strong>{t('admin.aiUsage.rateLimit.title')}</strong>,
              model: data.lastRateLimit.model,
              time: fmtTime(data.lastRateLimit.at),
              reset: data.lastRateLimit.resetsAt
                ? t(rateLimitActive ? 'admin.aiUsage.rateLimit.cooling' : 'admin.aiUsage.rateLimit.passed', {
                    time: fmtTime(data.lastRateLimit.resetsAt),
                  })
                : '',
            })}
          </p>
        </Callout>
      )}

      {data && (
        <>
          <div className="ai-usage-cards">
            <div className="ai-usage-card">
              <span className="ai-usage-label">{t('admin.aiUsage.today')}</span>
              <strong className="ai-usage-value">
                {t('admin.aiUsage.tokens', { value: fmtTokens(data.today.totalTokens) })}
              </strong>
              <small className="ai-usage-sub">
                {t('admin.aiUsage.todaySub', { count: data.today.requests, errors: data.today.errorCount })}
                {data.today.rateLimitedCount > 0
                  ? t('admin.aiUsage.todayLimited', { count: data.today.rateLimitedCount })
                  : ''}
              </small>
            </div>
            <div className="ai-usage-card">
              <span className="ai-usage-label">{t('admin.aiUsage.days', { count: data.days })}</span>
              <strong className="ai-usage-value">
                {t('admin.aiUsage.tokens', { value: fmtTokens(data.period.totalTokens) })}
              </strong>
              <small className="ai-usage-sub">
                {t('admin.aiUsage.periodSub', {
                  input: fmtTokens(data.period.promptTokens),
                  output: fmtTokens(data.period.completionTokens),
                  count: data.period.requests,
                })}
              </small>
            </div>
            <div className="ai-usage-card">
              <span className="ai-usage-label">{t('admin.aiUsage.allTime')}</span>
              <strong className="ai-usage-value">
                {t('admin.aiUsage.tokens', { value: fmtTokens(data.allTime.totalTokens) })}
              </strong>
              <small className="ai-usage-sub">
                {t('admin.aiUsage.allTimeSub', {
                  requests: data.allTime.requests,
                  limited: data.allTime.rateLimitedCount,
                })}
              </small>
            </div>
          </div>

          {data.byFeature.length > 0 && (
            <div className="ai-usage-section">
              <h4>{t('admin.aiUsage.byFeature', { count: data.days })}</h4>
              <div className="ai-usage-list">
                {data.byFeature.map((row) => (
                  <div className="ai-usage-row" key={row.feature}>
                    <strong>{featureLabel(row.feature)}</strong>
                    <span>
                      {t('admin.aiUsage.featureRow', {
                        count: row.requests,
                        tokens: fmtTokens(row.totalTokens),
                        input: fmtTokens(row.promptTokens),
                        output: fmtTokens(row.completionTokens),
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.byModel.length > 0 && (
            <div className="ai-usage-section">
              <h4>{t('admin.aiUsage.byModel', { count: data.days })}</h4>
              <div className="ai-usage-list">
                {data.byModel.map((row) => (
                  <div className="ai-usage-row" key={row.model}>
                    <strong>{row.model}</strong>
                    <span>
                      {t('admin.aiUsage.modelRow', { count: row.requests, tokens: fmtTokens(row.totalTokens) })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.recent.length > 0 ? (
            <details className="ai-usage-details">
              <summary>{t('admin.aiUsage.recent', { count: Math.min(10, data.recent.length) })}</summary>
              <div className="ai-usage-list">
                {data.recent.slice(0, 10).map((item) => (
                  <div className="ai-usage-row" key={item.id}>
                    <span>
                      {fmtTime(item.createdAt)} · {featureLabel(item.feature)} · {item.model}
                    </span>
                    <span className={item.status >= 400 ? 'ai-usage-err' : undefined}>
                      {item.status >= 200 && item.status < 300
                        ? `${fmtTokens(item.totalTokens)} tok · ${(item.elapsedMs / 1000).toFixed(1)}s`
                        : `HTTP ${item.status}${item.errorCode ? ` (${item.errorCode})` : ''}`}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          ) : (
            <p className="muted">{t('admin.aiUsage.empty')}</p>
          )}
        </>
      )}
    </section>
  );
}
