import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeHealthHighlight, type ImportJob } from '@cadence/shared';
import { buildApp, migrateAll } from '../src/app';
import { loadConfig } from '../src/config';
import { openDb, type Db } from '../src/db/db';

/**
 * End to end: two Apple Health exports without workouts. The newer one brings three weeks of a lower resting heart
 * rate: "What's new" lists the new best and the highlight although the import added no activity.
 */
let dir: string;
let db: Db;
let app: FastifyInstance;

const DAY0 = Date.UTC(2025, 5, 1) / 1000; // 2025-06-01
const appleDate = (ts: number) => new Date((ts + 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' +0100';
const noise = (i: number) => (((i * 7) % 5) - 2) / 2;

/** One resting heart rate a day at 07:00 (+01:00) for `days` days; the export is taken the next day at 10:00. */
function exportXml(name: string, days: number, value: (day: number) => number): string {
  const lines: string[] = [];
  for (let d = 0; d < days; d++) {
    const ts = DAY0 + d * 86400 + 6 * 3600;
    lines.push(
      `<Record type="HKQuantityTypeIdentifierRestingHeartRate" sourceName="Watch" unit="count/min" startDate="${appleDate(ts)}" endDate="${appleDate(ts)}" value="${value(d)}"/>`,
    );
  }
  const file = path.join(dir, name);
  fs.writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?>\n<HealthData locale="en_US">\n<ExportDate value="${appleDate(DAY0 + days * 86400 + 9 * 3600)}"/>\n${lines.join('\n')}\n</HealthData>\n`,
  );
  return file;
}

async function importFile(file: string): Promise<ImportJob> {
  const res = await app.inject({ method: 'POST', url: '/api/import/local', payload: { path: file } });
  expect(res.statusCode, res.body).toBeLessThan(300);
  const id = res.json<ImportJob>().id;
  for (;;) {
    const job = (await app.inject({ url: `/api/import/jobs/${id}` })).json<ImportJob>();
    if (['done', 'failed', 'cancelled'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-health-news-'));
  const config = loadConfig({
    CADENCE_DATA_DIR: path.join(dir, 'data'),
    CADENCE_MODE: 'dev',
    CADENCE_ALLOW_LOCAL_IMPORT: '1',
    LOG_LEVEL: 'silent',
  });
  db = openDb(config.dbPath);
  migrateAll(db);
  app = await buildApp(config, db, { jobRunner: 'inline' });
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
  db?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("what's new after an import of health records only", () => {
  // 300 days around 55 bpm; the newer export adds 30 days, the last 21 of them around 50 bpm
  const usual = (d: number) => 55 + noise(d);
  const lower = (d: number) => (d >= 309 ? 50 + (329 - d) * 0.05 : usual(d));

  it('lists nothing for the first export of a year of usual values', async () => {
    const job = await importFile(exportXml('first.xml', 300, usual));
    expect(job.status).toBe('done');
    expect(job.stats.summary).toMatchObject({ count: 0, highlights: [] });
  });

  it('lists the new best and the highlight of the newer export', async () => {
    const job = await importFile(exportXml('second.xml', 330, lower));
    expect(job.status).toBe('done');
    const s = job.stats.summary!;
    expect(s.count).toBe(0);
    const health = s.highlights.filter((h) => h.feature === 'health').map((h) => decodeHealthHighlight(h.data)!);
    expect(health.map((h) => h.id)).toEqual(['best:restingHr7d', 'deviation:restingHr']);
    expect(Number(health[0]!.values.value)).toBeCloseTo(50.15, 6);
    expect(Number(health[0]!.values.previous)).toBeGreaterThan(53);
    expect(health[1]).toMatchObject({ message: 'deviationBelow', values: { weeks: 3 } });
  });

  it('has no health news for an unchanged re-import', async () => {
    const job = await importFile(exportXml('again.xml', 330, lower));
    expect(job.status).toBe('done');
    expect(job.stats.summary).toMatchObject({ count: 0, highlights: [] });
  });
});
