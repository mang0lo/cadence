import { describe, expect, it } from 'vitest';
import { shiftDay } from '@cadence/shared';
import { isHardDay } from '../src/features/health/readiness';
import {
  BEDTIME_DAYS,
  BEDTIME_MIN_NIGHTS,
  BEDTIME_NIGHTS,
  DEBT_NIGHTS,
  bedtimeRatio,
  clockMedian,
  durationRatio,
  interruptionsRatio,
  scoreNights,
  sleepDebt,
  sleepNeed,
  sleepScore,
  sleepScoreBand,
  type ScoreNightInput,
} from '../src/features/health/sleep-score';

const ts = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const MIN = 60;
const H = 3600;
const GOAL = 8 * H;

/**
 * A timed (Apple Watch) night waking up on `day` (+01:00): in bed at `bed` the evening before, asleep `asleepH`
 * hours, falling asleep 10 min after going to bed, `awakeMin` minutes awake in between and `awakenings` awakenings.
 */
function night(
  day: string,
  o: { bed?: string; asleepH?: number; awakeMin?: number; awakenings?: number; timed?: boolean; kind?: 'night' | 'nap' } = {},
): ScoreNightInput {
  const bed = o.bed ?? '23:00';
  const prev = shiftDay(day, -1);
  // bedtimes after midnight belong to the wake-up day itself
  const bedTs = ts(`${bed < '12:00' ? day : prev}T${bed}:00+01:00`);
  const asleepS = (o.asleepH ?? 7.5) * H;
  const awakeS = (o.awakeMin ?? 5) * MIN;
  const onsetTs = bedTs + 10 * MIN;
  const timed = o.timed ?? true;
  return {
    day,
    kind: o.kind ?? 'night',
    bedTs,
    tzBedMin: 60,
    onsetTs: timed ? onsetTs : null,
    finalTs: timed ? onsetTs + asleepS + awakeS : null,
    asleepS,
    // in bed but awake: latency and the minutes awake in between (and 5 min lying awake in the morning)
    awakeS: timed ? 10 * MIN + awakeS + 5 * MIN : awakeS,
    awakenings: timed ? (o.awakenings ?? 1) : 0,
    timed,
  };
}

/** Bedtimes of `n` usual nights at 23:00. */
const usual = (n = BEDTIME_NIGHTS) => Array<number>(n).fill(-60);

describe('sleep score parts', () => {
  it('rates the duration against the goal: full from the goal on, falling off to half of it', () => {
    expect(durationRatio(8 * H, GOAL)).toBe(1);
    expect(durationRatio(10 * H, GOAL)).toBe(1);
    expect(durationRatio(7.5 * H, GOAL)).toBeCloseTo(1 - 0.125 ** 1.5, 9);
    expect(durationRatio(7 * H, GOAL)).toBeCloseTo(0.875, 9);
    expect(durationRatio(6 * H, GOAL)).toBeCloseTo(1 - 0.5 ** 1.5, 9);
    expect(durationRatio(5 * H, GOAL)).toBeCloseTo(1 - 0.75 ** 1.5, 9);
    expect(durationRatio(4 * H, GOAL)).toBe(0);
    expect(durationRatio(1 * H, GOAL)).toBe(0);
    // the same night against a shorter goal
    expect(durationRatio(7 * H, 7 * H)).toBe(1);
  });

  it('rates the bedtime: full within 15 min of the usual one, none from 2 h away', () => {
    expect(bedtimeRatio(0)).toBe(1);
    expect(bedtimeRatio(15)).toBe(1);
    expect(bedtimeRatio(67.5)).toBeCloseTo(0.5, 9);
    expect(bedtimeRatio(120)).toBe(0);
    expect(bedtimeRatio(400)).toBe(0);
  });

  it('rates interruptions by time awake and awakenings (time awake alone when the device reports no awakenings)', () => {
    expect(interruptionsRatio(10 * MIN, 3)).toBe(1);
    expect(interruptionsRatio(60 * MIN, 15)).toBe(0);
    expect(interruptionsRatio(35 * MIN, 9)).toBeCloseTo(0.5, 9);
    expect(interruptionsRatio(35 * MIN, 0)).toBeCloseTo(0.75, 9);
    expect(interruptionsRatio(35 * MIN, null)).toBeCloseTo(0.5, 9);
    expect(interruptionsRatio(0, null)).toBe(1);
  });

  it('takes the usual bedtime as the median of clock times, also around midnight and noon', () => {
    expect(clockMedian([])).toBeNull();
    expect(clockMedian([-30, 10, -10, 20, 0])).toBe(0);
    expect(clockMedian([-60, -50, -70])).toBe(-60);
    // a day sleeper: 11:40, 12:20 and 11:50 → 11:50 (12:20 is −700 minutes from midnight)
    expect(clockMedian([700, -700, 710])).toBe(710);
    expect(clockMedian([-700, 700, 710])).toBe(710);
    // one day sleep (10:30, after a night shift) among nights at 22:00 and 23:30: 22:45 in any order
    const shifts = [...Array<number>(7).fill(-120), ...Array<number>(6).fill(-30)];
    expect(clockMedian([630, ...shifts])).toBe(-75);
    expect(clockMedian([...shifts, 630])).toBe(-75);
    expect(clockMedian([660, -60, -50, -40, -70, -30])).toBe(-45);
  });

  it('maps scores to bands', () => {
    expect(sleepScoreBand(100)).toBe('excellent');
    expect(sleepScoreBand(85)).toBe('excellent');
    expect(sleepScoreBand(84)).toBe('good');
    expect(sleepScoreBand(70)).toBe('good');
    expect(sleepScoreBand(69)).toBe('fair');
    expect(sleepScoreBand(50)).toBe('fair');
    expect(sleepScoreBand(49)).toBe('poor');
    expect(sleepScoreBand(0)).toBe('poor');
  });
});

