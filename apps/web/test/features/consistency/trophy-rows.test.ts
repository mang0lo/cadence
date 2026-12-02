/**
 * "Show more" on a trophy page renders only the new rows (pages/TrophyPage.tsx): each row is a React.memo component,
 * and its props (the first page, the entry, its position) keep their identity when a page is added (TanStack's
 * structural sharing), so React skips the rows already shown. Before, every click rendered every row shown again, and
 * on long lists (a weekly streak of ten years, ten activities a week) each click took longer than the one before.
 * No DOM here: the JSX runtime is wrapped to see the element type the page creates for each row.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ entries: new Set<unknown>(), rowTypes: [] as unknown[] }));
const record = (type: unknown, props: unknown) => {
  // a row: an element that gets one of the cached entries
  if (props && typeof props === 'object' && Object.values(props).some((v) => seen.entries.has(v))) seen.rowTypes.push(type);
};
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const a = await importOriginal<typeof import('react/jsx-runtime')>();
  type Jsx = (type: unknown, props: unknown, ...rest: unknown[]) => unknown;
  const wrap = (f: Jsx): Jsx => (type, props, ...rest) => (record(type, props), f(type, props, ...rest));
  return { ...a, jsx: wrap(a.jsx as Jsx), jsxs: wrap(a.jsxs as Jsx) };
});
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const a = await importOriginal<typeof import('react/jsx-dev-runtime')>();
  type Jsx = (type: unknown, props: unknown, ...rest: unknown[]) => unknown;
  const wrap = (f: Jsx): Jsx => (type, props, ...rest) => (record(type, props), f(type, props, ...rest));
  return { ...a, jsxDEV: wrap(a.jsxDEV as Jsx) };
});

import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfiniteQueryObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { TrophyDetail } from '@cadence/shared';
import { trophyQuery } from '@/features/consistency/api';
import { messages as consistencyMessages } from '@/features/consistency/messages';
import TrophyPage from '@/features/consistency/pages/TrophyPage';
import { queryClient as appClient } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n';
import { commonMessages } from '@/lib/messages';
import { SettingsProvider } from '@/lib/settings';

const KEY = 'weekly_streak.4';
const TOTAL = 523;

/** A page of a weekly streak with ten activities a week. */
function page(offset: number): TrophyDetail {
  return {
    achievement: {
      key: KEY,
      group: 'streaks',
      kind: 'weekly_streak',
      tier: 'bronze',
      sport: null,
      threshold: 4,
      name: null,
      progress: TOTAL,
      earned: true,
      earnedDay: '2016-12-20',
      workout: null,
      isNew: false,
    },
    unit: 'week',
    basis: 'earned_run',
    run: { start: '2016-11-28', end: '2026-11-29', length: TOTAL },
    earningIndex: 3,
    fingerprint: 'weekly-run',
    items: Array.from({ length: 50 }, (_, i) => ({
      day: '2016-11-28',
      endDay: '2016-12-04',
      value: null,
      total: offset + i + 1,
      earning: offset + i === 3,
      challenge: null,
      activities: Array.from({ length: 10 }, (_, j) => ({
        id: (offset + i) * 10 + j + 1,
        name: `Run ${j}`,
        sport: 'run',
        startTs: 1_480_320_000 + (offset + i) * 7 * 86_400 + j * 3600,
        tzMin: 60,
        distanceM: 8000,
        elevationGainM: 50,
        leg: null,
      })),
    })),
    total: TOTAL,
    limit: 50,
    offset,
  };
}

afterEach(() => {
  seen.entries.clear();
  seen.rowTypes = [];
  vi.unstubAllGlobals();
});

describe('rows of a trophy list', () => {
  it('are memo components, so a new page leaves the rows already shown alone', () => {
    const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
    const pages = [page(0), page(50)];
    for (const p of pages) for (const e of p.items) seen.entries.add(e);
    client.setQueryData(trophyQuery(KEY).queryKey, { pages, pageParams: [0, 50] });
    const html = renderToStaticMarkup(
      h(
        QueryClientProvider,
        { client },
        h(
          SettingsProvider,
          null,
          h(I18nProvider, {
            lang: 'en',
            namespaces: { common: commonMessages, consistency: consistencyMessages },
            children: h(
              MemoryRouter,
              { initialEntries: [`/trophies/${KEY}`] },
              h(Routes, null, h(Route, { path: '/trophies/:key', element: h(TrophyPage) })),
            ),
          }),
        ),
      ),
    );
    expect(html).toContain('Run 9');
    expect(seen.rowTypes).toHaveLength(100);
    expect(new Set(seen.rowTypes).size).toBe(1);
    const row = seen.rowTypes[0] as { $$typeof?: symbol };
    expect(row.$$typeof, 'the row component is no React.memo').toBe(Symbol.for('react.memo'));
  });

  it('keep the first page and every entry shown when "Show more" adds a page', async () => {
    let offsets: number[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const offset = Number(new URL(input, 'http://localhost').searchParams.get('offset'));
      offsets.push(offset);
      return new Response(JSON.stringify(page(offset)), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
    const o = new InfiniteQueryObserver(client, trophyQuery(KEY));
    const leave = o.subscribe(() => undefined);
    await vi.waitFor(() => expect(o.getCurrentResult().data?.pages).toHaveLength(1));
    const [first] = o.getCurrentResult().data!.pages;
    const items = [...first!.items];

    await o.fetchNextPage();
    leave();
    const pages = o.getCurrentResult().data!.pages;
    expect(offsets).toEqual([0, 50]);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toBe(first);
    expect(pages[0]!.items.every((e, i) => e === items[i])).toBe(true);
    offsets = [];
  });
});
