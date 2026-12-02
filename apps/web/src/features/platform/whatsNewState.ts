import { useEffect, useState } from 'react';
import type { Achievement, ImportHighlight, ImportJob, ImportSummary } from '@cadence/shared';
import { storage } from '@/lib/storage';

const SEEN_KEY = 'cadence.whatsNew.seen';
const WHATS_NEW_SEEN_EVENT = 'cadence:whats-new-seen';

/** Id of the import whose summary the user has already seen (per browser). */
export const seenSummaryId = (): string | null => storage.get(SEEN_KEY);

export function markSummarySeen(jobId: string): void {
  if (storage.get(SEEN_KEY) === jobId) return;
  storage.set(SEEN_KEY, jobId);
  window.dispatchEvent(new Event(WHATS_NEW_SEEN_EVENT));
}

/** The newest finished import with a summary (jobs come newest first). */
export function latestSummaryJob(jobs: ImportJob[]): (ImportJob & { stats: { summary: ImportSummary } }) | null {
  const job = jobs.find((j) => j.kind === 'import' && j.status === 'done');
  return job?.stats.summary ? (job as ImportJob & { stats: { summary: ImportSummary } }) : null;
}

/**
 * The feature sections of a summary, in registry order: each feature with a `whatsNew` component and highlights of
 * its own. Also for an import without new activities (health bests and highlights, trophies of the rings).
 */
export function summarySections<C>(
  highlights: readonly ImportHighlight[],
  modules: readonly { name: string; whatsNew?: C }[],
): { name: string; Component: C; items: ImportHighlight[] }[] {
  return modules.flatMap((f) => {
    const items = highlights.filter((h) => h.feature === f.name);
    return f.whatsNew && items.length ? [{ name: f.name, Component: f.whatsNew, items }] : [];
  });
}

/**
 * Personal records (rank 1) and trophies of a summary, for the short sidebar note. `trophies`: the ones the What's new
 * card shows (those still earned now, see the consistency feature's useWhatsNewTrophies); else the summary's own.
 */
export function summaryCounts(
  s: ImportSummary,
  trophies?: readonly Pick<Achievement, 'key'>[],
): { records: number; trophies: number } {
  return {
    records: s.highlights.filter((h) => h.kind === 'record' && h.data.rank === 1).length,
    trophies: trophies?.length ?? s.highlights.filter((h) => h.kind === 'trophy').length,
  };
}

/** The id of the seen summary, updated when another component marks one as seen. */
export function useSeenSummaryId(): string | null {
  const [seen, setSeen] = useState(seenSummaryId);
  useEffect(() => {
    const on = () => setSeen(seenSummaryId());
    window.addEventListener(WHATS_NEW_SEEN_EVENT, on);
    return () => window.removeEventListener(WHATS_NEW_SEEN_EVENT, on);
  }, []);
  return seen;
}
