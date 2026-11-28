import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CalendarRange, Printer } from 'lucide-react';
import type { ReviewPeriod } from '@cadence/shared';
import { Button, Card, EmptyState, ErrorState, Page, PageHeader, SegmentedControl, Skeleton, cn } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { shellInfo } from '@/lib/native';
import { usePeriodReview } from '../api';
import { reviewPath, switchedReviewKey } from '../lib';
import { NoActivities } from '../components/AsOfNote';
import { ComparisonCard, DaysCard, PeriodHero, PeriodSwitcher, SportsCard } from '../components/ReviewParts';
import {
  ExplorerCard,
  FitnessCard,
  GoalsCard,
  HealthCard,
  Highlights,
  RecordsCard,
  RingsCard,
  TrophiesCard,
} from '../components/ReviewSections';

/**
 * Paper is white: while the page prints, the light theme applies (the print stylesheet in styles.css leaves out the
 * app frame). The theme the athlete chose comes back after printing.
 */
function usePrintInLight() {
  useEffect(() => {
    const root = document.documentElement;
    let shown: string | undefined;
    const before = () => {
      shown ??= root.dataset.theme;
      root.dataset.theme = 'light';
    };
    const after = () => {
      if (shown !== undefined) root.dataset.theme = shown;
      shown = undefined;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);
}

/** The Mac app's web view does not print (window.print does nothing there). */
const canPrint = () => typeof window.print === 'function' && shellInfo()?.app !== 'macos';

export default function PeriodReviewPage() {
  const { t } = useI18n();
  const params = useParams();
  const navigate = useNavigate();
  const period: ReviewPeriod = params.period === 'month' ? 'month' : 'week';
  const key = params.key ?? null;
  const q = usePeriodReview(period, key);
  const r = q.data;
  // the previous review stays visible (dimmed) while the next one loads
  const switching = q.isFetching && !!r && (r.period !== period || (key !== null && r.key !== key));
  usePrintInLight();

  return (
    <Page>
      <div className="mx-auto max-w-6xl [print-color-adjust:exact]">
        <PageHeader
          title={t(`consistency.review.title.${period}`)}
          subtitle={t('consistency.review.subtitle')}
          icon={CalendarRange}
          actions={
            <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
              <SegmentedControl
                size="sm"
                label={t('consistency.review.periodLabel')}
                value={period}
                onChange={(p) => navigate(reviewPath(p, r ? switchedReviewKey(r, p) : null))}
                items={[
                  { value: 'week', label: t('consistency.review.period.week') },
                  { value: 'month', label: t('consistency.review.period.month') },
                ]}
              />
              {r && r.period === period && <PeriodSwitcher r={r} onChange={(k) => navigate(reviewPath(period, k))} />}
              {canPrint() && (
                <Button size="sm" icon={Printer} onClick={() => window.print()}>
                  {t('consistency.review.print')}
                </Button>
              )}
            </div>
          }
        />
        {q.error && !switching ? (
          <ErrorState error={q.error} />
        ) : !r ? (
          <div className="space-y-4">
            <Skeleton className="h-64 rounded-card" />
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-64 rounded-card" />
              <Skeleton className="h-64 rounded-card" />
            </div>
          </div>
        ) : (
          <div className={cn('space-y-4 transition-opacity', switching && 'opacity-50')}>
            <PeriodHero r={r} />
            {r.totals.activities === 0 && (
              <Card>
                {r.firstDay ? (
                  <EmptyState icon={CalendarRange} title={t(`consistency.review.empty.${r.period}`)} description={t('consistency.review.emptyHint')} />
                ) : (
                  <NoActivities />
                )}
              </Card>
            )}
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <ComparisonCard r={r} />
              <SportsCard r={r} />
            </div>
            <Highlights r={r} />
            <DaysCard r={r} />
            <div className="grid gap-4 lg:grid-cols-2">
              <RecordsCard r={r} />
              <TrophiesCard r={r} />
              <GoalsCard r={r} />
              <ExplorerCard r={r} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <FitnessCard r={r} />
              <HealthCard r={r} />
            </div>
            <RingsCard r={r} />
          </div>
        )}
      </div>
    </Page>
  );
}