describe('sleep score of a night', () => {
  it('adds up three parts of 50, 30 and 20 points', () => {
    // 7 h asleep (goal 8 h), to bed 30 min later than usual, 20 min awake in 4 awakenings
    const s = sleepScore(night('2026-03-10', { bed: '23:30', asleepH: 7, awakeMin: 20, awakenings: 4 }), GOAL, usual())!;
    expect(s.duration).toEqual({ points: 44, max: 50, asleepS: 7 * H, goalS: GOAL });
    expect(s.bedtime).toEqual({ points: 26, max: 30, bedtimeMin: -30, usualMin: -60, deviationMin: 30, nights: 14 });
    // (0.8 for 20 min awake + 0.92 for 4 awakenings) / 2 × 20
    expect(s.interruptions).toEqual({ points: 17, max: 20, awakenings: 4, awakeS: 20 * MIN });
    expect(s.score).toBe(44 + 26 + 17);
    expect(s.band).toBe('excellent');
    expect(s.bedtimeMissing).toBeNull();
  });

  it('gives a perfect night 100 and a short, late and restless one few points', () => {
    expect(sleepScore(night('2026-03-10', { asleepH: 8, awakeMin: 3, awakenings: 1 }), GOAL, usual())!.score).toBe(100);
    const bad = sleepScore(night('2026-03-10', { bed: '01:30', asleepH: 4.5, awakeMin: 70, awakenings: 16 }), GOAL, usual())!;
    expect(bad.duration.points).toBe(9); // 4.5 h of 8 h: 1 − (3.5 / 4)^1.5 = 0.18
    expect(bad.bedtime!.deviationMin).toBe(150);
    expect(bad.bedtime!.points).toBe(0);
    expect(bad.interruptions.points).toBe(0);
    expect(bad.band).toBe('poor');
  });

  it('re-weights duration and interruptions to 100 without a bedtime part', () => {
    // COROS: no times, no awakenings – judged on its awake time alone
    const coros = sleepScore(night('2026-03-10', { timed: false, asleepH: 8, awakeMin: 35 }), GOAL, usual())!;
    expect(coros.bedtime).toBeNull();
    expect(coros.bedtimeMissing).toBe('untimed');
    expect(coros.duration).toMatchObject({ points: 71, max: 71 });
    expect(coros.interruptions).toEqual({ points: 15, max: 29, awakenings: null, awakeS: 35 * MIN });
    expect(coros.score).toBe(86);
    // a timed night with too few nights before it
    const first = sleepScore(night('2026-03-10', { asleepH: 8 }), GOAL, usual(BEDTIME_MIN_NIGHTS - 1))!;
    expect(first.bedtimeMissing).toBe('baseline');
    expect(first.duration.max + first.interruptions.max).toBe(100);
    expect(first.score).toBe(100);
  });

  it('scores no naps and no nights without time asleep', () => {
    expect(sleepScore(night('2026-03-10', { kind: 'nap' }), GOAL, usual())).toBeNull();
    expect(sleepScore({ ...night('2026-03-10'), asleepS: 0 }, GOAL, usual())).toBeNull();
  });

  it('takes the usual bedtime from up to 14 timed nights of the 28 days before', () => {
    const nights: ScoreNightInput[] = [];
    // 20 nights at 22:00, then 20 nights at 23:30 (2026-03-01 … 2026-04-09)
    for (let i = 0; i < 40; i++) nights.push(night(shiftDay('2026-03-01', i), { bed: i < 20 ? '22:00' : '23:30' }));
    // a COROS night in between (no bedtime) and a nap: neither counts for the baseline
    nights.push(night('2026-04-10', { timed: false }));
    nights.push({ ...night('2026-04-10', { bed: '14:00' }), kind: 'nap' });
    nights.push(night('2026-04-11', { bed: '23:30' }));
    const scores = scoreNights(nights, GOAL);
    const at = (i: number) => scores.get(nights[i]!)!;
    expect(at(0).bedtimeMissing).toBe('baseline'); // nothing before the first night
    expect(at(BEDTIME_MIN_NIGHTS).bedtime!.nights).toBe(BEDTIME_MIN_NIGHTS);
    expect(at(19).bedtime!.nights).toBe(BEDTIME_NIGHTS);
    // the first late night is 90 min off the usual 22:00; 8 late nights later the median has moved
    expect(at(20).bedtime).toMatchObject({ usualMin: -120, deviationMin: 90 });
    expect(at(28).bedtime).toMatchObject({ usualMin: -30, deviationMin: 0 });
    expect(scores.get(nights[40]!)!.bedtimeMissing).toBe('untimed');
    expect(scores.get(nights[41]!)).toBeNull();
    // the night after the COROS night still finds 14 timed nights
    expect(scores.get(nights[42]!)!.bedtime!.nights).toBe(BEDTIME_NIGHTS);
    // after a long break the old nights are out of the window
    const late = night(shiftDay('2026-04-09', BEDTIME_DAYS + 1));
    expect(scoreNights([...nights, late], GOAL).get(late)!.bedtimeMissing).toBe('baseline');
  });
});

