import { encodeHealthHighlight, type HealthHighlight, type ImportHighlight } from '@cadence/shared';
import { lastAppleExport, lastCompleteDay, lastRecord } from '../../core/coverage';
import type { WhatsNewInput } from '../types';
import { betterBest, computeBests, loadBestsInput } from './bests';
import { bestHighlight, buildHighlights } from './findings';

const toImport = (h: HealthHighlight): ImportHighlight => ({
  feature: 'health',
  kind: h.kind,
  workoutId: null,
  data: encodeHealthHighlight(h),
});

/**
 * "What's new" after an import, also one without new activities: the health bests the new data set and the current
 * highlights. Only when the import brought Apple Health records of a day after the previous export (the running import
 * is not done yet, so lastAppleExport is the one before it): FIT files and an unchanged re-import bring no health news.
 * New bests are better than the best of the data up to the last complete day of the previous export; the first
 * export has no "before", so it lists the highlights only (and a first import with activities nothing, like the
 * other features).
 */
export function healthWhatsNew({ db, athleteId, initial }: WhatsNewInput): ImportHighlight[] {
  if (initial) return [];
  const apple = lastRecord(db, athleteId, 'apple');
  if (!apple) return [];
  const prev = lastAppleExport(db, athleteId);
  // by day: an export holds the samples that began before it was taken, sleep that ends after it included
  if (prev && apple.day <= prev.day) return [];
  const { asOf, highlights } = buildHighlights(db, athleteId, { bests: false });
  if (!asOf) return [];
  const bests: HealthHighlight[] = [];
  if (prev) {
    const cutoff = lastCompleteDay(prev);
    const input = loadBestsInput(db, athleteId, asOf);
    const before = new Map(computeBests(input, cutoff).map((b) => [b.key, b]));
    for (const b of computeBests(input)) {
      const old = before.get(b.key);
      if (old && b.day > cutoff && betterBest(b.key, b.value, old.value)) bests.push(bestHighlight(b, old.value));
    }
  }
  return [...bests, ...highlights].map(toImport);
}
