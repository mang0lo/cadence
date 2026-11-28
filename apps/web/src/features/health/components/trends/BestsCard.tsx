import { Activity, Footprints, Gauge, HeartPulse, Moon, Scale, Trophy, type LucideIcon } from 'lucide-react';
import type { HealthBestKey, HealthBestsResponse } from '@cadence/shared';
import { Card, CardHeader, ErrorState, Skeleton } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { bestDetail, bestValue } from '../../lib/highlights';
import { useHighlightFormat } from './HighlightList';

const ICONS: Record<HealthBestKey, LucideIcon> = {
  restingHr7d: HeartPulse,
  hrv7d: Activity,
  vo2max: Gauge,
  stepStreak: Footprints,
  sleepStreak: Moon,
  weightMilestone: Scale,
};

/**
 * Health bests over the whole history: the lowest 7-day resting heart rate, the highest 7-day HRV and VO₂max, the
 * longest step and sleep streaks and the latest weight milestone.
 */
export function BestsCard() {
  const t = useT();
  const f = useHighlightFormat();
  const q = useApi<HealthBestsResponse>(['health', 'bests'], '/health/bests', undefined, { staleTime: 60_000 });

  return (
    <Card>
      <CardHeader title={t('health.bests.title')} subtitle={t('health.bests.subtitle')} icon={Trophy} />
      {q.isLoading ? (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : !q.data?.bests.length ? (
        <p className="text-sm text-fg-3">{t('health.bests.empty')}</p>
      ) : (
        // one column beside the Trends card, several below it
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-x-6 gap-y-4">
          {q.data.bests.map((b) => {
            const Icon = ICONS[b.key];
            return (
              <li key={b.key} className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-fg">
                  <Icon size={14} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-fg-3">{t(`health.bests.names.${b.key}`)}</div>
                  <div className="text-sm font-semibold text-fg">{bestValue(f, b)}</div>
                  <div className="text-xs text-fg-3">{bestDetail(f, b)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
