import { Link } from 'react-router';
import { HeartPulse } from 'lucide-react';
import { decodeHealthHighlight, type HealthHighlight } from '@cadence/shared';
import { useT } from '@/lib/i18n';
import type { WhatsNewProps } from '../../../types';
import { HighlightList } from './HighlightList';

/** New health bests and the current health highlights (import summary, also after an import without activities). */
export default function WhatsNewHealth({ items }: WhatsNewProps) {
  const t = useT();
  const highlights = items.flatMap((h): HealthHighlight[] => {
    const d = decodeHealthHighlight(h.data);
    return d ? [d] : [];
  });
  if (!highlights.length) return null;
  return (
    <section>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-3">
          <HeartPulse size={14} aria-hidden />
          {t('health.highlights.whatsNew')}
        </h3>
        <Link to="/health" className="text-xs font-medium text-accent-fg hover:underline">
          {t('health.highlights.open')}
        </Link>
      </div>
      <HighlightList items={highlights} />
    </section>
  );
}
