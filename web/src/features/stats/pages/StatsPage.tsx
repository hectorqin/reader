import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { useMediaEnabled } from '../../../shared/stores/features.ts';
import { MediaPageFrame } from '../../media/components/MediaPageFrame.tsx';
import { IconButton, Segmented } from '../../../ui/toolkit.tsx';
import { Icon } from '../../../ui/icon.tsx';
import type { TimeStatsGroup, TimeStatsQuery } from '../../../api/client.ts';
import {
  HEAT_STEPS,
  STAT_KINDS,
  buildPeriods,
  formatDuration,
  heatSummary,
  heatWeeks,
  heatmapRange,
  mergeSeries,
  mergeWorks,
  periodRange,
  shiftAnchor,
  statsTz,
  weekdayName,
  type StatKind,
} from '../stats-model.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import '../styles/stats.css';

const GROUPS: TimeStatsGroup[] = ['day', 'month', 'year'];

/**
 * 时长统计: reading, watching and listening time per day, month or year, and per work.
 *
 * Everything the reader chooses lives in the URL (group, the period shown, the bar
 * picked, the kind filter), so back from a work returns to the same view. The two
 * halves are fetched separately: reading time from reader.db, media time from the
 * media service, which may still be starting — then the page says so and shows the
 * reading half rather than nothing.
 */
