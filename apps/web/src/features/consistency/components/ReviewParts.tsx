/**
 * Parts of the week and month review (pages/PeriodReviewPage.tsx): the period switcher, the headline with the key
 * numbers, the comparison with the period before and the average, the sports and the days.
 */
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, MessageSquareText } from 'lucide-react';
import { REVIEW_AVERAGE_PERIODS, workoutTitle, type PeriodReview, type YearTotals } from '@cadence/shared';
import { Card, CardHeader, IconButton, Table, TD, TH, cn } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SportBadge, SportIcon, sportColorVar } from '@/lib/sports';
import { reviewName, shownReviewDays } from '../lib';
import { PctDelta, ReviewHero, type HeroTile } from './YearParts';

/** ‹ Week 47 › — steps to the period before and after (as far as the data goes). */
export function PeriodSwitcher({ r, onChange }: { r: PeriodReview; onChange: (key: string) => void }) {
  const { t } = useI18n();
  const fmt = useFormat();
  return (
    <div className="inline-flex min-w-0 items-center gap-1 rounded-control border border-border bg-surface px-1 py-0.5 shadow-card">
      <IconButton
        icon={ChevronLeft}
        label={t(`consistency.review.prev.${r.period}`)}
        disabled={!r.previousKey}
        className="disabled:opacity-30"
        onClick={() => r.previousKey && onChange(r.previousKey)}
      />
      <span className="min-w-0 truncate px-1 text-sm font-semibold text-fg">{reviewName(t, fmt, r)}</span>
      <IconButton
        icon={ChevronRight}
        label={t(`consistency.review.next.${r.period}`)}
        disabled={!r.nextKey}
        className="disabled:opacity-30"
        onClick={() => r.nextKey && onChange(r.nextKey)}
      />
    </div>
  );
}

