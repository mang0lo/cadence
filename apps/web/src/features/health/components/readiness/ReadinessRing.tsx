import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import type { ReadinessBand, ReadinessDay } from '@cadence/shared';
import { Badge, cn } from '@/components/ui';
import { useT } from '@/lib/i18n';
import { BAND_STYLE, reasonSign, useReadinessFormat } from '../../lib/readiness';
import { ScoreRing } from '../ScoreRing';

/** Readiness score ring: the fill carries the band's status color. */
export function ReadinessRing({ score, band, size = 140 }: { score: number; band: ReadinessBand; size?: number }) {
  const t = useT();
  return (
    <ScoreRing
      score={score}
      color={BAND_STYLE[band].color}
      size={size}
      label={t('health.readiness.ringLabel', { score, band: t(`health.readiness.bands.${band}`) })}
      caption={t('health.readiness.outOf')}
    />
  );
}

/** Band as a status badge: icon + label, never color alone. */
export function ReadinessBandBadge({ band, className }: { band: ReadinessBand; className?: string }) {
  const t = useT();
  const s = BAND_STYLE[band];
  return (
    <Badge tone={s.tone} icon={s.icon} className={className}>
      {t(`health.readiness.bands.${band}`)}
    </Badge>
  );
}

/** The day's notable reasons, most important first, each with a direction icon. */
export function ReasonList({ day, max = 4, className }: { day: ReadinessDay; max?: number; className?: string }) {
  const rf = useReadinessFormat();
  const items = day.reasons.slice(0, max);
  if (!items.length) return null;
  return (
    <ul className={cn('space-y-1', className)}>
      {items.map((code) => {
        const sign = reasonSign(day, code);
        const Icon = code === 'capped' ? AlertTriangle : code === 'allNormal' ? CheckCircle2 : sign > 0 ? ArrowUpRight : ArrowDownRight;
        return (
          <li key={code} className="flex items-start gap-1.5 text-xs text-fg-2">
            <Icon
              size={14}
              aria-hidden
              className={cn(
                'mt-px shrink-0',
                code === 'allNormal' ? 'text-good-fg' : sign > 0 ? 'text-good-fg' : sign < 0 ? 'text-critical-fg' : 'text-fg-3',
              )}
            />
            <span>{rf.reason(code)}</span>
          </li>
        );
      })}
    </ul>
  );
}
