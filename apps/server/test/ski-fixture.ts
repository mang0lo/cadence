/**
 * A synthetic ski day (alpine skiing at Schladming, Austria) for tests and the browser check
 * (scripts/dev/ski-day.ts): one fix per second with altimeter noise, five lift rides — a gondola, a chairlift three
 * times (once standing still for 100 s), a T-bar — and five runs with a short uphill bit, a hut stop and a long
 * flat traverse. `truth` holds what it is built from.
 */
import fs from 'node:fs';
import path from 'node:path';
import { destination } from '../src/lib/geo';
import type { Track } from '../src/import/track';

export interface SkiLeg {
  kind: 'stand' | 'lift' | 'run';
  /** Seconds, vertical speed (m/s, < 0 = down) and horizontal speed (m/s). */
  s: number;
  vz: number;
  vh: number;
  /** Direction of travel (degrees); runs wiggle around it. */
  heading: number;
  /** Lift legs with the same `ride` are one ride (a chairlift that stops for a while). */
  ride?: number;
}

export interface SkiPoint {
  t: number;
  lat: number;
  lon: number;
  ele: number;
  speed: number;
  course: number;
  hr: number;
}

export interface SkiDay {
  startTs: number;
  endTs: number;
  points: SkiPoint[];
  truth: {
    lifts: number;
    /** Height gained on lifts, climbed outside them, skied down (m). */
    liftGainM: number;
    climbM: number;
    descentM: number;
    /** Horizontal distance outside lifts and on them (m). */
    runDistanceM: number;
    liftDistanceM: number;
    /** Time on lifts (stops included) and moving outside lifts (s). */
    liftS: number;
    movingS: number;
    /** Runs (descents between lifts ≥ 30 m) and the biggest one (m). */
    runs: number;
    maxRunDescentM: number;
  };
}

const GONDOLA = 175;
const CHAIR = 190;
const DOWN = 0;

/** The legs of the day (≈ 70 min from 1100 m, five rides up to 1910 m). */
export const SKI_LEGS: SkiLeg[] = [
  { kind: 'stand', s: 90, vz: 0, vh: 0.3, heading: GONDOLA },
  { kind: 'lift', s: 300, vz: 2.7, vh: 5.4, heading: GONDOLA, ride: 1 },
  { kind: 'stand', s: 60, vz: 0, vh: 0, heading: DOWN },
  { kind: 'run', s: 160, vz: -1.2, vh: 10, heading: DOWN },
  { kind: 'run', s: 20, vz: 0.8, vh: 6, heading: DOWN }, // a short uphill bit
  { kind: 'run', s: 200, vz: -1.3, vh: 11, heading: DOWN },
  { kind: 'stand', s: 40, vz: 0, vh: 0.3, heading: CHAIR },
  { kind: 'lift', s: 240, vz: 1.6, vh: 4.2, heading: CHAIR, ride: 2 },
  { kind: 'run', s: 180, vz: -1.1, vh: 9, heading: DOWN },
  { kind: 'stand', s: 600, vz: 0, vh: 0, heading: DOWN }, // hut
  { kind: 'run', s: 170, vz: -1.2, vh: 10, heading: DOWN },
  { kind: 'stand', s: 30, vz: 0, vh: 0.3, heading: CHAIR },
  { kind: 'lift', s: 120, vz: 1.6, vh: 4.2, heading: CHAIR, ride: 3 },
  { kind: 'lift', s: 100, vz: 0, vh: 0, heading: CHAIR, ride: 3 }, // the chairlift stops
  { kind: 'lift', s: 120, vz: 1.6, vh: 4.2, heading: CHAIR, ride: 3 },
  { kind: 'run', s: 200, vz: -1.15, vh: 10, heading: DOWN },
  { kind: 'lift', s: 230, vz: 0.9, vh: 2.6, heading: 160, ride: 4 }, // T-bar
  { kind: 'run', s: 120, vz: -1, vh: 9, heading: DOWN },
  { kind: 'run', s: 150, vz: -0.08, vh: 6, heading: 300 }, // a long flat traverse
  { kind: 'run', s: 160, vz: -1.4, vh: 12, heading: DOWN },
  { kind: 'stand', s: 45, vz: 0, vh: 0.3, heading: CHAIR },
  { kind: 'lift', s: 240, vz: 1.6, vh: 4.2, heading: CHAIR, ride: 5 },
  { kind: 'run', s: 600, vz: -1.25, vh: 11, heading: DOWN },
  { kind: 'stand', s: 60, vz: 0, vh: 0, heading: DOWN },
];

