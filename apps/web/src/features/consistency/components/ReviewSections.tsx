/**
 * Sections of the week and month review (pages/PeriodReviewPage.tsx): highlights, records and medals, trophies, new
 * explorer tiles, goals, fitness and form, recovery and health, activity rings.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  Compass,
  Flag,
  Flame,
  HeartPulse,
  Medal,
  Mountain,
  SquareCheckBig,
  Target,
  Timer,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { workoutTitle, type PeriodGoal, type PeriodReview } from '@cadence/shared';
import { Badge, Card, CardHeader, Delta, cn } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SportIcon } from '@/lib/sports';
import { formatGoalValue, goalTargetText, goalTitle, reachedRounding } from '../lib';
import { GoalIcon } from './GoalParts';
import { achievementIcon, Medallion } from './Medallion';
import { achievementTitle, TrophyLink } from './TrophyParts';
import { effortLabel, HighlightCard, PctDelta } from './YearParts';

/** A labelled number with a line below (change, context). */
function Figure({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs font-medium text-fg-3">{label}</div>
      <div className="mt-0.5 text-xl font-semibold tracking-tight text-fg sm:text-2xl">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-fg-3">{hint}</div>}
    </div>
  );
}

/** "+1.2" change with its direction (`upIsGood` null: a neutral change). */
function Change({ d, upIsGood = true, digits = 1, unit = '' }: { d: number; upIsGood?: boolean | null; digits?: number; unit?: string }) {
  const fmt = useFormat();
  const shown = Math.abs(d) < 0.5 * 10 ** -digits ? 0 : d;
  const text = `${fmt.signed(shown, digits)}${unit}`;
  if (upIsGood === null) return <span className="text-xs font-medium text-fg-3">{text}</span>;
  return <Delta value={shown} upIsGood={upIsGood} text={text} />;
}

/** Change of the sleep per night: "+25 min" / "−1 h 5 min" (in the locale's duration). */
function SleepChange({ min }: { min: number }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const text = `${min > 0 ? '+' : min < 0 ? '−' : '±'}${min ? fmt.durationShort(Math.abs(min) * 60) : t('consistency.goals.zeroTime')}`;
  return <Delta value={min} upIsGood text={text} />;
}

/** The biggest activity, then the longest, the longest in time and the biggest climb when they are other ones. */
export function Highlights({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const seen = new Set<number>();
  const items = [
    r.biggest && {
      icon: Flame,
      label: t('consistency.review.biggest'),
      value: r.biggest.distanceM ? fmt.distance(r.biggest.distanceM) : fmt.duration(r.biggest.durationS),
      w: r.biggest,
    },
    r.longest && { icon: Flag, label: t('consistency.year.longest'), value: fmt.distance(r.longest.distanceM), w: r.longest },
    r.longestTime && { icon: Timer, label: t('consistency.year.longestTime'), value: fmt.duration(r.longestTime.durationS), w: r.longestTime },
    r.biggestClimb && {
      icon: Mountain,
      label: t('consistency.year.biggestClimb'),
      value: fmt.elevation(r.biggestClimb.elevationGainM),
      w: r.biggestClimb,
    },
  ]
    .filter((x): x is NonNullable<typeof x> => !!x)
    .filter((x) => !seen.has(x.w.id) && !!seen.add(x.w.id));
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((h) => (
        <HighlightCard key={h.label} icon={h.icon} label={h.label} value={h.value} w={h.w} />
      ))}
    </div>
  );
}

const TIERS = { 1: 'gold', 2: 'silver', 3: 'bronze' } as const;

