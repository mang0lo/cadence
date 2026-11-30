import { describe, expect, it } from 'vitest';
import { elevationGainLoss } from '../src/derive/metrics';
import { buildStreams, toDto, type StreamInput } from '../src/derive/streams';
import { analyzeActivity, toSeries, type AnalysisEvent } from '../src/features/activities/analysis';
import { skiDay, skiTrack } from './ski-fixture';

const day = skiDay({ seed: 7 });
const { truth } = day;
const near = (x: number | null | undefined, want: number, rel: number) => {
  expect(x).not.toBeNull();
  expect(Math.abs(x! - want), `${x} vs ${want}`).toBeLessThanOrEqual(want * rel);
};

function analyze(sport: string, events: AnalysisEvent[] = []) {
  const inp: StreamInput = {
    sport,
    startTs: day.startTs,
    endTs: day.endTs,
    track: skiTrack(day),
    hr: null,
    power: null,
    cadence: null,
    steps: null,
    distance: null,
    appleDistanceM: null,
    pauses: [],
  };
  const streams = toDto(buildStreams(inp)!);
  return { streams, a: analyzeActivity({ sport, startTs: day.startTs, endTs: day.endTs, lapLengthM: null, streams, events }) };
}

describe('the analysis of a ski day', () => {
  it('reports no lift ride as a climb', () => {
    const { a } = analyze('alpine_ski');
    expect(a.climbs).toEqual([]);
    // the speed of a run comes from the slope: no decoupling or efficiency
    expect(a.decoupling).toBeNull();
    expect(a.efficiency).toBeNull();
    expect(a.paceEfficiency).toBeNull();
    // the same day judged as a human-powered sport: every ride up is a climb
    expect(analyze('nordic_ski').a.climbs.length).toBeGreaterThanOrEqual(truth.lifts - 1);
  });

  it('summarizes the runs and lifts', () => {
    const { a, streams } = analyze('alpine_ski');
    const snow = a.snow!;
    expect(snow.lifts).toHaveLength(truth.lifts);
    expect(snow.runs).toHaveLength(truth.runs);
    near(snow.liftAscentM, truth.liftGainM, 0.04);
    near(snow.descentM, truth.descentM, 0.04);
    near(snow.liftS, truth.liftS, 0.08);
    near(snow.movingS, truth.movingS, 0.06);
    near(snow.maxRunDescentM, truth.maxRunDescentM, 0.05);
    expect(snow.maxRunDistanceM).toBe(Math.max(...snow.runs.map((r) => r.distanceM!)));
    near(snow.maxRunDistanceM, 600 * 11, 0.05);
    expect(snow.runs.every((r) => r.maxSpeed! > 9 && r.maxSpeed! < 13)).toBe(true);
    // one definition with the activity's elevation loss and distance
    const s = toSeries(streams);
    expect(snow.descentM).toBeCloseTo(elevationGainLoss(s.ele!, 2, 5, s.breaks, s.lifts).loss, 6);
    const runDist = snow.runs.reduce((sum, r) => sum + r.distanceM!, 0);
    near(runDist, streams.dist![streams.dist!.length - 1]!, 0.02);
    // the time on lifts is not "stopped"
    expect(a.stoppedS).toBeLessThan(day.endTs - day.startTs - snow.movingS - 0.9 * truth.liftS);
    // runs and lifts in order, never overlapping
    const spans = [...snow.runs, ...snow.lifts].sort((x, y) => x.startT - y.startT);
    for (let k = 1; k < spans.length; k++) expect(spans[k]!.startT).toBeGreaterThanOrEqual(spans[k - 1]!.endT);
  });

  it('counts no lift ride as lap climbing', () => {
    const laps: AnalysisEvent[] = [0, 1200, 2400, 3600].map((s) => ({ type: 'lap', ts: day.startTs + s, durationS: null, meta: null }));
    const { a } = analyze('alpine_ski', laps);
    expect(a.laps).toHaveLength(4);
    const gain = a.laps.reduce((sum, l) => sum + (l.elevGainM ?? 0), 0);
    expect(gain).toBeLessThan(truth.climbM + 40);
  });

  it('has no runs and lifts for other sports', () => {
    expect(analyze('nordic_ski').a.snow).toBeUndefined();
  });
});
