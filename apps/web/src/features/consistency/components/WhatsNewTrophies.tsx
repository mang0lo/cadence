import { Link } from 'react-router';
import { Award } from 'lucide-react';
import { useFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import type { WhatsNewProps } from '../../types';
import { useWhatsNewTrophies } from '../whatsNew';
import { Medallion, achievementIcon } from './Medallion';
import { achievementDesc, achievementTitle, TrophyLink } from './TrophyParts';

/**
 * Trophies earned by the new activities (import summary), as far as they still count: a trophy taken away since (the
 * recompute after an update, a hidden activity) is left out, and the others link to a page that shows them earned.
 */
export default function WhatsNewTrophies({ items, endSeenAt }: WhatsNewProps) {
  const { t, lang } = useI18n();
  const fmt = useFormat();
  const trophies = useWhatsNewTrophies(items, endSeenAt);
  if (!trophies.length) return null;
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-3">
          <Award size={14} aria-hidden />
          {t('consistency.whatsNew.trophies', { count: trophies.length })}
        </h3>
        <Link to="/trophies" className="text-xs font-medium text-accent-fg hover:underline">
          {t('consistency.whatsNew.allTrophies')}
        </Link>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {trophies.map((a) => {
          const title = achievementTitle(a, t, fmt, lang);
          return (
            <li key={a.key} className="relative flex min-w-0 items-center gap-3">
              <Medallion tier={a.tier} icon={achievementIcon(a)} size={44} label={title} />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-fg">
                  <TrophyLink a={a}>{title}</TrophyLink>
                </div>
                <div className="line-clamp-2 text-xs text-fg-3">{achievementDesc(a, t, fmt, lang)}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
