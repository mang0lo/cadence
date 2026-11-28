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
import { autoDigits, type HealthContext, type HealthContextMorning, type HealthContextValue } from '@cadence/shared';
import { Card, CardHeader, ProgressBar, cn } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { ActivityCardProps } from '../../../types';
import { contextRows, rangeTone, shownRange, type ContextRow } from '../../lib/context';
import { useMetricFormat } from '../../lib/metrics';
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
  const fmt = useFormat();
  const m = useMetricFormat();
  const k = (key: string, vars?: Record<string, string>) => t(`health.readiness.activity.range.${key}`, vars);
  const r = v.range;
  if (!r) return <Value hint={k('building')}>{m.value(v.metric, v.value)}</Value>;
  // value and range in display units, rounded alike – the bound a value outside the range crossed inwards
  const s = m.spec(v.metric);
  const value = s.convert(v.value);
  const digits = s.digits ?? autoDigits(value);
  const shown = shownRange(value, { low: s.convert(r.low), high: s.convert(r.high) }, v.status, digits);
  const num = (x: number) => fmt.num(x, shown.digits);
  const unit = (text: string) => (s.unit ? `${text} ${s.unit}` : text);
  const range = unit(`${num(shown.low)}–${num(shown.high)}`);
  const tone = rangeTone(row, v.status);
  const toneClass = tone === 'critical' ? 'text-critical-fg' : tone === 'good' ? 'text-good-fg' : undefined;
  const Icon = v.status === 'low' ? ArrowDownRight : ArrowUpRight;
  const hint = (
    <span className={cn('inline-flex items-start gap-0.5', toneClass)}>
      {tone && <Icon size={13} className="mt-px shrink-0" aria-hidden />}
      {k(v.status ?? 'within', { range })}
    </span>
  );
  return <Value hint={hint}>{unit(num(shown.value))}</Value>;
}

type Side = 'before' | 'after';

/** One cell: the row's value of a morning (`recovery`: after the activity only). */
function Cell({ row, side, c }: { row: ContextRow; side: Side; c: HealthContext }) {
  const t = useT();
  const fmt = useFormat();
  const k = (key: string, vars?: Record<string, string | number>) => t(`health.readiness.activity.${key}`, vars);
  const m: HealthContextMorning = c[side];
  switch (row) {
    case 'readiness': {
      const r = m.readiness;
      if (!r) return missing;
      // the signals behind it (the day's HRV here is its own value, the score's a 7-day average) are on its page
      return (
        <Link to={`/health/readiness?day=${m.day}`} className={cn('inline-flex flex-wrap items-center gap-1.5', linkClass)}>
          <span className="font-semibold text-fg tabular">{r.score}</span>
          <ReadinessBandBadge band={r.band} />
        </Link>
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
