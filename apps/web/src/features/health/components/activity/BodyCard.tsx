/**
 * The Body card on the activity page (FeatureModule.activityCards in ../../index.tsx): readiness, the night, HRV and
 * resting heart rate the morning before and the morning after the activity, Apple's heart rate recovery right after
 * it and one line of interpretation (GET /api/health/context). Renders nothing while loading, on errors and without a
 * night or a readiness score around the activity.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BatteryCharging,
  ChevronRight,
  HeartPulse,
  Moon,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import type { HealthContext, HealthContextMorning, HealthContextValue } from '@cadence/shared';
import { Card, CardHeader, ProgressBar, cn } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { ActivityCardProps } from '../../../types';
import { contextRows, rangeTone, type ContextRow } from '../../lib/context';
import { useMetricFormat } from '../../lib/metrics';
import { useReadinessFormat } from '../../lib/readiness';
import { ReadinessBandBadge } from '../readiness/ReadinessRing';

const ROW_ICON: Record<ContextRow, LucideIcon> = {
  readiness: BatteryCharging,
  night: Moon,
  hrv: Activity,
  restingHr: HeartPulse,
  recovery: Timer,
};

const linkClass = 'rounded-control hover:text-accent-fg hover:underline focus-visible:outline-2';

/** A value with a small line below it. */
function Value({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <>
      <div className="font-medium text-fg tabular">{children}</div>
      {hint && <div className="mt-0.5 text-xs text-fg-3">{hint}</div>}
    </>
  );
}

const missing = <span className="text-fg-3">–</span>;

/** HRV or resting heart rate with its normal range; outside it an arrow and the status color (never color alone). */
function BaselineValue({ row, v }: { row: 'hrv' | 'restingHr'; v: HealthContextValue }) {
  const t = useT();
  const m = useMetricFormat();
  const r = v.range;
  const range = r && `${m.plain(v.metric, r.low)}–${m.value(v.metric, r.high)}`;
  const tone = rangeTone(row, v.status);
  const Icon = v.status === 'low' ? ArrowDownRight : ArrowUpRight;
  const hint =
    range === null ? (
      t('health.readiness.activity.range.building')
    ) : (
      <span className={cn('inline-flex items-start gap-0.5', tone === 'critical' && 'text-critical-fg', tone === 'good' && 'text-good-fg')}>
        {tone && <Icon size={13} className="mt-px shrink-0" aria-hidden />}
        {t(`health.readiness.activity.range.${v.status ?? 'within'}`, { range })}
      </span>
    );
  return <Value hint={hint}>{m.value(v.metric, v.value)}</Value>;
}

type Side = 'before' | 'after';

/** One cell: the row's value of a morning (`recovery`: after the activity only). */
function Cell({ row, side, c }: { row: ContextRow; side: Side; c: HealthContext }) {
  const t = useT();
  const fmt = useFormat();
  const rf = useReadinessFormat();
  const k = (key: string, vars?: Record<string, string | number>) => t(`health.readiness.activity.${key}`, vars);
  const m: HealthContextMorning = c[side];
  switch (row) {
    case 'readiness': {
      const r = m.readiness;
      if (!r) return missing;
      return (
        <>
          <Link to={`/health/readiness?day=${m.day}`} className={cn('inline-flex flex-wrap items-center gap-1.5', linkClass)}>
            <span className="font-semibold text-fg tabular">{r.score}</span>
            <ReadinessBandBadge band={r.band} />
          </Link>
          {r.reasons[0] && <div className="mt-1 text-xs text-fg-3">{rf.reason(r.reasons[0])}</div>}
        </>
      );
    }
    case 'night': {
      const n = m.night;
      if (!n) return missing;
      const share = n.asleepS / c.sleepGoalS;
      return (
        <>
          <Value hint={n.score ? k('nightScore', { score: n.score.score }) : undefined}>
            <Link to={`/health/sleep?day=${n.day}`} className={linkClass}>
              {fmt.durationShort(n.asleepS)}
            </Link>
          </Value>
          <ProgressBar
            value={share}
            height={4}
            color="var(--series-2)"
            className="mt-1.5 max-w-32"
            label={t('health.widget.goalProgress', { pct: fmt.pct(Math.min(share, 1)) })}
          />
        </>
      );
    }
    case 'hrv':
    case 'restingHr': {
      const v = m[row];
      return v ? <BaselineValue row={row} v={v} /> : missing;
    }
    case 'recovery': {
      const r = c.recovery;
      if (side === 'before' || !r) return null;
      return (
        <Value hint={r.usual === null ? k('recovery') : k('recoveryUsual', { value: fmt.hr(r.usual) })}>{fmt.hr(r.value)}</Value>
      );
    }
  }
}

/** Readiness, sleep and recovery around one activity, the morning before next to the morning after. */
export function BodyCard({ w }: ActivityCardProps) {
  const t = useT();
  const fmt = useFormat();
  const q = useApi<HealthContext>(['health', 'context', w.id], '/health/context', { workoutId: w.id }, { staleTime: 30_000 });
  const c = q.data;
  if (!c?.available) return null;
  const k = (key: string) => t(`health.readiness.activity.${key}`);
  const sides: Side[] = ['before', 'after'];
  const line = c.notes.map((n) => k(`notes.${n}`)).join(' · ');

  return (
    <Card className="min-w-0">
      <CardHeader
        icon={HeartPulse}
        title={k('title')}
        subtitle={k('subtitle')}
        actions={
          <Link
            to={`/health/readiness?day=${c.before.day}`}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-accent-fg hover:underline"
          >
            {t('health.readiness.overview.open')}
            <ChevronRight size={14} aria-hidden />
          </Link>
        }
      />
      <table className="w-full table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[30%]" />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr>
            <td className="border-b border-border" />
            {sides.map((side) => (
              <th key={side} scope="col" className="border-b border-border pb-2 pl-3 text-left align-bottom font-normal">
                <span className="block text-xs font-semibold text-fg">{k(side)}</span>
                <span className="block text-xs text-fg-3">{fmt.day(c[side].day, 'weekdayShort')}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {contextRows(c).map((row) => {
            const Icon = ROW_ICON[row];
            return (
              <tr key={row}>
                <th scope="row" className="border-b border-border py-2.5 pr-1 text-left align-top text-xs font-medium text-fg-3">
                  <span className="flex items-start gap-1.5">
                    <Icon size={14} className="mt-px shrink-0" aria-hidden />
                    <span className="min-w-0 hyphens-auto">{k(`rows.${row}`)}</span>
                  </span>
                </th>
                {sides.map((side) => (
                  <td key={side} className="border-b border-border py-2.5 pl-3 align-top">
                    <Cell row={row} side={side} c={c} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {c.after.pending && <p className="mt-3 text-xs text-fg-3">{k('pending')}</p>}
      {line && <p className="mt-3 text-sm text-fg-2">{line}</p>}
    </Card>
  );
}
