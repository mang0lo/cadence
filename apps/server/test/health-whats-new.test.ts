import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeHealthHighlight, encodeHealthHighlight, type HealthHighlight, type ImportHighlight } from '@cadence/shared';
import { run } from '../src/db/db';
import { healthWhatsNew } from '../src/features/health/whats-new';
import { importSummary } from '../src/import/summary';
import { addDays } from '../src/lib/time';
import { createHealthFixture, ts, type HealthFixture } from './health-fixture';

/**
 * "What's new" of the health feature: after an import that brought Apple Health records newer than the previous
 * export, the bests the new data set and the current highlights — also when the import added no activities.
 */
let fx: HealthFixture;
const D = '2026-06-30';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const noise = (i: number) => (((i * 7) % 5) - 2) / 2;
let jobSeq = 0;

/** A finished import job of an Apple Health export taken at `exportDate` (Apple's format). */
function exportJob(exportDate: string) {
  run(
    fx.db,
    `INSERT INTO import_jobs (id, athlete_id, kind, status, stats, created_at, finished_at)
     VALUES (?, 1, 'import', 'done', ?, unixepoch(), unixepoch())`,
    [`job-${++jobSeq}`, JSON.stringify({ exportDate })],
  );
}

const whatsNew = (initial = false): HealthHighlight[] =>
  healthWhatsNew({ db: fx.db, athleteId: 1, workoutIds: [], since: 0, initial }).map((h) => decodeHealthHighlight(h.data)!);

beforeAll(async () => {
  fx = await createHealthFixture();
  fx.T.rhr = fx.addType(1, RHR, 'quantity', 'count/min', 'avg');
  // a year of resting HR around 55; the last three weeks 5 bpm lower, lowest at the end
  for (let i = 0; i < 365; i++) fx.daily(RHR, addDays(D, -i), i < 21 ? 50 + i * 0.05 : 55 + noise(i));
  fx.rec(fx.T.rhr!, `${D}T07:00:00+02:00`, `${D}T07:00:00+02:00`, { value: 50, tz: 120 });
  fx.refreshStats();
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe("health: what's new after an import", () => {
  it('lists the highlights after the first export, but no bests: everything would be new', () => {
    const items = whatsNew();
    expect(items.map((h) => h.id)).toEqual(['deviation:restingHr']);
    expect(items[0]).toMatchObject({ kind: 'deviation', message: 'deviationBelow', values: { weeks: 3 } });
    // a first import with activities: nothing, like every other feature
    expect(whatsNew(true)).toEqual([]);
  });

  it('lists the bests the new data set, with the best before', () => {
    // the previous export was taken a week ago at noon: its last complete day is the day before
    exportJob('2026-06-23 12:00:00 +0200');
    const items = whatsNew();
    expect(items.map((h) => h.id)).toEqual(['best:restingHr7d', 'deviation:restingHr']);
    const best = items[0]!;
    expect(best).toMatchObject({ kind: 'best', message: 'best', key: 'restingHr7d', day: D, tone: 'good' });
    expect(Number(best.values.value)).toBeCloseTo(50.15, 6);
    // the lowest week up to 2026-06-22: days 8–14 before the end
    expect(Number(best.values.previous)).toBeCloseTo(50.55, 6);
  });

  it('has no news when the import brought no newer Apple Health records', () => {
    // an unchanged re-import (or FIT files): no record of a day after the previous export
    exportJob('2026-06-30 06:00:00 +0200');
    expect(whatsNew()).toEqual([]);
    run(fx.db, "DELETE FROM import_jobs WHERE stats LIKE '%2026-06-30 06:00%'");
  });

  it('is asked for by the import summary also without new activities', () => {
    const s = importSummary(fx.db, 1, [], ts(`${D}T12:00:00Z`));
    expect(s).toMatchObject({ count: 0, initial: false, sports: [], latest: [] });
    const health = s.highlights.filter((h: ImportHighlight) => h.feature === 'health');
    expect(health.map((h) => h.kind)).toEqual(['best', 'deviation']);
    expect(health.every((h) => h.workoutId === null && decodeHealthHighlight(h.data) !== null)).toBe(true);
  });

  it("does not list a best of the previous export's own day again", () => {
    // export N, taken on D at 21:30 (D not complete yet), listed the 7-day low that ends on D
    const best = whatsNew().find((h) => h.id === 'best:restingHr7d')!;
    expect(best.day).toBe(D);
    const summary = { count: 0, initial: false, sports: [], fromDay: null, toDay: null, latest: [] };
    const listed = { feature: 'health', kind: 'best', workoutId: null, data: encodeHealthHighlight(best) };
    run(
      fx.db,
      `INSERT INTO import_jobs (id, athlete_id, kind, status, stats, created_at, finished_at)
       VALUES ('job-n', 1, 'import', 'done', ?, unixepoch(), unixepoch())`,
      [JSON.stringify({ exportDate: `${D} 21:30:00 +0200`, summary: { ...summary, highlights: [listed] } })],
    );
    // the next export brings a week of higher values: the low that ends on D stays the best
    for (let i = 1; i <= 7; i++) fx.daily(RHR, addDays(D, i), 56);
    fx.rec(fx.T.rhr!, `${addDays(D, 7)}T07:00:00+02:00`, `${addDays(D, 7)}T07:00:00+02:00`, { value: 56, tz: 120 });
    fx.refreshStats();
    expect(whatsNew().map((h) => h.id)).not.toContain('best:restingHr7d');
    // N's summary without it (an older version, or N did not list it): a best of N's incomplete day is news
    run(fx.db, "UPDATE import_jobs SET stats = json_remove(stats, '$.summary') WHERE id = 'job-n'");
    expect(whatsNew().map((h) => h.id)).toContain('best:restingHr7d');
  });
});
