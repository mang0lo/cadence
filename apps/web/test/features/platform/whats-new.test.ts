/**
 * "What's new" after an import (features/platform/WhatsNew.tsx): the feature sections come from the summary's
 * highlights, also when the import brought no new activities (health bests and highlights, trophies of the rings).
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ImportHighlight } from '@cadence/shared';
import { featureModules } from '@/features/registry';
import { summarySections } from '@/features/platform/whatsNewState';

const hl = (feature: string, kind: string): ImportHighlight => ({ feature, kind, workoutId: null, data: {} });

describe("what's new sections", () => {
  it('lists every feature with highlights and a component, in registry order', () => {
    // an import without new activities: a new health best and a ring trophy
    const items = [hl('health', 'best'), hl('consistency', 'trophy'), hl('health', 'deviation'), hl('progress', 'x')];
    const sections = summarySections(items, featureModules);
    expect(sections.map((s) => s.name)).toEqual(['consistency', 'health']);
    expect(sections.find((s) => s.name === 'health')!.items.map((h) => h.kind)).toEqual(['best', 'deviation']);
    expect(sections.every((s) => s.Component !== undefined)).toBe(true);
    expect(summarySections([], featureModules)).toEqual([]);
    // a feature without a component lists nothing, even with highlights
    expect(summarySections([hl('x', 'y')], [{ name: 'x' }])).toEqual([]);
  });

  it('are shown also when the import brought no new activities', () => {
    // components are not rendered in these tests: the card must render the sections in its "no activities" branch
    const card = fs.readFileSync(fileURLToPath(new URL('../../../src/features/platform/WhatsNew.tsx', import.meta.url)), 'utf8');
    const from = card.indexOf('s.count === 0 ?');
    expect(from).toBeGreaterThan(0);
    const noActivities = card.slice(from, card.indexOf(') : (', from));
    expect(noActivities).toContain('{featureSections}');
  });
});