/** New personal records and the medals (second / third best ever at the time) of the period's best efforts. */
export function RecordsCard({ r }: { r: PeriodReview }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  if (!r.efforts.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.recordsTitle')} icon={Medal} />
      <ul className="divide-y divide-border">
        {r.efforts.map((e) => (
          <li key={`${e.sport}-${e.effort}`} className="flex min-w-0 items-center gap-3 py-2">
            <Medallion tier={TIERS[e.rank]} icon={e.rank === 1 ? Trophy : Medal} size={32} label={t(`consistency.review.rank.${e.rank}`)} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <SportIcon sport={e.sport} size={14} className="shrink-0 text-fg-3" />
                <span className="text-sm font-medium text-fg">{effortLabel(e.sport, e.effort, lang)}</span>
                <span className="text-sm font-semibold tabular text-fg">{fmt.duration(e.elapsedS)}</span>
                {e.rank === 1 && e.previousBestS !== null && (
                  <Delta value={e.elapsedS - e.previousBestS} upIsGood={false} text={`−${fmt.duration(e.previousBestS - e.elapsedS)}`} />
                )}
              </div>
              <div className="truncate text-xs text-fg-3">
                {t(`consistency.review.rank.${e.rank}`)}
                {e.previousBestS === null && ` · ${t('consistency.review.firstTime')}`}
                {' · '}
                <Link to={`/activities/${e.workout.id}`} className="hover:text-fg hover:underline">
                  {workoutTitle(e.workout, lang)}
                </Link>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Trophies earned during the period (gold first). */
export function TrophiesCard({ r }: { r: PeriodReview }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  if (!r.trophies.length) return null;
  const order = ['gold', 'silver', 'bronze'];
  const trophies = [...r.trophies].sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.trophies', { count: trophies.length })} icon={Trophy} />
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        {trophies.slice(0, 6).map((a) => (
          <div key={a.key} className="relative flex min-w-0 items-center gap-3">
            <Medallion tier={a.tier} icon={achievementIcon(a)} size={36} label={t(`consistency.trophies.tiers.${a.tier}`)} />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-fg">
                <TrophyLink a={a}>{achievementTitle(a, t, fmt, lang)}</TrophyLink>
              </div>
              <div className="text-xs text-fg-3">{fmt.day(a.earnedDay!, 'weekdayShort')}</div>
            </div>
          </div>
        ))}
      </div>
      {trophies.length > 6 && (
        <Link to="/trophies" className="mt-3 inline-block text-xs font-medium text-accent-fg hover:underline print:hidden">
          {t('consistency.year.moreTrophies', { count: trophies.length - 6 })}
        </Link>
      )}
    </Card>
  );
}

/** Explorer tiles and squadratinhos visited for the first time. */
export function ExplorerCard({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const { tiles, squadratinhos } = r.explorerTiles;
  if (!tiles && !squadratinhos) return null;
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.explorerTitle')} icon={Compass} />
      <p className="text-sm text-fg">
        {[tiles > 0 && t('consistency.review.tiles', { count: tiles }), squadratinhos > 0 && t('consistency.review.squadratinhos', { count: squadratinhos })]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </Card>
  );
}

function GoalBadge({ g }: { g: PeriodGoal }) {
  const { t } = useI18n();
  if (g.hit && !g.pending)
    return (
      <Badge tone="good" icon={g.manual ? SquareCheckBig : CircleCheck}>
        {t(`consistency.review.goal.${g.manual ? 'checked' : 'hit'}`)}
      </Badge>
    );
  if (g.pending)
    return (
      <Badge tone="neutral" icon={CircleDashed}>
        {t('consistency.review.goal.pending')}
      </Badge>
    );
  return (
    <Badge tone="critical" icon={CircleX}>
      {t('consistency.review.goal.missed')}
    </Badge>
  );
}

/** Goals of the period's length (reached, checked off, missed, open) and daily goals (on how many days). */
export function GoalsCard({ r }: { r: PeriodReview }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  if (!r.goals.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.goalsTitle')} icon={Target} />
      <ul className="space-y-3">
        {r.goals.map((g) => (
          <li key={g.id} className="flex min-w-0 items-center gap-3">
            <GoalIcon sport={g.sport} size={28} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-fg">{goalTitle(t, lang, g)}</div>
              <div className="text-xs tabular text-fg-3">
                {g.days !== null
                  ? `${goalTargetText(fmt, t, g)} · ${t('consistency.review.goalDays', { value: g.value, count: g.days })}`
                  : `${formatGoalValue(fmt, t, g.metric, g.value, reachedRounding(g.value, g.target, g.metric))} / ${formatGoalValue(fmt, t, g.metric, g.target)}`}
              </div>
            </div>
            {g.days === null ? (
              <GoalBadge g={g} />
            ) : (
              g.hit && <CircleCheck size={18} className="shrink-0 text-good-fg" aria-label={t('consistency.review.goal.hit')} />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Fitness, fatigue and form at the end of the period and their change over it. */
export function FitnessCard({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const f = r.fitness;
  if (!f) return null;
  const items = [
    { label: t('consistency.review.fitness'), key: 'ctl', upIsGood: true },
    { label: t('consistency.review.fatigue'), key: 'atl', upIsGood: null },
    { label: t('consistency.review.form'), key: 'tsb', upIsGood: null },
  ] as const;
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.fitnessTitle')} icon={TrendingUp} />
      <div className="grid grid-cols-3 gap-x-4">
        {items.map((x) => (
          <Figure
            key={x.key}
            label={x.label}
            value={x.key === 'tsb' ? fmt.signed(f.end.tsb, 0) : fmt.num(f.end[x.key], 0)}
            hint={
              <span className="inline-flex flex-wrap items-center gap-x-1">
                <Change d={f.end[x.key] - f.start[x.key]} upIsGood={x.upIsGood} />
                {t('consistency.review.fromValue', { value: x.key === 'tsb' ? fmt.signed(f.start.tsb, 0) : fmt.num(f.start[x.key], 0) })}
              </span>
            }
          />
        ))}
      </div>
      <p className="mt-3 text-xs text-fg-3">
        {t('consistency.review.fitnessNote', { from: fmt.day(f.start.day, 'dayShort'), to: fmt.day(f.end.day, 'dayShort') })}
      </p>
    </Card>
  );
}

/** Sleep, resting heart rate, HRV, steps, VO₂max and weight against the period before. */
export function HealthCard({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const h = r.health;
  const items: { label: string; value: string; hint?: ReactNode }[] = [];
  if (h.sleepPerNightMin.value !== null)
    items.push({
      label: t('consistency.year.health.sleep'),
      value: fmt.durationShort(h.sleepPerNightMin.value * 60),
      hint: h.sleepPerNightMin.prev !== null && <SleepChange min={Math.round(h.sleepPerNightMin.value - h.sleepPerNightMin.prev)} />,
    });
  if (h.restingHr.value !== null)
    items.push({
      label: t('consistency.year.health.restingHr'),
      value: fmt.hr(h.restingHr.value),
      hint: h.restingHr.prev !== null && <Change d={h.restingHr.value - h.restingHr.prev} upIsGood={false} unit=" bpm" />,
    });
  if (h.hrv.value !== null)
    items.push({
      label: t('consistency.year.health.hrv'),
      value: `${fmt.int(h.hrv.value)} ms`,
      hint: h.hrv.prev !== null && <Change d={h.hrv.value - h.hrv.prev} unit=" ms" />,
    });
  if (h.stepsPerDay.value !== null)
    items.push({
      label: t('consistency.year.health.steps'),
      value: fmt.int(h.stepsPerDay.value),
      hint: <PctDelta cur={h.stepsPerDay.value} prev={h.stepsPerDay.prev} />,
    });
  if (h.vo2max.value !== null)
    items.push({
      label: t('consistency.year.health.vo2max'),
      value: fmt.num(h.vo2max.value, 1),
      hint: h.vo2max.prev !== null && <Change d={h.vo2max.value - h.vo2max.prev} />,
    });
  if (h.weightStart !== null && h.weightEnd !== null) {
    const d = h.weightEnd - h.weightStart;
    items.push({
      label: t('consistency.year.health.weight'),
      value: fmt.weight(h.weightEnd),
      hint: d !== 0 && `${d > 0 ? '+' : '−'}${fmt.weight(Math.abs(d))} · ${t('consistency.review.fromValue', { value: fmt.weight(h.weightStart) })}`,
    });
  }
  if (!items.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.healthTitle')} icon={HeartPulse} />
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
        {items.map((x) => (
          <Figure key={x.label} label={x.label} value={x.value} hint={x.hint || undefined} />
        ))}
      </div>
      <p className="mt-4 text-xs text-fg-3">{t(`consistency.review.healthNote.${r.period}`)}</p>
    </Card>
  );
}

/** On how many days each activity ring (and all three) was closed. */
export function RingsCard({ r, className }: { r: PeriodReview; className?: string }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const g = r.rings;
  if (!g) return null;
  const of = (n: number) => t('consistency.year.ofDays', { pct: fmt.pct(n / g.days), count: g.days });
  return (
    <Card className={cn('min-w-0', className)}>
      <CardHeader title={t('consistency.review.ringsTitle')} />
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
        <Figure label={t('consistency.year.moveClosed')} value={fmt.int(g.move)} hint={of(g.move)} />
        <Figure label={t('consistency.rings.exercise')} value={fmt.int(g.exercise)} hint={of(g.exercise)} />
        <Figure label={t('consistency.rings.stand')} value={fmt.int(g.stand)} hint={of(g.stand)} />
        <Figure label={t('consistency.year.allClosed')} value={fmt.int(g.all)} hint={of(g.all)} />
      </div>
    </Card>
  );
}