/** The period, its five key numbers, the change against the period before and the average. */
export function PeriodHero({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const p = r.previous;
  const a = r.average;
  const dist = fmt.distanceParts(r.totals.distanceM, 1);
  const elev = fmt.elevationParts(r.totals.elevationM);
  const avg = (text: string) => (a ? t(`consistency.review.average.${r.period}`, { value: text, count: r.averagePeriods }) : undefined);
  const tile = (label: string, value: string, key: keyof YearTotals, avgText: (v: number) => string, unit?: string): HeroTile => ({
    label,
    value,
    unit,
    delta: p ? <PctDelta cur={r.totals[key]} prev={p[key]} /> : undefined,
    hint: a ? avg(avgText(a[key])) : undefined,
  });
  return (
    <ReviewHero
      compact
      kicker={t(`consistency.review.kicker.${r.period}`)}
      title={reviewName(t, fmt, r)}
      subtitle={`${fmt.dayRange(r.start, r.end)} · ${
        r.complete ? t(`consistency.review.complete.${r.period}`) : t('consistency.review.soFar', { date: fmt.day(r.asOf, 'dayShort') })
      }`}
      tiles={[
        tile(t('consistency.year.activities'), fmt.int(r.totals.activities), 'activities', (v) => fmt.num(v, 1)),
        tile(t('consistency.year.activeDays'), fmt.int(r.totals.activeDays), 'activeDays', (v) => fmt.num(v, 1)),
        tile(t('consistency.year.hours'), fmt.num(r.totals.durationS / 3600, 1), 'durationS', fmt.hours, 'h'),
        tile(t('common.distance'), dist.value, 'distanceM', (v) => fmt.distance(v, 1), dist.unit),
        tile(t('common.elevation'), elev.value, 'elevationM', fmt.elevation, elev.unit),
      ]}
      note={p ? t(`consistency.review.${r.complete ? 'vsPrev' : 'vsPrevSoFar'}.${r.period}`) : t('consistency.review.noPrevious')}
    />
  );
}

/** Totals of the period next to the period before and the average, with the changes. */
export function ComparisonCard({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const p = r.previous;
  const a = r.average;
  if (!p && !a) return null;
  const rows: { label: string; key: keyof YearTotals; show: (v: number) => string; avg?: (v: number) => string }[] = [
    { label: t('consistency.year.activities'), key: 'activities', show: fmt.int, avg: (v) => fmt.num(v, 1) },
    { label: t('consistency.year.activeDays'), key: 'activeDays', show: fmt.int, avg: (v) => fmt.num(v, 1) },
    { label: t('consistency.review.time'), key: 'durationS', show: fmt.durationShort },
    { label: t('common.distance'), key: 'distanceM', show: (v) => fmt.distance(v, 1) },
    { label: t('common.elevation'), key: 'elevationM', show: fmt.elevation },
    { label: t('common.calories'), key: 'energyKcal', show: fmt.energy },
    { label: t('common.effort'), key: 'effort', show: fmt.int },
  ];
  const shown = rows.filter((x) => r.totals[x.key] > 0 || (p?.[x.key] ?? 0) > 0 || (a?.[x.key] ?? 0) > 0);
  // the data does not reach back over all 4 weeks / 3 months
  const fewer = !!a && r.averagePeriods < REVIEW_AVERAGE_PERIODS[r.period];
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.compareTitle')} />
      <Table>
        <thead>
          <tr>
            <TH />
            {p && <TH numeric>{t(`consistency.review.colPrev.${r.period}`)}</TH>}
            <TH numeric>{t(`consistency.review.colCur.${r.period}`)}</TH>
            {p && <TH numeric>{t('consistency.year.change')}</TH>}
            {a && <TH numeric>{t(`consistency.review.colAvg.${r.period}`, { count: r.averagePeriods })}</TH>}
            {a && <TH numeric>{t('consistency.review.vsAvg')}</TH>}
          </tr>
        </thead>
        <tbody>
          {shown.map((x) => (
            <tr key={x.key}>
              <TD className="font-medium text-fg">{x.label}</TD>
              {p && <TD numeric>{x.show(p[x.key])}</TD>}
              <TD numeric className="font-semibold text-fg">
                {x.show(r.totals[x.key])}
              </TD>
              {p && (
                <TD numeric>
                  <PctDelta cur={r.totals[x.key]} prev={p[x.key]} />
                </TD>
              )}
              {a && <TD numeric>{(x.avg ?? x.show)(a[x.key])}</TD>}
              {a && (
                <TD numeric>
                  <PctDelta cur={r.totals[x.key]} prev={a[x.key]} />
                </TD>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {(!r.complete || fewer) && (
        <p className="mt-3 text-xs text-fg-3">
          {!r.complete && `${t('consistency.review.soFarNote')} `}
          {fewer && t('consistency.review.avgPeriods', { count: r.averagePeriods })}
        </p>
      )}
    </Card>
  );
}

/** Every sport of the period, the period before or the average: time, count and distance with the changes. */
export function SportsCard({ r }: { r: PeriodReview }) {
  const { t } = useI18n();
  const fmt = useFormat();
  if (!r.bySport.length) return null;
  const time = (sec: number) => (sec > 0 ? fmt.durationShort(sec) : '–');
  const max = Math.max(1, ...r.bySport.map((s) => Math.max(s.durationS, s.previous.durationS, s.average.durationS)));
  return (
    <Card className="min-w-0">
      <CardHeader title={t('consistency.review.bySport')} />
      <ul className="space-y-3">
        {r.bySport.map((s) => (
          <li key={s.sport} className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
              <SportBadge sport={s.sport} />
              <div className="text-xs tabular text-fg-2">
                <span className="text-sm font-semibold text-fg">{time(s.durationS)}</span>
                {s.count > 0 && ` · ${t('common.activities', { count: s.count })}`}
                {s.distanceM > 0 && ` · ${fmt.distance(s.distanceM, 1)}`}
              </div>
            </div>
            <div className="mt-1.5 h-2 pl-[26px]">
              <div
                className="h-full rounded-r-full"
                style={{ width: `${Math.max(s.durationS > 0 ? 1.5 : 0, (s.durationS / max) * 100)}%`, background: sportColorVar(s.sport) }}
              />
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 pl-[26px] text-xs text-fg-3">
              {r.previous && (
                <span className="inline-flex items-center gap-1">
                  {t(`consistency.review.colPrev.${r.period}`)}: {time(s.previous.durationS)}
                  <PctDelta cur={s.durationS} prev={s.previous.durationS} />
                </span>
              )}
              {r.average && (
                <span className="inline-flex items-center gap-1">
                  {t(`consistency.review.colAvg.${r.period}`, { count: r.averagePeriods })}: {time(s.average.durationS)}
                  <PctDelta cur={s.durationS} prev={s.average.durationS} />
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The days of the period with their activities and notes (a month lists its active days only). */
export function DaysCard({ r }: { r: PeriodReview }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const days = shownReviewDays(r);
  const rest = r.days.filter((d) => d.workouts.length === 0).length;
  if (!days.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader
        title={t('consistency.review.daysTitle')}
        subtitle={r.period === 'month' && rest > 0 ? t('consistency.review.restDays', { count: rest }) : undefined}
      />
      <ol className="divide-y divide-border">
        {days.map((d) => (
          <li key={d.day} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 break-inside-avoid">
            <div className={cn('text-sm font-medium', d.workouts.length ? 'text-fg' : 'text-fg-3')}>{fmt.day(d.day, 'weekdayShort')}</div>
            {d.workouts.length === 0 ? (
              <div className="text-sm text-fg-3">{t('consistency.review.restDay')}</div>
            ) : (
              <ul className="space-y-2.5">
                {d.workouts.map((w) => {
                  const facts = [
                    fmt.date(w.startTs, w.tzMin, 'time'),
                    fmt.duration(w.movingS ?? w.durationS),
                    w.distanceM ? fmt.distance(w.distanceM) : null,
                    w.distanceM && w.avgSpeed ? fmt.pace(w.avgSpeed, w.sport) : null,
                    w.elevationGainM ? `↗ ${fmt.elevation(w.elevationGainM)}` : null,
                    w.avgHr ? fmt.hr(w.avgHr) : null,
                    w.effort ? `${t('common.effort')} ${fmt.int(w.effort)}` : null,
                  ].filter(Boolean);
                  return (
                    <li key={w.id} className="min-w-0">
                      <Link to={`/activities/${w.id}`} className="flex min-w-0 items-center gap-2 hover:underline">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full text-white" style={{ background: sportColorVar(w.sport) }}>
                          <SportIcon sport={w.sport} size={13} />
                        </span>
                        <span className="truncate text-sm font-medium text-fg">{workoutTitle(w, lang)}</span>
                      </Link>
                      <div className="mt-0.5 pl-8 text-xs tabular text-fg-3">{facts.join(' · ')}</div>
                      {w.notes && (
                        <p className="ml-8 mt-1 flex gap-1.5 whitespace-pre-line text-xs italic text-fg-2">
                          <MessageSquareText size={13} className="mt-0.5 shrink-0 text-fg-3" aria-hidden />
                          <span className="min-w-0 break-words">{w.notes}</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
