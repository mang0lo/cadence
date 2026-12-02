/**
 * A synthetic ski day (test/ski-fixture.ts: alpine skiing at Schladming, five lift rides, five runs) for a browser
 * check, imported into a COPY of a database — never into the repository's data or the configured data folder:
 *
 *   cd apps/server && npx tsx scripts/dev/ski-day.ts --db <copy>/cadence.db [--date YYYY-MM-DD] [--out <folder>]
 *
 * Writes the day as an Apple Health export folder (to --out, else a new temporary folder) the way the Workout app
 * records skiing (its ascent and distance count the lift rides) and imports it with the server's own import, which
 * keeps whatever the database holds. Without --db it only writes the export. The day starts at 09:00 CET on --date;
 * by default on the latest day before today without another workout at that time (its heart rate and power records
 * would mix into the ski day).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { migrateAll } from '../../src/app';
import { loadConfig } from '../../src/config';
import { all, get, openDb } from '../../src/db/db';
import { executeJob } from '../../src/import/run-job';
import { emptyStats } from '../../src/import/writer';
import { skiDay, writeSkiExport } from '../../test/ski-fixture';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const { values } = parseArgs({ options: { db: { type: 'string' }, date: { type: 'string' }, out: { type: 'string' } } });
const base = process.env.INIT_CWD ?? process.cwd();

const inside = (file: string, dir: string) => {
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const dbPath = values.db ? path.resolve(base, values.db) : null;
if (dbPath) {
  const repoData = path.resolve(import.meta.dirname, '../../../../data');
  for (const dir of [repoData, loadConfig().dataDir])
    if (inside(dbPath, dir)) fail(`Refusing to write into ${dir}: copy the database to another folder first.`);
}

const db = dbPath ? openDb(dbPath) : null;
if (db) migrateAll(db);
const probe = skiDay();
/** Workouts within 15 minutes of a ski day starting at `startTs`. */
const clashes = (startTs: number) =>
  db
    ? all<{ id: number; sport: string }>(db, 'SELECT id, sport FROM workouts WHERE start_ts < ? AND end_ts > ?', [
        startTs + (probe.endTs - probe.startTs) + 900,
        startTs - 900,
      ])
    : [];
const dayStart = (d: string) => Date.parse(`${d}T08:00:00Z`) / 1000;
const daysAgo = (k: number) => new Date(Date.now() - k * 86_400_000).toISOString().slice(0, 10);
let date = values.date;
for (let k = 1; !date && k <= 366; k++) if (!clashes(dayStart(daysAgo(k))).length) date = daysAgo(k);
date ??= daysAgo(1);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(dayStart(date))) fail(`--date ${date}: expected YYYY-MM-DD`);
const clash = clashes(dayStart(date));
if (clash.length)
  console.warn(
    `Warning: ${clash.map((w) => `workout ${w.id} (${w.sport})`).join(', ')} at the same time: its heart rate and power ` +
      'records mix into the ski day. Pick another --date.',
  );

const day = skiDay({ startTs: dayStart(date) });
const out = values.out ? path.resolve(base, values.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-ski-day-'));
const folder = writeSkiExport(out, day);
const { truth } = day;
console.log(`Ski day ${date} (09:00–${new Date((day.endTs + 3600) * 1000).toISOString().slice(11, 16)} CET) → ${folder}`);
console.log(
  `  ${truth.lifts} lift rides (${Math.round(truth.liftGainM)} m up), ${truth.runs} runs (${Math.round(truth.descentM)} m down, ` +
    `${(truth.runDistanceM / 1000).toFixed(1)} km), climbed outside lifts ${Math.round(truth.climbM)} m`,
);
if (!db) {
  console.log('No --db given: import the folder with  npm run import -- <folder> --db <copy of a database>');
  process.exit(0);
}

await executeJob(
  db,
  { id: 'ski-day', kind: 'import', athleteId: 1, sourcePath: folder, options: { origin: 'cli' } },
  { progress: () => {}, checkCancelled: () => {}, log: () => {} },
  emptyStats(),
);
const w = get<{ id: number; distance_m: number; moving_s: number; elevation_gain_m: number; elevation_loss_m: number }>(
  db,
  `SELECT id, distance_m, moving_s, elevation_gain_m, elevation_loss_m FROM workouts
   WHERE sport = 'alpine_ski' AND start_ts = ? ORDER BY id DESC LIMIT 1`,
  [day.startTs],
);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
if (!w) fail('The import ran, but the ski day is not in the database.');
console.log(
  `Imported into ${dbPath}: workout ${w.id} (/activities/${w.id}) — ${(w.distance_m / 1000).toFixed(1)} km, ` +
    `moving ${Math.round(w.moving_s / 60)} min, gain ${Math.round(w.elevation_gain_m)} m, descent ${Math.round(w.elevation_loss_m)} m`,
);
