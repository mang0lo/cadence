import { Fragment, useCallback, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Activity, Footprints, Gauge, HeartPulse, Moon, PersonStanding, TrendingUp, type LucideIcon } from 'lucide-react';
import type { HealthTrend, HealthTrendKey, HealthTrendsResponse } from '@cadence/shared';
import { ChartCard, type TableView } from '@/components/charts/ChartCard';
import { Card, ErrorState, Skeleton } from '@/components/ui';
import { useApi } from '@/lib/api';
import { speedFormat, useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { sportIcon } from '@/lib/sports';
import { directionKey, formatId, measureName, measureValue, trendChange } from '../../lib/highlights';
import { durationParts, useMetricFormat, type ValueParts } from '../../lib/metrics';
import { Spark } from '../Spark';
import { TrendDelta } from '../TrendDelta';
import { useHighlightFormat } from './HighlightList';

const RUN_ICON = sportIcon('run');
const ICONS: Record<HealthTrendKey, LucideIcon> = {
  restingHr: HeartPulse,
  hrv: Activity,
  vo2max: Gauge,
  steps: Footprints,
  walkingSpeed: PersonStanding,
  sleep: Moon,
  runPace: RUN_ICON,
  runPaceAtHr: RUN_ICON,
};

const explorer = (metric: string) => `/health/explorer/${encodeURIComponent(metric)}`;
/** Where a measure's details are; runs have no health page. */
const LINKS: Partial<Record<HealthTrendKey, (metric: string) => string>> = {
  restingHr: () => '/health/heart',
  hrv: () => '/health/heart',
  vo2max: () => '/health/heart',
  sleep: () => '/health/sleep',
  steps: explorer,
  walkingSpeed: explorer,
};

interface Row {
  trend: HealthTrend;
  name: string;
  /** "Runs at 139–149 bpm" (pace at the same heart rate). */
  band: string | null;
  recent: ValueParts[];
  recentText: string;
  baselineText: string;
  /** Signed change in display units; `good` null when it is no trend (stable: gray). */
  change: { value: number; text: string; good: 'up' | 'down' | null } | null;
  direction: string;
}

/** The card's rows in display units: runs as pace (lower is faster), sleep as a duration. */
function useRows(trends: HealthTrend[] | undefined): Row[] {
  const t = useT();
  const fmt = useFormat();
  const m = useMetricFormat();
  const f = useHighlightFormat();
  return useMemo(() => {
    const pace = speedFormat(fmt, 'run');
    const parts = (metric: string, v: number | null): ValueParts[] => {
      if (v === null) return [{ value: '–', unit: '' }];
      if (metric === 'runs') return [fmt.paceParts(v, 'run')];
      const p = m.parts(formatId(metric), v);
      // durations ("7 h 26 m") with the numbers large and the units small; counts (steps) have no unit
      return m.spec(formatId(metric)).duration ? durationParts(p.value) : [p];
    };
    return (trends ?? []).map((trend) => {
      const c = trendChange(trend, pace.toChart);
      const good = trend.direction === 'stable' ? null : (c?.good ?? null);
      const change =
        !c || trend.direction === null
          ? null
          : trend.metric === 'runs'
            ? { value: c.value, text: pace.delta(trend.baseline!, trend.recent!), good }
            : { ...m.delta(formatId(trend.metric), c.value), good };
      return {
        trend,
        name: measureName(t, trend.key),
        band: trend.hrBand ? t('health.trends.hrBand', { lo: trend.hrBand.lo, hi: trend.hrBand.hi }) : null,
        recent: parts(trend.metric, trend.recent),
        recentText: trend.recent !== null ? measureValue(f, trend.metric, trend.recent) : '–',
        baselineText: trend.baseline !== null ? measureValue(f, trend.metric, trend.baseline) : '–',
        change,
        direction: t(directionKey(trend)),
      };
    });
  }, [trends, t, fmt, m, f]);
}

function Tile({ row, recentDays, baselineDays }: { row: Row; recentDays: number; baselineDays: number }) {
  const t = useT();
  const { trend } = row;
  const Icon = ICONS[trend.key];
  const to = LINKS[trend.key]?.(trend.metric);
  const body: ReactNode = (
    <>
      <div className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <Icon size={14} className="shrink-0" aria-hidden />
        <span className="truncate">{row.name}</span>
      </div>
      {row.band && <div className="truncate text-[11px] text-fg-3">{row.band}</div>}
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1">
        {row.recent.map((p, i) => (
          <Fragment key={i}>
            <span className="text-xl font-semibold tracking-tight text-fg tabular">{p.value}</span>
            {p.unit && <span className="text-xs font-medium text-fg-3">{p.unit}</span>}
          </Fragment>
        ))}
        <span className="ml-1 text-xs text-fg-3">{t('health.trends.avg', { days: recentDays })}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-3">
        {row.change && <TrendDelta value={row.change.value} text={row.change.text} good={row.change.good} />}
        {(!row.change || row.change.good === null) && <span>{row.direction}</span>}
      </div>
      <div className="text-xs text-fg-3">{t('health.trends.against', { value: row.baselineText, days: baselineDays })}</div>
      <Spark
        data={trend.months.map((x) => x.value)}
        height={26}
        className="mt-2"
        ariaLabel={`${row.name}: ${t('health.trends.monthly', { days: baselineDays })}`}
      />
    </>
  );
  const cls = 'block min-w-0 rounded-control p-2 -m-2';
  return to ? (
    <Link to={to} className={`${cls} transition-colors hover:bg-surface-2 focus-visible:outline-2`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/**
 * Trends of the health overview: the mean of the last 90 days against the last 365 for resting heart rate, HRV,
 * VO₂max, steps, walking speed, sleep and running pace (also at the same heart rate), with the monthly means.
 */
export function TrendsCard() {
  const t = useT();
  const q = useApi<HealthTrendsResponse>(['health', 'trends'], '/health/trends', undefined, { staleTime: 60_000 });
  const rows = useRows(q.data?.trends);
  const recentDays = q.data?.recentDays ?? 90;
  const baselineDays = q.data?.baselineDays ?? 365;
  const table = useCallback(
    (): TableView => ({
      columns: [
        { key: 'measure', label: t('health.trends.measure') },
        { key: 'recent', label: t('health.trends.window', { days: recentDays }), numeric: true },
        { key: 'baseline', label: t('health.trends.window', { days: baselineDays }), numeric: true },
        { key: 'change', label: t('health.trends.change'), numeric: true },
        { key: 'trend', label: t('health.trends.trend') },
      ],
      rows: rows.map((r) => ({
        measure: r.band ? `${r.name} (${r.band})` : r.name,
        recent: r.recentText,
        baseline: r.baselineText,
        change: r.change?.text ?? '–',
        trend: r.direction,
      })),
    }),
    [rows, t, recentDays, baselineDays],
  );

  if (q.isLoading)
    return (
      <Card>
        <Skeleton className="h-4 w-32" />
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-6">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      </Card>
    );
  if (q.error)
    return (
      <Card>
        <ErrorState error={q.error} />
      </Card>
    );
  if (!rows.length) return null;
  return (
    <ChartCard
      title={t('health.trends.title')}
      subtitle={t('health.trends.subtitle', { recent: recentDays, baseline: baselineDays })}
      icon={TrendingUp}
      table={table}
      footer={t('health.trends.explain')}
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-x-6 gap-y-5">
        {rows.map((r) => (
          <Tile key={r.trend.key} row={r} recentDays={recentDays} baselineDays={baselineDays} />
        ))}
      </div>
    </ChartCard>
  );
}
