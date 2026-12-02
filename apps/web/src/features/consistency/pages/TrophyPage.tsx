import { memo, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, CircleCheck, Info, ListOrdered, Trophy } from 'lucide-react';
import { workoutTitle, type Achievement, type TrophyActivity, type TrophyDetail, type TrophyEntry } from '@cadence/shared';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Page, ProgressBar, Skeleton, cn } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useI18n, type TFunction } from '@/lib/i18n';
import { SportIcon, sportColorVar, sportLabel } from '@/lib/sports';
import { useTrophy } from '../api';
import { achievementIcon, Medallion } from '../components/Medallion';
import { achievementDesc, achievementProgress, achievementTitle, challengeTitle } from '../components/TrophyParts';
import { trophyEmptyText, trophyEntryTotal, trophyEntryValue, trophyListTitle, trophyMoreCount, trophyPagesAgree } from '../lib';

/**
 * One trophy (/trophies/:key): the medallion, the rule, the progress or the day and activity that earned it, and what
 * counts for it — the activities (or days, weeks, weekends, challenges) from the same rules as the trophy, oldest
 * first, the one that earned it highlighted.
 */
export default function TrophyPage() {
  const { t, lang } = useI18n();
  const { key } = useParams();
  const q = useTrophy(key);
  const pages = q.data?.pages ?? [];
  const first = pages[0];
  const last = pages[pages.length - 1];
  const shown = shownCount(pages);
  // "Show where you earned it": the entry to scroll to once it is shown
  const [target, setTarget] = useState<number | null>(null);
  const [seeking, setSeeking] = useState(false);
  // the trophy shown (undefined once the page is left): a jump stops when it changes
  const showing = useRef(key);
  useEffect(() => {
    showing.current = key;
    return () => {
      showing.current = undefined;
    };
  }, [key]);

  useEffect(() => {
    if (target === null || target >= shown) return;
    const el = document.getElementById(entryId(target));
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
    setTarget(null);
  }, [target, shown]);

  // pages of different lists (the history changed between two of them): load the list again
  const more = async () => {
    const r = await q.fetchNextPage();
    if (!trophyPagesAgree(r.data?.pages ?? [])) void q.refetch();
  };

  // the entry that earned the trophy can be many pages down: load the pages up to it, then scroll to it
  const seek = async (index: number) => {
    const from = key;
    setSeeking(true);
    try {
      let loaded = shown;
      while (loaded <= index) {
        const r = await q.fetchNextPage();
        // the page was left or shows another trophy (the query follows the address): no more pages, no scrolling
        if (showing.current !== from) return;
        const ps = r.data?.pages ?? [];
        if (!trophyPagesAgree(ps)) {
          void q.refetch();
          return;
        }
        const n = shownCount(ps);
        if (r.isFetchNextPageError || n === loaded) return;
        loaded = n;
      }
      setTarget(index);
    } finally {
      setSeeking(false);
    }
  };

  return (
    <Page>
      <div className="mb-3">
        <Link
          to="/trophies"
          className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-xs font-medium text-fg-2 hover:bg-surface-2 hover:text-fg"
        >
          <ArrowLeft size={14} aria-hidden />
          {t('consistency.trophy.back')}
        </Link>
      </div>
      {/* only without a loaded page: a failed "Show more" or background refetch keeps the trophy and its list */}
      {q.error && !first ? (
        <ErrorState error={q.error} />
      ) : !first || !last ? (
        <div className="space-y-4">
          <Skeleton className="h-40 rounded-card" />
          <Skeleton className="h-96 rounded-card" />
        </div>
      ) : (
        <div className="space-y-4">
          <TrophyHeader a={first.achievement} />
          <Card>
            <CardHeader
              title={trophyListTitle(t, lang, first)}
              icon={ListOrdered}
              actions={
                first.earningIndex !== null &&
                first.earningIndex > 0 && (
                  <Button size="sm" variant="ghost" icon={Trophy} loading={seeking} onClick={() => void seek(first.earningIndex!)}>
                    {t('consistency.trophy.showEarning')}
                  </Button>
                )
              }
            />
            <p className="-mt-2 mb-3 text-xs text-fg-3">{listNote(t, first)}</p>
            {(first.achievement.group === 'rings' || first.unit === 'challenge') && (
              <p className="-mt-1 mb-3 flex items-start gap-1.5 text-xs text-fg-3">
                <Info size={14} className="mt-px shrink-0" aria-hidden />
                {t(first.unit === 'challenge' ? 'consistency.trophy.challengesNote' : 'consistency.trophy.ringsNote')}
              </p>
            )}
            {first.total === 0 ? (
              <EmptyState className="py-6" icon={Trophy} title={trophyEmptyText(t, lang, first)} />
            ) : (
              <ol className="divide-y divide-border">
                {pages.flatMap((p) =>
                  p.items.map((e, i) => <EntryRow key={`${p.offset + i}`} d={first} e={e} n={p.offset + i + 1} />),
                )}
              </ol>
            )}
            {q.error && <ErrorState className="mt-3" error={q.error} />}
            {q.hasNextPage ? (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
                <Button size="sm" loading={q.isFetchingNextPage} onClick={() => void more()}>
                  {q.isFetchNextPageError
                    ? t('common.retry')
                    : t('consistency.trophy.showMore', { count: trophyMoreCount(last) })}
                </Button>
                <span className="text-xs tabular text-fg-3">{t('consistency.trophy.shownOf', { shown, total: last.total })}</span>
              </div>
            ) : (
              q.error && (
                <div className="mt-3 flex justify-center">
                  <Button size="sm" loading={q.isRefetching} onClick={() => void q.refetch()}>
                    {t('common.retry')}
                  </Button>
                </div>
              )
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}

const shownCount = (pages: TrophyDetail[]) => pages.reduce((n, p) => n + p.items.length, 0);

/** Element id of the entry at a position of the list (0 = first). */
const entryId = (index: number) => `trophy-entry-${index}`;

/** The rule behind the list, and that hidden activities and duplicates never count (activity lists). */
function listNote(t: TFunction, d: TrophyDetail): string {
  const rule = t(`consistency.trophy.rules.${d.achievement.kind}`);
  const withActivities = d.achievement.group !== 'rings' && d.unit !== 'challenge';
  return withActivities ? `${rule} ${t('consistency.trophy.hiddenNote')}` : rule;
}

/** The trophy: medallion, title, tier and group, the rule, and the day + activity that earned it or the progress. */
function TrophyHeader({ a }: { a: Achievement }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const title = achievementTitle(a, t, fmt, lang);
  const tier = t(`consistency.trophies.tiers.${a.tier}`);
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center">
        <Medallion
          tier={a.tier}
          icon={achievementIcon(a)}
          locked={!a.earned}
          size={88}
          label={`${tier}: ${a.earned ? t('consistency.trophies.earned') : t('consistency.trophies.locked')}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
            {a.isNew && <Badge tone="accent">{t('consistency.trophies.new')}</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-fg-3">
            {tier} · {t(`consistency.trophies.groups.${a.group}`)}
          </p>
          <p className="mt-2 text-sm text-fg-2">{achievementDesc(a, t, fmt, lang)}</p>
          {a.earned ? (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Badge tone="good" icon={CircleCheck}>
                {t('consistency.trophy.earnedOn', { date: fmt.day(a.earnedDay!, 'day') })}
              </Badge>
              {a.workout && (
                <Link to={`/activities/${a.workout.id}`} className="min-w-0 truncate font-medium text-accent-fg hover:underline">
                  {workoutTitle(a.workout, lang)}
                </Link>
              )}
            </div>
          ) : (
            <div className="mt-3 max-w-md">
              <div className="mb-1 text-xs font-medium text-fg-2">{t('consistency.trophy.notEarned')}</div>
              <ProgressBar value={a.threshold ? a.progress / a.threshold : 0} height={8} color="var(--axis)" label={title} />
              <div className="mt-1 text-xs tabular text-fg-3">{achievementProgress(a, t, fmt)}</div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/**
 * One entry: its position, what it is (activity, day, week, weekend, challenge), its activities and what makes it count.
 * A memo: "Show more" renders only the new rows (the first page and the entries shown keep their identity).
 */
const EntryRow = memo(function EntryRow({ d, e, n }: { d: TrophyDetail; e: TrophyEntry; n: number }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const kind = d.achievement.kind;
  const value = trophyEntryValue(kind, e, fmt, lang);
  const total = trophyEntryTotal(kind, e, fmt);
  let label: string | null = null;
  if (d.unit === 'day' || d.unit === 'tri_day') label = fmt.day(e.day, 'weekday');
  else if (d.unit === 'week' || d.unit === 'weekend') label = fmt.dayRange(e.day, e.endDay);
  else if (d.unit === 'challenge' && e.challenge)
    label = `${challengeTitle(e.challenge, t, fmt)} · ${fmt.day(`${e.day.slice(0, 7)}-01`, 'month')}`;
  return (
    <li
      id={entryId(n - 1)}
      // the entry that earned the trophy takes the focus after "Show where you earned it"
      tabIndex={e.earning ? -1 : undefined}
      className={cn('flex min-w-0 gap-3 py-2.5', e.earning && '-mx-2 rounded-control bg-accent-soft/60 px-2 sm:-mx-3 sm:px-3')}
    >
      <span className="w-7 shrink-0 pt-0.5 text-right text-xs tabular text-fg-3 sm:w-9">{fmt.int(n)}</span>
      <div className="min-w-0 flex-1 space-y-1.5">
        {label && <div className="text-sm font-medium text-fg">{label}</div>}
        {d.unit === 'challenge' && (
          <div className="text-xs text-fg-3">{t('consistency.challenges.completedOn', { date: fmt.day(e.day, 'day') })}</div>
        )}
        {e.activities.map((a, i) => (
          <ActivityLine key={`${a.id}:${i}`} a={a} />
        ))}
        {e.earning && (
          <Badge tone="accent" icon={Trophy}>
            {t('consistency.trophy.earning')}
          </Badge>
        )}
      </div>
      {(value || total) && (
        <div className="shrink-0 text-right">
          {value && <div className="text-sm font-medium tabular text-fg">{value}</div>}
          {total && <div className="text-xs tabular text-fg-3">{t('consistency.trophy.soFar', { value: total })}</div>}
        </div>
      )}
    </li>
  );
});

/** An activity of an entry: sport, title (link), start in its own time zone, and the leg that counts. */
function ActivityLine({ a }: { a: TrophyActivity }) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const sport = a.leg?.sport ?? a.sport;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-full text-white" style={{ background: sportColorVar(sport) }}>
        <SportIcon sport={sport} size={14} aria-hidden />
      </span>
      <div className="min-w-0">
        <Link to={`/activities/${a.id}`} className="block truncate text-sm font-medium text-fg hover:text-accent-fg hover:underline">
          {workoutTitle(a, lang)}
        </Link>
        <div className="truncate text-xs text-fg-3">
          {fmt.date(a.startTs, a.tzMin, 'dateTime')}
          {a.leg && ` · ${t('consistency.trophy.leg', { sport: sportLabel(a.leg.sport, lang) })}`}
        </div>
      </div>
    </div>
  );
}