export function StatsPage() {
  const { t, locale } = useI18n();
  const runtime = useRuntime();
  const enabled = useMediaEnabled();
  const kinds = STAT_KINDS.filter((item) => enabled || item.kind === 'reading');
  const user = useAuthStore((state) => state.verifiedUser ?? state.session?.user ?? null);
  const [params, setParams] = useSearchParams();
  const group = (['day', 'month', 'year'].includes(params.get('g') ?? '') ? params.get('g') : 'day') as TimeStatsGroup;
  const anchor = params.get('at') ?? '';
  const selected = params.get('sel') ?? '';
  const kind = (kinds.some((item) => item.kind === params.get('kind')) ? params.get('kind') : '') as StatKind | '';
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const tz = statsTz();
  const range = periodRange(group, anchor);
  const chartQuery: TimeStatsQuery = { from: range.from, to: range.to, tz, group };
  const periods = useMemo(() => buildPeriods(group, range), [group, range.from, range.to, locale]);
  const pick = periods.find((period) => period.key === selected);
  // The works list answers for the bar picked, or for the whole range shown.
  const worksQuery: TimeStatsQuery = pick ? { from: pick.from, to: pick.to, tz, group } : chartQuery;

  const reading = useQuery({
    queryKey: ['stats', 'reading', chartQuery],
    queryFn: ({ signal }) => runtime.api.readingStats(chartQuery, { signal }),
  });
  const media = useQuery({
    queryKey: ['stats', 'media', chartQuery],
    queryFn: ({ signal }) => runtime.mediaApi.timeStats(chartQuery, signal),
    enabled,
    retry: false,
  });
  const readingWorks = useQuery({
    queryKey: ['stats', 'reading', worksQuery],
    queryFn: ({ signal }) => runtime.api.readingStats(worksQuery, { signal }),
    enabled: !!pick,
  });
  const mediaWorks = useQuery({
    queryKey: ['stats', 'media', worksQuery],
    queryFn: ({ signal }) => runtime.mediaApi.timeStats(worksQuery, signal),
    enabled: enabled && !!pick,
    retry: false,
  });

  const series = mergeSeries(periods, reading.data, enabled ? media.data : undefined);
  const works = mergeWorks(
    pick ? readingWorks.data : reading.data,
    enabled ? (pick ? mediaWorks.data : media.data) : undefined,
  ).filter((work) => !kind || work.kind === kind);
  const totals = Object.fromEntries(
    STAT_KINDS.map((item) => [item.kind, series.reduce((sum, point) => sum + point.byKind[item.kind], 0)]),
  ) as Record<StatKind, number>;
  const shown = (point: { byKind: Record<StatKind, number> }) =>
    kind ? point.byKind[kind] : STAT_KINDS.reduce((sum, item) => sum + point.byKind[item.kind], 0);
  const max = Math.max(1, ...series.map(shown));
  const grand = kind ? totals[kind] : STAT_KINDS.reduce((sum, item) => sum + totals[item.kind], 0);
  const [hover, setHover] = useState('');
  const focus = series.find((point) => point.key === (hover || selected));

  return (
    <MediaPageFrame
      className="media-secondary-page stats-page"
      title={t('nav.title.stats')}
      backTo="/me"
      backLabel={t('settings.backToMe')}
    >
      <div className="stats-controls">
        <Segmented
          label={t('stats.group.label')}
          options={GROUPS.map((value) => ({ value, label: t(`stats.group.${value}`) }))}
          value={group}
          onChange={(value) => set({ g: value === 'day' ? '' : value, at: '', sel: '' })}
        />
        {group !== 'year' && (
          <div className="stats-nav">
            <IconButton
              icon="chevron-left"
              label={t('stats.previous')}
              onClick={() => set({ at: shiftAnchor(group, range.anchor, -1), sel: '' })}
            />
            <strong>{range.label}</strong>
            <IconButton
              icon="chevron-right"
              label={t('stats.next')}
              disabled={range.to > Date.now()}
              onClick={() => set({ at: shiftAnchor(group, range.anchor, 1), sel: '' })}
            />
          </div>
        )}
      </div>
      <div className="stats-kinds" role="group" aria-label={t('stats.kinds')}>
        <button type="button" aria-pressed={!kind} onClick={() => set({ kind: '' })}>
          <span>{t('stats.all')}</span>
          <strong>{formatDuration(STAT_KINDS.reduce((sum, item) => sum + totals[item.kind], 0))}</strong>
        </button>
        {kinds.map((item) => (
          <button
            type="button"
            key={item.kind}
            aria-pressed={kind === item.kind}
            onClick={() => set({ kind: kind === item.kind ? '' : item.kind })}
          >
            <span>
              <i className="stats-swatch" data-kind={item.kind} aria-hidden="true" />
              {item.label}
            </span>
            <strong>{formatDuration(totals[item.kind])}</strong>
          </button>
        ))}
      </div>
      {enabled && media.error && (
        <p className="stats-note" role="status">
          {isStarting(media.error) ? t('stats.mediaStarting') : t('stats.mediaUnavailable')}
        </p>
      )}
      {reading.error && (
        <p className="stats-note" role="alert">
          {t('stats.readingFailed')}
          <button type="button" className="button" onClick={() => void reading.refetch()}>
            {t('common.action.retry')}
          </button>
        </p>
      )}

      <section className="stats-chart" aria-label={t('stats.chart', { range: range.label })}>
        <div className="stats-readout" aria-live="polite">
          {focus ? (
            <>
              <small>{focus.label}</small>
              <strong>{formatDuration(shown(focus))}</strong>
              {!kind && (
                <span>
                  {STAT_KINDS.filter((item) => focus.byKind[item.kind] > 0)
                    .map((item) => `${item.label} ${formatDuration(focus.byKind[item.kind])}`)
                    .join(' · ') || t('stats.noRecord')}
                </span>
              )}
            </>
          ) : (
            <>
              <small>{t('stats.rangeTotal', { range: range.label })}</small>
              <strong>{formatDuration(grand)}</strong>
              <span>{reading.isPending ? t('stats.loading') : t('stats.pickBar')}</span>
            </>
          )}
        </div>
        <div className="stats-bars" data-group={group} onPointerLeave={() => setHover('')}>
          {series.map((point) => {
            const value = shown(point);
            return (
              <button
                type="button"
                key={point.key}
                className="stats-bar"
                aria-pressed={point.key === selected}
                aria-label={`${point.label} ${formatDuration(value)}`}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') setHover(point.key);
                }}
                onClick={() => set({ sel: point.key === selected ? '' : point.key })}
              >
                <span className="stats-stack" style={{ height: `${(value / max) * 100}%` }}>
                  {(kind ? [kind] : STAT_KINDS.map((item) => item.kind))
                    .filter((id) => point.byKind[id] > 0)
                    .map((id) => (
                      <span key={id} className="stats-segment" data-kind={id} style={{ flexGrow: point.byKind[id] }} />
                    ))}
                </span>
                <small>{point.tick}</small>
              </button>
            );
          })}
        </div>
        <details className="stats-table">
          <summary>{t('stats.table')}</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">{t(`stats.column.${group}`)}</th>
                {kinds.map((item) => (
                  <th scope="col" key={item.kind}>
                    {item.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {series
                .filter((point) => shown(point) > 0)
                .map((point) => (
                  <tr key={point.key}>
                    <th scope="row">{point.label}</th>
                    {kinds.map((item) => (
                      <td key={item.kind}>{point.byKind[item.kind] ? formatDuration(point.byKind[item.kind]) : '—'}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </details>
      </section>

      <ReadingCalendar kind={kind} onPick={(key) => set({ g: '', at: key.slice(0, 7), sel: key })} />

      <section className="stats-works" aria-label={t('stats.works')}>
        <h2>
          {t('stats.worksIn', { period: pick ? pick.label : range.label })}
          {pick && (
            <button type="button" className="stats-clear" onClick={() => set({ sel: '' })}>
              {t('stats.wholeRange')}
            </button>
          )}
        </h2>
        {works.length === 0 && !reading.isPending && <p className="stats-empty">{t('stats.empty')}</p>}
        <ol>
          {works.map((work) => {
            const meta = STAT_KINDS.find((item) => item.kind === work.kind)!;
            const to =
              work.kind === 'reading'
                ? `/book/${encodeURIComponent(work.id)}`
                : `/media/${work.kind}/items/${encodeURIComponent(work.id)}`;
            return (
              <li key={`${work.kind}:${work.id}`}>
                <Link to={to} state={{ returnTo: `/me/stats?${params.toString()}` }}>
                  <span className="stats-work-icon" data-kind={work.kind} aria-hidden="true">
                    <Icon name={meta.icon} size={16} />
                  </span>
                  <span className="stats-work-text">
                    <strong>{work.title}</strong>
                    <small>
                      {meta.label}
                      {work.subtitle ? ` · ${work.subtitle}` : ''}
                    </small>
                  </span>
                  <span className="stats-work-time">{formatDuration(work.seconds)}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>
      {user?.role === 'admin' && <AdminOverview query={chartQuery} label={range.label} />}
    </MediaPageFrame>
  );
}

/**
 * 阅读日历: the last 53 weeks, one square per day, darker for more time. It follows
 * the kind filter above it (阅读 alone, or everything), and a day opens the chart on
 * that day's month with the day picked, so its works are listed below.
 */
function ReadingCalendar({ kind, onPick }: { kind: StatKind | ''; onPick(key: string): void }) {
  const { t, locale } = useI18n();
  const runtime = useRuntime();
  const enabled = useMediaEnabled();
  const now = new Date();
  const range = heatmapRange(now);
  const query: TimeStatsQuery = { from: range.from, to: range.to, tz: statsTz(), group: 'day' };
  const reading = useQuery({
    queryKey: ['stats', 'reading', query],
    queryFn: ({ signal }) => runtime.api.readingStats(query, { signal }),
  });
  const media = useQuery({
    queryKey: ['stats', 'media', query],
    queryFn: ({ signal }) => runtime.mediaApi.timeStats(query, signal),
    enabled,
    retry: false,
  });
  const periods = useMemo(() => buildPeriods('day', range), [range.from, range.to, locale]);
  const points = mergeSeries(periods, reading.data, enabled ? media.data : undefined).map((point) => ({
    ...point,
    seconds: kind ? point.byKind[kind] : STAT_KINDS.reduce((sum, item) => sum + point.byKind[item.kind], 0),
  }));
  const weeks = heatWeeks(points, now);
  const summary = heatSummary(points, now);
  const what = kind ? STAT_KINDS.find((item) => item.kind === kind)!.label : t('stats.calendar.all');
  const scroller = useRef<HTMLDivElement>(null);
  // The weeks that matter are the recent ones: on a narrow screen, start at the right.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [reading.isPending]);
  return (
    <section className="stats-calendar" aria-label={t('stats.calendar.title')} data-kind={kind || 'all'}>
      <h2>
        {kind && kind !== 'reading' ? t('stats.calendar.kindTitle', { kind: what }) : t('stats.calendar.title')}
        <small>{t('stats.range.pastYear')}</small>
      </h2>
      <p className="stats-calendar-summary" aria-live="polite">
        {reading.isPending
          ? t('stats.loading')
          : summary.days
            ? [
                t('stats.calendar.days', { count: summary.days }),
                t('stats.calendar.total', { total: formatDuration(summary.total) }),
                t('stats.calendar.current', { count: summary.current }),
                t('stats.calendar.longest', { count: summary.longest }),
              ].join(' · ')
            : t('stats.calendar.empty')}
      </p>
      <div className="stats-calendar-scroll" ref={scroller}>
        <div className="stats-calendar-grid" role="grid" aria-label={t('stats.calendar.grid', { what })}>
          <div className="stats-calendar-days" aria-hidden="true">
            <span />
            <span>{weekdayName(0)}</span>
            <span />
            <span>{weekdayName(2)}</span>
            <span />
            <span>{weekdayName(4)}</span>
            <span />
          </div>
          {weeks.map((week, index) => (
            <div key={index} className="stats-calendar-week" role="row">
              <span className="stats-calendar-month" aria-hidden="true">
                {week.month}
              </span>
              {week.cells.map((cell) => (
                <button
                  type="button"
                  role="gridcell"
                  key={cell.key}
                  className="stats-calendar-day"
                  data-level={cell.level}
                  disabled={cell.future}
                  aria-label={`${cell.label} ${cell.seconds ? formatDuration(cell.seconds) : t('stats.noRecord')}`}
                  title={`${cell.label} ${cell.seconds ? formatDuration(cell.seconds) : t('stats.noRecord')}`}
                  onClick={() => onPick(cell.key)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="stats-calendar-legend" aria-label={t('stats.calendar.legend')}>
        <span>{t('stats.calendar.less')}</span>
        <i className="stats-calendar-day" data-level={0} title={t('stats.noRecord')} />
        {HEAT_STEPS.map((step, index) => (
          <i key={step.min} className="stats-calendar-day" data-level={index + 1} title={step.label} />
        ))}
        <span>{t('stats.calendar.more')}</span>
      </div>
      {enabled && !kind && media.error && <p className="stats-note">{t('stats.calendar.mediaUnavailable')}</p>}
    </section>
  );
}

/** Administrators: each account's time in the range shown, by kind. */
function AdminOverview({ query, label }: { query: TimeStatsQuery; label: string }) {
  const { t } = useI18n();
  const runtime = useRuntime();
  const enabled = useMediaEnabled();
  const kinds = STAT_KINDS.filter((item) => enabled || item.kind === 'reading');
  const reading = useQuery({
    queryKey: ['stats', 'users', 'reading', query],
    queryFn: ({ signal }) => runtime.api.readingStatsUsers(query, { signal }),
  });
  const media = useQuery({
    queryKey: ['stats', 'users', 'media', query],
    queryFn: ({ signal }) => runtime.mediaApi.statsUsers(query, signal),
    enabled,
    retry: false,
  });
  const rows = (reading.data ?? [])
    .map((user) => {
      const byKind: Record<StatKind, number> = { reading: user.seconds, video: 0, audiobook: 0, music: 0 };
      for (const row of (enabled ? media.data : undefined) ?? [])
        if (row.userId === user.userId) byKind[row.channel] += row.seconds;
      return { ...user, byKind, total: STAT_KINDS.reduce((sum, item) => sum + byKind[item.kind], 0) };
    })
    .sort((a, b) => b.total - a.total);
  return (
    <section className="stats-admin" aria-label={t('stats.users.title')}>
      <h2>{t('stats.users.heading', { range: label })}</h2>
      {reading.isPending ? (
        <p className="stats-empty">{t('stats.loading')}</p>
      ) : (
        <div className="stats-admin-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('stats.users.user')}</th>
                <th scope="col">{t('stats.users.total')}</th>
                {kinds.map((item) => (
                  <th scope="col" key={item.kind}>
                    {item.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.userId}>
                  <th scope="row">{row.displayName || row.username}</th>
                  <td>{formatDuration(row.total)}</td>
                  {kinds.map((item) => (
                    <td key={item.kind}>{row.byKind[item.kind] ? formatDuration(row.byKind[item.kind]) : '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {enabled && media.error && <p className="stats-note">{t('stats.users.mediaUnavailable')}</p>}
    </section>
  );
}

function isStarting(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'status' in error && (error as { status: number }).status === 503
  );
}
