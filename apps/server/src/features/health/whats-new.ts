import { decodeHealthHighlight, encodeHealthHighlight, type HealthHighlight, type ImportHighlight } from '@cadence/shared';
import { lastAppleExport, lastCompleteDay, lastRecord, type DataMoment } from '../../core/coverage';
import { all, type Db } from '../../db/db';
import { parseAppleDate } from '../../import/dates';
import type { WhatsNewInput } from '../types';
import { betterBest, computeBests, loadBestsInput } from './bests';
import { bestHighlight, buildHighlights } from './findings';

const toImport = (h: HealthHighlight): ImportHighlight => ({
  feature: 'health',
  kind: h.kind,
  workoutId: null,
  data: encodeHealthHighlight(h),
});

const bestId = (key: string, day: string, value: unknown) => `${key}|${day}|${String(value)}`;

/**
 * The health bests the "What's new" of the previous export listed (key, day, value; several jobs of the same export
 * are merged). A best of that export's own day counts as new again next time — the day was not complete then — but
 * when it was listed already and nothing changed, it is no news the second time.
 */
function bestsListedWith(db: Db, athleteId: number, prev: DataMoment): Set<string> {
  const out = new Set<string>();
  for (const r of all<{ d: unknown; h: unknown }>(
    db,
    `SELECT d, h FROM (
       SELECT CASE WHEN json_valid(stats) THEN json_extract(stats, '$.exportDate') END AS d,
              CASE WHEN json_valid(stats) THEN json_extract(stats, '$.summary.highlights') END AS h
       FROM import_jobs WHERE athlete_id = ? AND kind = 'import' AND status = 'done')
     WHERE d IS NOT NULL AND h IS NOT NULL`,
    [athleteId],
  )) {
    if (typeof r.d !== 'string' || typeof r.h !== 'string' || parseAppleDate(r.d)?.ts !== prev.ts) continue;
    let items: unknown;
    try {
      items = JSON.parse(r.h);
    } catch {
      continue;
    }
    if (!Array.isArray(items)) continue;
    for (const it of items as Partial<ImportHighlight>[]) {
      if (it?.feature !== 'health' || it.kind !== 'best' || !it.data || typeof it.data !== 'object') continue;
      const h = decodeHealthHighlight(it.data);
      if (h) out.add(bestId(h.key, h.day, h.values.value));
    }
  }
  return out;
}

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
    const listed = bestsListedWith(db, athleteId, prev);
    for (const b of computeBests(input)) {
      const old = before.get(b.key);
      if (old && b.day > cutoff && betterBest(b.key, b.value, old.value) && !listed.has(bestId(b.key, b.day, b.value)))
        bests.push(bestHighlight(b, old.value));
    }
  }
  return [...bests, ...highlights].map(toImport);
}