describe('sleep debt and need', () => {
  const day = '2026-03-14';
  const nightsOf = (hours: (number | null)[]) =>
    hours.flatMap((h, i) => (h === null ? [] : [{ day: shiftDay(day, i - hours.length + 1), asleepS: h * H }]));

  it('adds deficits, pays back half of a surplus (at most 1 h) and never goes below zero', () => {
    // a surplus at the start pays nothing back: there is no debt yet
    const d = sleepDebt(nightsOf([9, 7, 6, 10, 12, null, 8]), GOAL, day)!;
    expect(d.nights).toHaveLength(DEBT_NIGHTS);
    expect(d.tracked).toBe(6);
    const last7 = d.nights.slice(-7);
    expect(last7.map((n) => n.balanceS)).toEqual([H, -H, -2 * H, 2 * H, 4 * H, null, 0]);
    expect(last7.map((n) => n.debtS / H)).toEqual([0, 1, 3, 2, 1, 1, 1]);
    expect(d.debtS).toBe(H);
    expect(d.nights[0]).toEqual({ day: '2026-03-01', asleepS: null, balanceS: null, debtS: 0 });
    // only the 14 days up to the day count
    expect(sleepDebt(nightsOf([5, ...Array(14).fill(8)]), GOAL, day)!.debtS).toBe(0);
    expect(sleepDebt(nightsOf([...Array(10).fill(7.5)]), GOAL, day)!.debtS).toBe(5 * H);
    expect(sleepDebt([], GOAL, day)).toBeNull();
    expect(sleepDebt(nightsOf([7]), GOAL, '2026-05-01')).toBeNull();
  });

  it('needs the goal, a quarter of the debt (at most 1 h) and 30 min more after an unusually hard training day', () => {
    const loads: { day: string; value: number }[] = [];
    // 20 active days with a load of 50 in the 90 days before the 14th
    for (let i = 1; i <= 20; i++) loads.push({ day: shiftDay(day, -i * 3), value: 50 });
    const easy = sleepNeed({ day, debtS: 2 * H, goalS: GOAL }, [...loads, { day, value: 40 }]);
    expect(easy).toEqual({ day: '2026-03-15', needS: GOAL + 30 * MIN, goalS: GOAL, debtS: 30 * MIN, trainingS: 0, load: 40 });
    const hard = sleepNeed({ day, debtS: 10 * H, goalS: GOAL }, [...loads, { day, value: 80 }]);
    expect(hard).toMatchObject({ needS: GOAL + H + 30 * MIN, debtS: H, trainingS: 30 * MIN, load: 80 });
    expect(sleepNeed({ day, debtS: 0, goalS: GOAL }, [])).toMatchObject({ needS: GOAL, trainingS: 0, load: null });
  });

  it('calls a day hard from the 80th percentile of the active days before it, with at least 8 of them', () => {
    const byDay = new Map<number, number>();
    for (let i = 1; i <= 10; i++) byDay.set(100 - i, i * 10); // 10 … 100
    expect(isHardDay(new Map([...byDay, [100, 82]]), 100)).toBe(true);
    expect(isHardDay(new Map([...byDay, [100, 80]]), 100)).toBe(false);
    expect(isHardDay(byDay, 100)).toBe(false); // no training that day
    const few = new Map([...byDay].slice(0, 7));
    expect(isHardDay(new Map([...few, [100, 500]]), 100)).toBe(false);
  });
});
