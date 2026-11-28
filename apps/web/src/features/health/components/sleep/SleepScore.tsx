import { Gauge } from 'lucide-react';
import type { SleepScore, SleepScoreBand } from '@cadence/shared';
import { Badge, Card, CardHeader, ProgressBar } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { SCORE_BAND_STYLE, bedtimeShift, scoreBand, scoreParts } from '../../lib/sleepScore';
import { wrapMinutes } from '../../lib/sleep';
import { ScoreRing } from '../ScoreRing';

/** Sleep score ring: the fill carries the band's status color. Light module (no charts) – the dashboard uses it too. */
export function SleepScoreRing({ score, band, size = 104 }: { score: number; band: SleepScoreBand; size?: number }) {
  const t = useT();
  return (
    <ScoreRing
      score={score}
      color={SCORE_BAND_STYLE[band].color}
      size={size}
      label={t('health.sleep.score.ringLabel', { score, band: t(`health.sleep.score.bands.${band}`) })}
      caption={t('health.sleep.score.outOf')}
    />
  );
}

/** Band as a status badge: icon + label, never color alone. */
export function SleepScoreBadge({ band, className }: { band: SleepScoreBand; className?: string }) {
  const t = useT();
  const s = SCORE_BAND_STYLE[band];
  return (
    <Badge tone={s.tone} icon={s.icon} className={className}>
      {t(`health.sleep.score.bands.${band}`)}
    </Badge>
  );
}

/** The explanation under each part: the numbers it was judged on. */
function useDetail() {
  const t = useT();
  const fmt = useFormat();
  const clock = (offsetMin: number) => fmt.time(wrapMinutes(offsetMin) * 60, 0);
  return (s: SleepScore, key: 'duration' | 'bedtime' | 'interruptions'): string => {
    if (key === 'duration') {
      return t('health.sleep.score.duration', {
        asleep: fmt.durationShort(s.duration.asleepS),
        goal: fmt.durationShort(s.duration.goalS),
      });
    }
    if (key === 'bedtime') {
      const b = s.bedtime!;
      const shift = bedtimeShift(b.bedtimeMin, b.usualMin);
      if (b.deviationMin <= 15) return t('health.sleep.score.bedtimeUsual', { time: clock(b.bedtimeMin) });
      return t(shift > 0 ? 'health.sleep.score.bedtimeLater' : 'health.sleep.score.bedtimeEarlier', {
        time: clock(b.bedtimeMin),
        diff: fmt.durationShort(Math.abs(shift) * 60),
        usual: clock(b.usualMin),
      });
    }
    const i = s.interruptions;
    const awake = t('health.sleep.score.awake', { time: fmt.durationShort(i.awakeS) });
    return i.awakenings === null ? awake : `${t('health.sleep.score.awakenings', { count: i.awakenings })} · ${awake}`;
  };
}

/** Score of one night: ring, band and the three parts with what they were judged on. */
export function SleepScoreCard({ score: s }: { score: SleepScore }) {
  const t = useT();
  const detail = useDetail();
  const parts = scoreParts(s);
  return (
    <Card className="@container">
      <CardHeader title={t('health.sleep.score.title')} subtitle={t('health.sleep.score.subtitle')} icon={Gauge} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-5 @lg:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex items-center gap-4">
          <SleepScoreRing score={s.score} band={s.band} />
          <SleepScoreBadge band={s.band} />
        </div>
        <ul className="min-w-0 space-y-3 @lg:border-l @lg:border-border @lg:pl-6">
          {parts.map((p) => {
            const label = t(`health.sleep.score.parts.${p.key}`);
            const points = t('health.sleep.score.points', { points: p.points, max: p.max });
            return (
              <li key={p.key} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium text-fg">{label}</span>
                  <span className="shrink-0 text-xs text-fg-2 tabular">{points}</span>
                </div>
                <ProgressBar
                  value={p.max ? p.points / p.max : 0}
                  height={6}
                  color={SCORE_BAND_STYLE[scoreBand(p.max ? (p.points / p.max) * 100 : 0)].color}
                  className="mt-1"
                  label={`${label}: ${points}`}
                />
                <p className="mt-1 text-xs text-fg-3">{detail(s, p.key)}</p>
              </li>
            );
          })}
          {s.bedtimeMissing && (
            <li className="text-xs text-fg-3">
              <span className="font-medium text-fg-2">{t('health.sleep.score.parts.bedtime')}</span>
              {' · '}
              {t(s.bedtimeMissing === 'untimed' ? 'health.sleep.score.bedtimeUntimed' : 'health.sleep.score.bedtimeBaseline')}
            </li>
          )}
        </ul>
      </div>
    </Card>
  );
}
