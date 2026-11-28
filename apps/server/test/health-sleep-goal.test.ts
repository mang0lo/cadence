import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthMeta, HealthSettings } from '@cadence/shared';
import { getSetting } from '../src/core/settings';
import { sleepGoalMinutes } from '../src/features/health/util';
import { createHealthFixture, type HealthFixture } from './health-fixture';

/** The sleep goal defaults to the iPhone's sleep schedule in the export (HKDataTypeSleepDurationGoal). */
let fx: HealthFixture;

beforeAll(async () => {
  fx = await createHealthFixture();
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe('sleep goal', () => {
  it('reads the goal record in its exported unit, within the goals the Sleep page accepts', () => {
    expect(sleepGoalMinutes(7.5, 'hr')).toBe(450);
    expect(sleepGoalMinutes(450, 'min')).toBe(450);
    expect(sleepGoalMinutes(27_000, 's')).toBe(450);
    expect(sleepGoalMinutes(8, null)).toBe(480);
    expect(sleepGoalMinutes(7.25, 'hr')).toBe(435);
    expect(sleepGoalMinutes(2, 'hr')).toBeNull();
    expect(sleepGoalMinutes(20, 'hr')).toBeNull();
  });

  it('is 8 h without a goal in the export', async () => {
    expect(await fx.getJson<HealthMeta>('/api/health/meta')).toMatchObject({ sleepGoalMin: 480, sleepGoalSource: 'default' });
  });

  it("follows the newest goal of the export's sleep schedule until the athlete sets one", async () => {
    const goal = fx.addType(40, 'HKDataTypeSleepDurationGoal', 'other', 'hr', 'avg');
    fx.rec(goal, '2025-06-01T21:00:00+02:00', '2025-06-01T21:00:00+02:00', { value: 8, source: 1 });
    fx.rec(goal, '2026-01-10T21:00:00+01:00', '2026-01-10T21:00:00+01:00', { value: 7.5, source: 1 });
    expect(await fx.getJson<HealthMeta>('/api/health/meta')).toMatchObject({ sleepGoalMin: 450, sleepGoalSource: 'export' });
    expect(await fx.getJson<HealthSettings>('/api/health/settings')).toEqual({ sleepGoalMin: 450 });

    const put = await fx.app.inject({ method: 'PUT', url: '/api/health/settings', payload: { sleepGoalMin: 480 } });
    expect(put.json()).toEqual({ sleepGoalMin: 480 });
    expect(await fx.getJson<HealthMeta>('/api/health/meta')).toMatchObject({ sleepGoalMin: 480, sleepGoalSource: 'custom' });
    // only what the athlete changed is stored
    expect(getSetting(fx.db, 1, 'health.settings', {})).toEqual({ sleepGoalMin: 480 });
    const empty = await fx.app.inject({ method: 'PUT', url: '/api/health/settings', payload: {} });
    expect(empty.json()).toEqual({ sleepGoalMin: 480 });
  });
});
