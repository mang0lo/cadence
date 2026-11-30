import { useState } from 'react';
import { ArrowDownRight, CableCar, MountainSnow } from 'lucide-react';
import type { ActivityAnalysis, WorkoutDetail } from '@cadence/shared';
import { Card, CardHeader, Table, TD, TH, cn } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { snowRows, snowStats } from '../../lib/display';
import { indexAtTime, type Prepared } from '../../lib/streams';
import { StatList } from '../StatList';

/**
 * Runs and lift rides of a lift-served activity (analysis.snow): the day's key numbers and one row per run and ride
 * (just "Runs" without a lift ride, e.g. a ski tour). A row selects its stretch on the charts and the map.
 */
export function RunsAndLifts({
  w,
  analysis,
  P,
  onSelect,
}: {
  w: WorkoutDetail;
  analysis: ActivityAnalysis | undefined;
  P: Prepared | null;
  onSelect: (s: [number, number] | null) => void;
}) {
  const { t } = useI18n();
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const snow = analysis?.snow;
  if (!snow || (!snow.runs.length && !snow.lifts.length)) return null;
  return (
    <Card className="min-w-0">
      <CardHeader
        title={snow.lifts.length ? t('activities.snow.title') : t('activities.snow.runs')}
        subtitle={t('activities.snow.subtitle', { count: snow.runs.length, descent: fmt.elevation(snow.descentM) })}
        icon={MountainSnow}
      />
      <StatList items={snowStats(snow, fmt, t)} size="sm" className="mb-4" />
      <Table>
        <thead>
          <tr>
            <TH>{t('activities.snow.kind')}</TH>
            <TH>{t('activities.snow.start')}</TH>
            <TH numeric>{t('activities.snow.vertical')}</TH>
            <TH numeric>{t('common.distance')}</TH>
            <TH numeric>{t('activities.snow.time')}</TH>
            <TH numeric>{t('activities.stats.maxSpeed')}</TH>
          </tr>
        </thead>
        <tbody>
          {snowRows(snow).map((r, i) => (
            <tr
              key={i}
              className={cn(P && 'cursor-pointer hover:bg-surface-2/70', active === i && 'bg-accent-soft')}
              onClick={() => {
                if (!P) return;
                setActive(i);
                onSelect([indexAtTime(P, r.startT), indexAtTime(P, r.endT)]);
              }}
            >
              <TD className="whitespace-nowrap">
                {r.kind === 'run' ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-fg">
                    <ArrowDownRight size={14} aria-hidden />
                    {t('activities.snow.run', { n: r.n })}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-fg-3">
                    <CableCar size={14} aria-hidden />
                    {t('activities.snow.lift')}
                  </span>
                )}
              </TD>
              <TD className="whitespace-nowrap">{fmt.time(w.startTs + r.startT, w.tzMin)}</TD>
              <TD numeric className={cn(r.kind === 'lift' && 'text-fg-3')}>
                {r.kind === 'run' ? `↘ ${fmt.elevation(r.descentM)}` : `↗ ${fmt.elevation(r.ascentM)}`}
              </TD>
              <TD numeric>{r.kind === 'run' && r.distanceM !== null ? fmt.distance(r.distanceM, 2) : '–'}</TD>
              <TD numeric className={cn(r.kind === 'lift' && 'text-fg-3')}>
                {fmt.duration(r.kind === 'run' ? r.movingS : r.endT - r.startT)}
              </TD>
              <TD numeric>{r.kind === 'run' && r.maxSpeed ? fmt.pace(r.maxSpeed, w.sport) : '–'}</TD>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="mt-3 border-t border-border pt-2 text-xs text-fg-3">{t('activities.snow.hint')}</p>
    </Card>
  );
}