/** Planai valley station, Schladming. */
const BASE: [number, number] = [47.3955, 13.6863];

/** Deterministic noise (mulberry32 + Box–Muller). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return { next, gauss: () => Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next()) };
}

/** The ski day from `startTs` (default: 2026-02-14 09:00 CET); `noise` = altimeter noise (m, σ). */
export function skiDay(o: { startTs?: number; seed?: number; noise?: number; legs?: SkiLeg[] } = {}): SkiDay {
  const legs = o.legs ?? SKI_LEGS;
  const r = rng(o.seed ?? 42);
  const startTs = o.startTs ?? Date.UTC(2026, 1, 14, 8, 0, 0) / 1000;
  const points: SkiPoint[] = [];
  let [lat, lon] = BASE;
  let z = 1100;
  let ts = startTs;
  let hr = 105;
  const truth = { lifts: 0, liftGainM: 0, climbM: 0, descentM: 0, runDistanceM: 0, liftDistanceM: 0, liftS: 0, movingS: 0 };
  let ride = 0;
  let pending = 0;
  const runs: number[] = [];
  const push = (heading: number, speed: number) =>
    points.push({ t: ts, lat, lon, ele: z + (o.noise ?? 1.5) * r.gauss(), speed, course: heading, hr: Math.round(hr) });
  for (const leg of legs) {
    if (leg.kind === 'lift' && leg.ride !== ride) {
      truth.lifts++;
      ride = leg.ride ?? -1;
      if (pending >= 30) runs.push(pending);
      pending = 0;
    }
    if (leg.kind !== 'lift') ride = 0;
    for (let k = 0; k < leg.s; k++) {
      const heading = leg.kind === 'run' ? leg.heading + 35 * Math.sin((2 * Math.PI * (ts - startTs)) / 45) : leg.heading;
      const target = leg.kind === 'lift' ? 98 : leg.kind === 'run' ? 150 : 110;
      hr += (target - hr) / 40 + r.gauss() * 0.8;
      push(heading, leg.vh);
      [lat, lon] = destination(lat, lon, heading, leg.vh);
      z += leg.vz;
      ts++;
      if (leg.kind === 'lift') {
        truth.liftS++;
        truth.liftGainM += leg.vz;
        truth.liftDistanceM += leg.vh;
      } else {
        truth.runDistanceM += leg.vh;
        if (leg.vh >= 0.8) truth.movingS++;
        if (leg.vz > 0) truth.climbM += leg.vz;
        else {
          truth.descentM -= leg.vz;
          pending -= leg.vz;
        }
      }
    }
  }
  if (pending >= 30) runs.push(pending);
  push(0, 0);
  return {
    startTs,
    endTs: ts,
    points,
    truth: { ...truth, runs: runs.length, maxRunDescentM: Math.max(...runs) },
  };
}

/** The day as a raw GPS track (the input of buildStreams). */
export function skiTrack(day: SkiDay): Track {
  const p = day.points;
  return {
    t: Float64Array.from(p, (x) => x.t),
    lat: Float64Array.from(p, (x) => x.lat),
    lon: Float64Array.from(p, (x) => x.lon),
    ele: Float32Array.from(p, (x) => x.ele),
    speed: Float32Array.from(p, (x) => x.speed),
    course: Float32Array.from(p, (x) => x.course),
    hAcc: Float32Array.from(p, () => 4),
    vAcc: Float32Array.from(p, () => 3),
  };
}

const P2 = (n: number) => String(n).padStart(2, '0');
/** Apple's date format in local time (`tzMin` east of UTC). */
function appleDate(ts: number, tzMin: number): string {
  const d = new Date((ts + tzMin * 60) * 1000);
  const sign = tzMin < 0 ? '-' : '+';
  const off = `${sign}${P2(Math.floor(Math.abs(tzMin) / 60))}${P2(Math.abs(tzMin) % 60)}`;
  return `${d.getUTCFullYear()}-${P2(d.getUTCMonth() + 1)}-${P2(d.getUTCDate())} ${P2(d.getUTCHours())}:${P2(d.getUTCMinutes())}:${P2(d.getUTCSeconds())} ${off}`;
}
const iso = (ts: number) => new Date(ts * 1000).toISOString().replace('.000Z', 'Z');

