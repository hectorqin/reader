import { useCallback, useEffect, useState, type JSX } from 'react';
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

const FEATURE_LABELS: Record<string, string> = {
  summary: '章节总结',
  assist: '选区助手',
  companion_digest: '伴读章节抽取',
  companion_recap: '伴读前情提要',
  scan: '媒体扫描',
};

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function fmtTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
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
        setError(err instanceof Error ? err.message : '加载 AI 额度统计失败');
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
    <section className="ai-usage-panel" aria-label="AI 额度与用量统计">
      <div className="ai-usage-head">
        <h3>AI 额度与用量统计</h3>
        <div className="ai-usage-controls">
          <Select
            aria-label="统计周期"
            value={String(days)}
            disabled={busy}
            onChange={(event: { currentTarget: { value: string } }) => setDays(Number(event.currentTarget.value))}
          >
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
            <option value="90">近 90 天</option>
          </Select>
          <button type="button" className="button" disabled={busy} onClick={() => void refresh(days)}>
            {busy ? '刷新中…' : '刷新'}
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
            <strong>最近一次触发限额（HTTP 429）</strong>：{data.lastRateLimit.model} · {fmtTime(data.lastRateLimit.at)}
            {data.lastRateLimit.resetsAt
              ? ` · 预计重置：${fmtTime(data.lastRateLimit.resetsAt)}${rateLimitActive ? '（当前仍在冷却中）' : '（已过重置时间）'}`
              : ''}
          </p>
        </Callout>
      )}

      {data && (
        <>
          <div className="ai-usage-cards">
            <div className="ai-usage-card">
              <span className="ai-usage-label">今日用量</span>
              <strong className="ai-usage-value">{fmtTokens(data.today.totalTokens)} tokens</strong>
              <small className="ai-usage-sub">
                调用 {data.today.requests} 次 · 失败 {data.today.errorCount}
                {data.today.rateLimitedCount > 0 ? `（限额 ${data.today.rateLimitedCount}）` : ''}
              </small>
            </div>
            <div className="ai-usage-card">
              <span className="ai-usage-label">近 {data.days} 天</span>
              <strong className="ai-usage-value">{fmtTokens(data.period.totalTokens)} tokens</strong>
              <small className="ai-usage-sub">
                输入 {fmtTokens(data.period.promptTokens)} / 输出 {fmtTokens(data.period.completionTokens)} ·{' '}
                {data.period.requests} 次
              </small>
            </div>
            <div className="ai-usage-card">
              <span className="ai-usage-label">累计总量</span>
              <strong className="ai-usage-value">{fmtTokens(data.allTime.totalTokens)} tokens</strong>
              <small className="ai-usage-sub">
                累计调用 {data.allTime.requests} 次 · 限额 {data.allTime.rateLimitedCount} 次
              </small>
            </div>
          </div>

          {data.byFeature.length > 0 && (
            <div className="ai-usage-section">
              <h4>按功能分布（近 {data.days} 天）</h4>
              <div className="ai-usage-list">
                {data.byFeature.map((row) => (
                  <div className="ai-usage-row" key={row.feature}>
                    <strong>{FEATURE_LABELS[row.feature] || row.feature}</strong>
                    <span>
                      {row.requests} 次 · {fmtTokens(row.totalTokens)} tokens（入 {fmtTokens(row.promptTokens)} / 出{' '}
                      {fmtTokens(row.completionTokens)}）
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.byModel.length > 0 && (
            <div className="ai-usage-section">
              <h4>按模型分布（近 {data.days} 天）</h4>
              <div className="ai-usage-list">
                {data.byModel.map((row) => (
                  <div className="ai-usage-row" key={row.model}>
                    <strong>{row.model}</strong>
                    <span>
                      {row.requests} 次 · {fmtTokens(row.totalTokens)} tokens
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.recent.length > 0 ? (
            <details className="ai-usage-details">
              <summary>最近 {Math.min(10, data.recent.length)} 次调用明细</summary>
              <div className="ai-usage-list">
                {data.recent.slice(0, 10).map((item) => (
                  <div className="ai-usage-row" key={item.id}>
                    <span>
                      {fmtTime(item.createdAt)} · {FEATURE_LABELS[item.feature] || item.feature} · {item.model}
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
            <p className="muted">暂无 AI 调用记录。使用章节总结、选区助手或 AI 伴读后将自动开始统计。</p>
          )}
        </>
      )}
    </section>
  );
}
