import { useMemo } from 'react';
import { ArrowDownRight, ArrowUpRight, Trophy } from 'lucide-react';
import type { HealthHighlight } from '@cadence/shared';
import { Badge, cn } from '@/components/ui';
import { speedFormat, useFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { SportIcon, sportLabel } from '@/lib/sports';
import { badgeKey, highlightText, type HighlightFormat } from '../../lib/highlights';
import { useMetricFormat } from '../../lib/metrics';

const unsigned = (s: string) => s.replace(/^[+−±-]/, '');

/** The formatters of the highlight wording (lib/highlights.ts), from the user's units and language. */
export function useHighlightFormat(): HighlightFormat {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const m = useMetricFormat();
  return useMemo(() => {
    const pace = speedFormat(fmt, 'run');
    return {
      t,
      value: (metric, v) => m.value(metric, v),
      diff: (metric, d) => unsigned(m.delta(metric, d).text),
      pace: (mps) => fmt.pace(mps, 'run'),
      paceDiff: (a, b) => unsigned(pace.delta(a, b)),
      distance: (meters) => fmt.distance(meters),
      duration: (s) => fmt.durationShort(s),
      pct: (x) => fmt.pct(x),
      day: (d) => fmt.dayHint(d),
      range: (from, to) => fmt.dayRange(from, to),
      weight: (kg) => fmt.weight(kg),
      sport: (s) => sportLabel(s, lang),
    };
  }, [t, lang, fmt, m]);
}

function HighlightIcon({ h }: { h: HealthHighlight }) {
  if (h.kind === 'best')
    return (
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-fg">
        <Trophy size={13} aria-hidden />
      </span>
    );
  if (h.kind === 'volume')
    return (
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-2">
        <SportIcon sport={String(h.values.sport ?? h.key)} size={13} />
      </span>
    );
  const up = h.message === 'deviationAbove' || h.message === 'trendUp';
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface-2',
        h.tone === 'good' ? 'text-good-fg' : h.tone === 'bad' ? 'text-critical-fg' : 'text-fg-3',
      )}
    >
      <Icon size={14} aria-hidden />
    </span>
  );
}

/** Highlights as sentences with an icon (direction and whether it is good news) and a quieter detail line. */
export function HighlightList({ items, className }: { items: HealthHighlight[]; className?: string }) {
  const f = useHighlightFormat();
  if (!items.length) return null;
  return (
    <ul className={cn('divide-y divide-border', className)}>
      {items.map((h) => {
        const { text, detail } = highlightText(f, h);
        const badge = badgeKey(h);
        return (
          <li key={h.id} className="flex items-start gap-2.5 py-2 text-sm">
            <HighlightIcon h={h} />
            <span className="min-w-0 flex-1">
              <span className="block text-fg">
                {text}
                {badge && (
                  <Badge tone="accent" className="ml-1.5 align-text-bottom">
                    {f.t(badge)}
                  </Badge>
                )}
              </span>
              {detail && <span className="block text-xs text-fg-3">{detail}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
