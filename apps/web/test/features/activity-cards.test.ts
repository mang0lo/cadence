/**
 * Activity cards (FeatureModule.activityCards, collected by features/registry.ts): other features' cards on the
 * activity page. Each feature registers its own, the page shows them in one order, and their code stays out of the
 * entry chunk and the activity page (loaded by a dynamic import on first use).
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { WorkoutDetail } from '@cadence/shared';
import {
  activityCardComponent,
  activityCards,
  activityCardsFor,
  featureModules,
  loadActivityCard,
} from '@/features/registry';
import type { ActivityCard } from '@/features/types';

const src = (path: string) =>
  fs.readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), 'utf8');

const workout = (over: Partial<WorkoutDetail> = {}) => ({ id: 7, sport: 'run', hasRoute: true, ...over }) as WorkoutDetail;

describe('activity cards', () => {
  it('come in the page order', () => {
    expect(activityCards.map((c) => c.id)).toEqual(['maps', 'body']);
  });

  it('are registered by the feature that owns them, with unique ids and orders', () => {
    const owners = featureModules.flatMap((f) => (f.activityCards ?? []).map((c) => [c.id, f.name] as const));
    expect(new Set(owners.map(([id]) => id)).size).toBe(owners.length);
    expect(new Set(activityCards.map((c) => c.order)).size).toBe(activityCards.length);
    expect(Object.fromEntries(owners)).toEqual({ maps: 'maps', body: 'health' });
  });

  it('each load their component', async () => {
    for (const c of activityCards) expect(typeof (await c.component()), c.id).toBe('function');
  });

  it('leave out a card that has nothing to show for the activity', () => {
    expect(activityCardsFor(workout()).map((c) => c.id)).toContain('maps');
    // routes and segments need a GPS track; readiness and sleep are there for every activity (the card hides itself
    // without them)
    expect(activityCardsFor(workout({ hasRoute: false })).map((c) => c.id)).toEqual(['body']);
    const any: ActivityCard = { id: 'any', order: 1, component: async () => () => null };
    expect(activityCardsFor(workout({ hasRoute: false }), [any])).toEqual([any]);
  });

  it('make one lazy component per card and try a failed load again on the next page', async () => {
    const Card = () => null;
    let fail = true;
    const card: ActivityCard = {
      id: 'flaky',
      order: 1,
      component: () => (fail ? Promise.reject(new Error('chunk gone')) : Promise.resolve(Card)),
    };
    const first = activityCardComponent(card);
    expect(activityCardComponent(card)).toBe(first);
    await expect(loadActivityCard(card)).rejects.toThrow('chunk gone');
    const second = activityCardComponent(card);
    expect(second).not.toBe(first);
    fail = false;
    await expect(loadActivityCard(card)).resolves.toEqual({ default: Card });
    expect(activityCardComponent(card)).toBe(second);
  });

  it('keep their code out of the feature modules (the entry chunk) and the activity page', () => {
    for (const f of featureModules) {
      const index = src(`features/${f.name}/index.tsx`);
      const lazyFiles = [...index.matchAll(/import\('([^']+)'\)/g)].map((m) => m[1]!);
      const imports = [...index.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
      expect(imports.filter((p) => lazyFiles.includes(p)), f.name).toEqual([]);
    }
    // the activity page gets the cards from the registry, never from another feature's files
    const sections = src('features/activities/components/detail/AnalysisSections.tsx');
    const imports = [...sections.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
    expect(imports).toContain('@/features/registry');
    expect(imports.filter((p) => /^(\.\.\/\.\.\/\.\.\/|@\/features\/)(?!registry$|types$)/.test(p))).toEqual([]);
  });
});