/**
 * Writes the day as an Apple Health export folder (`<dir>/apple_health_export`: export.xml with the workout and its
 * heart rate, and the route) the way the Workout app records skiing: its ascent (HKElevationAscended) and distance
 * count the lift rides. Returns the folder to import.
 */
export function writeSkiExport(dir: string, day: SkiDay, tzMin = 60): string {
  const root = path.join(dir, 'apple_health_export');
  fs.mkdirSync(path.join(root, 'workout-routes'), { recursive: true });
  const local = new Date((day.startTs + tzMin * 60) * 1000);
  const h = local.getUTCHours();
  const file = `route_${local.toISOString().slice(0, 10)}_${((h + 11) % 12) + 1}.${P2(local.getUTCMinutes())}${h < 12 ? 'am' : 'pm'}.gpx`;
  const gpx = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Apple Health Export" xmlns="http://www.topografix.com/GPX/1/1">',
    ' <trk><name>Route</name><trkseg>',
    ...day.points.map(
      (p) =>
        `   <trkpt lon="${p.lon.toFixed(6)}" lat="${p.lat.toFixed(6)}"><ele>${p.ele.toFixed(2)}</ele><time>${iso(p.t)}</time><extensions><speed>${p.speed.toFixed(2)}</speed><course>${p.course.toFixed(1)}</course><hAcc>4.0</hAcc><vAcc>3.0</vAcc></extensions></trkpt>`,
    ),
    ' </trkseg></trk>',
    '</gpx>',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'workout-routes', file), gpx);
  const f = (ts: number) => appleDate(ts, tzMin);
  const src = 'sourceName="Apple Watch" sourceVersion="26.2"';
  const { startTs, endTs, truth } = day;
  const hrs = day.points.filter((_, i) => i % 5 === 0);
  const avgHr = hrs.reduce((s, p) => s + p.hr, 0) / hrs.length;
  const records = hrs
    .map(
      (p) =>
        ` <Record type="HKQuantityTypeIdentifierHeartRate" ${src} unit="count/min" creationDate="${f(p.t + 2)}" startDate="${f(p.t)}" endDate="${f(p.t)}" value="${p.hr}"/>`,
    )
    .join('\n');
  const recorded = truth.runDistanceM + truth.liftDistanceM;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="de_AT">
 <ExportDate value="${f(endTs + 3600)}"/>
${records}
 <Workout workoutActivityType="HKWorkoutActivityTypeDownhillSkiing" duration="${((endTs - startTs) / 60).toFixed(4)}" durationUnit="min" ${src} creationDate="${f(endTs + 9)}" startDate="${f(startTs)}" endDate="${f(endTs)}">
  <MetadataEntry key="HKTimeZone" value="Europe/Vienna"/>
  <MetadataEntry key="HKIndoorWorkout" value="0"/>
  <MetadataEntry key="HKElevationAscended" value="${Math.round((truth.liftGainM + truth.climbM) * 100)} cm"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceDownhillSnowSports" startDate="${f(startTs)}" endDate="${f(endTs)}" sum="${(recorded / 1000).toFixed(3)}" unit="km"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="${f(startTs)}" endDate="${f(endTs)}" sum="${Math.round((endTs - startTs) / 9)}" unit="kcal"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="${f(startTs)}" endDate="${f(endTs)}" average="${avgHr.toFixed(1)}" minimum="${Math.min(...hrs.map((p) => p.hr))}" maximum="${Math.max(...hrs.map((p) => p.hr))}" unit="count/min"/>
  <WorkoutRoute ${src} creationDate="${f(endTs + 12)}" startDate="${f(startTs)}" endDate="${f(endTs)}">
   <FileReference path="/workout-routes/${file}"/>
  </WorkoutRoute>
 </Workout>
</HealthData>
`;
  fs.writeFileSync(path.join(root, 'export.xml'), xml);
  return root;
}
