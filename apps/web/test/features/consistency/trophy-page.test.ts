/**
 * The trophy page (pages/TrophyPage.tsx) when its list changes on the server between two pages (an import or the
 * recompute after an update still running, an activity hidden elsewhere) or when a request after the first page fails
 * (the server restarting, no connection): useTrophy's query with the app's QueryClient defaults against a stubbed
 * server. No DOM: the page is rendered to HTML, and a click calls the onClick the page passes to its button (taken from
 * the JSX runtime). The client does not refetch on mount, as for a page that is already open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pressed = vi.hoisted(() => ({ buttons: [] as { label: string; onClick: () => void; loading: boolean }[] }));
const record = (props: unknown) => {
  // a button of the page: a click handler and a text label
  const p = props as { onClick?: unknown; children?: unknown; loading?: unknown } | null;
  if (p && typeof p.onClick === 'function' && typeof p.children === 'string')
    pressed.buttons.push({ label: p.children, onClick: p.onClick as () => void, loading: !!p.loading });
};
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const a = await importOriginal<typeof import('react/jsx-runtime')>();
  type Jsx = (type: unknown, props: unknown, ...rest: unknown[]) => unknown;
  const wrap = (f: Jsx): Jsx => (type, props, ...rest) => (record(props), f(type, props, ...rest));
  return { ...a, jsx: wrap(a.jsx as Jsx), jsxs: wrap(a.jsxs as Jsx) };
});
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const a = await importOriginal<typeof import('react/jsx-dev-runtime')>();
  type Jsx = (type: unknown, props: unknown, ...rest: unknown[]) => unknown;
  const wrap = (f: Jsx): Jsx => (type, props, ...rest) => (record(props), f(type, props, ...rest));
  return { ...a, jsxDEV: wrap(a.jsxDEV as Jsx) };
});

import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfiniteQueryObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { TrophyDetail } from '@cadence/shared';
import { keepAgreeingTrophyPages, trophyQuery } from '@/features/consistency/api';
import { messages as consistencyMessages } from '@/features/consistency/messages';
import TrophyPage from '@/features/consistency/pages/TrophyPage';
import { queryClient as appClient } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n';
import { commonMessages } from '@/lib/messages';
import { SettingsProvider } from '@/lib/settings';

const KEY = 'activities.100';

/** The server: the activities of the list (oldest first) and the position of the one that earned the trophy. */
const server = {
  list: [] as number[],
  earningIndex: 99 as number | null,
  down: false,
  offsets: [] as number[],
  /** Runs after a page is answered (the history changes while the page is open). */
  after: (_offset: number) => {},
};

function page(offset: number, limit: number): TrophyDetail {
  return {
    achievement: {
      key: KEY,
      group: 'milestones',
      kind: 'activities',
      tier: 'bronze',
      sport: null,
      threshold: 100,
      name: null,
      progress: server.list.length,
      earned: server.earningIndex !== null,
      earnedDay: server.earningIndex !== null ? '2025-04-10' : null,
      workout: null,
      isNew: false,
    },
    unit: 'activity',
    basis: 'counted',
    run: null,
    earningIndex: server.earningIndex,
    fingerprint: JSON.stringify([server.list, server.earningIndex]),
    items: server.list.slice(offset, offset + limit).map((id, i) => ({
      day: '2025-01-01',
      endDay: '2025-01-01',
      value: null,
      total: offset + i + 1,
      earning: offset + i === server.earningIndex,
      activities: [
        {
          id,
          name: `Activity ${id}`,
          sport: 'run',
          startTs: 1_735_700_000 + id * 3600,
          tzMin: 60,
          distanceM: 5000,
          elevationGainM: 10,
          leg: null,
        },
      ],
      challenge: null,
    })),
    total: server.list.length,
    limit,
    offset,
  };
}

const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

beforeEach(() => {
  server.list = [];
  server.earningIndex = 99;
  server.down = false;
  server.offsets = [];
  server.after = () => {};
  vi.stubGlobal('fetch', async (input: string) => {
    const u = new URL(input, 'http://localhost');
    if (server.down) throw new TypeError('Failed to fetch');
    if (decodeURIComponent(u.pathname) !== `/api/consistency/trophies/${KEY}`)
      throw new Error(`unexpected request ${u.pathname}`);
    const offset = Number(u.searchParams.get('offset'));
    server.offsets.push(offset);
    const body = JSON.stringify(page(offset, Number(u.searchParams.get('limit'))));
    server.after(offset);
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  pressed.buttons = [];
});

// the app's defaults, retried without waiting; an open page does not load again on a render
const newClient = () => {
  const queries = appClient.getDefaultOptions().queries;
  return new QueryClient({ defaultOptions: { queries: { ...queries, retryDelay: 0, refetchOnMount: false } } });
};

/** Waits until no request is running any more (also none started right after the last one, e.g. a reload). */
async function settled(client: QueryClient) {
  for (let i = 0, idle = 0; i < 500; i++) {
    await new Promise((r) => setTimeout(r, 5));
    idle = client.isFetching() ? 0 : idle + 1;
    if (idle >= 3) return;
  }
  throw new Error('the trophy page did not settle');
}

/** Opens the trophy page: its first page is loaded. */
async function open(client: QueryClient) {
  const o = new InfiniteQueryObserver(client, trophyQuery(KEY));
  const leave = o.subscribe(() => undefined);
  await settled(client);
  return leave;
}

/** The page as it is shown: its text, the activities listed (in order) and its buttons. */
function view(client: QueryClient) {
  pressed.buttons = [];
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
  const buttons = [...pressed.buttons];
  return {
    text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '),
    header: html.includes('<h1'),
    listed: [...html.matchAll(/href="\/activities\/(\d+)"/g)].map((m) => Number(m[1])),
    button: (label: RegExp) => buttons.find((b) => label.test(b.label)),
  };
}

/** Clicks a button of the page and waits for what it loads. */
async function click(client: QueryClient, label: RegExp) {
  const b = view(client).button(label);
  expect(b, `a button ${label}`).toBeDefined();
  expect(b!.loading, `${label} is not loading`).toBe(false);
  b!.onClick();
  await settled(client);
}

const NO_CONNECTION = 'No connection to the Cadence server';

describe('trophy page: the list changes on the server between two pages', () => {
  it('an entry before the next page drops out: the list is loaded again, every entry shown once', async () => {
    server.list = range(1, 120);
    const client = newClient();
    const leave = await open(client);
    // hidden on another device, or a ski day that no longer counts after the recompute
    server.list = server.list.filter((id) => id !== 10);
    await click(client, /^Show 50 more$/);
    const v = view(client);
    leave();
    expect(v.listed).toEqual(server.list.slice(0, 100));
    expect(v.text).toContain('Show 19 more');
    expect(v.text).toContain('100 of 119');
  });

  it('entries added before the next page (an import running): no entry twice, the counts of the new list', async () => {
    server.list = range(1, 60);
    server.earningIndex = null;
    const client = newClient();
    const leave = await open(client);
    server.list = [1001, 1002, 1003, ...range(1, 197)];
    server.earningIndex = 99;
    await click(client, /^Show 10 more$/);
    const v = view(client);
    leave();
    expect(v.listed).toEqual(server.list.slice(0, 100));
    expect(v.text).toContain('Show 50 more');
    expect(v.text).toContain('100 of 200');
  });

  it('"Show where you earned it" loads the pages up to the entry that earned the trophy', async () => {
    server.list = range(1, 300);
    server.earningIndex = 120;
    const client = newClient();
    const leave = await open(client);
    await click(client, /^Show where you earned it$/);
    const v = view(client);
    leave();
    expect(server.offsets).toEqual([0, 50, 100]);
    expect(v.listed).toEqual(range(1, 150));
  });

  it('a reload whose pages come from two lists keeps those of the first, and "Show more" loads the new list', async () => {
    server.list = range(1, 150);
    server.earningIndex = 120;
    const client = newClient();
    const leave = await open(client);
    await click(client, /^Show 50 more$/);
    await click(client, /^Show where you earned it$/);
    expect(view(client).listed).toEqual(range(1, 150));
    server.after = (offset) => {
      // a batch of a running job lands while the pages load again: an activity of the first page no longer counts
      if (offset === 0) server.list = server.list.filter((id) => id !== 7);
    };
    // a reload of every page shown (the end of a job, a visit while the trophies are provisional, Retry)
    await client.invalidateQueries();
    await settled(client);
    server.after = () => {};
    // what useTrophy does once the reload is done (an effect: not run without a DOM)
    keepAgreeingTrophyPages(client, KEY);
    const kept = view(client);
    expect(kept.listed).toEqual(range(1, 50));
    expect(kept.text).toContain('50 of 150');
    await click(client, /^Show 50 more$/);
    const v = view(client);
    leave();
    // the next page came from the new list: everything shown was loaded again, every entry once
    expect(v.listed).toEqual(server.list.slice(0, 100));
    expect(v.text).toContain('100 of 149');
  });

  it('"Show where you earned it" loads the list again when it changes on the way (no two lists mixed)', async () => {
    server.list = range(1, 300);
    server.earningIndex = 220;
    const client = newClient();
    const leave = await open(client);
    server.after = (offset) => {
      // an activity of the first page is hidden while the second one loads
      if (offset === 50) server.list = server.list.filter((id) => id !== 7);
    };
    await click(client, /^Show where you earned it$/);
    server.after = () => {};
    const v = view(client);
    leave();
    expect(new Set(v.listed).size).toBe(v.listed.length);
    expect(v.listed).toEqual(server.list.slice(0, v.listed.length));
  });
});

describe('trophy page: a request after the first page fails', () => {
  it('a failed "Show more" keeps the trophy and its list, with the error below it and Retry', async () => {
    server.list = range(1, 120);
    const client = newClient();
    const leave = await open(client);
    server.down = true;
    await click(client, /^Show 50 more$/);
    const failed = view(client);
    expect(failed.header).toBe(true);
    expect(failed.listed).toEqual(range(1, 50));
    expect(failed.text).toContain(NO_CONNECTION);
    // the connection is back
    server.down = false;
    await click(client, /^Retry$/);
    const v = view(client);
    leave();
    expect(v.listed).toEqual(range(1, 100));
    expect(v.text).not.toContain(NO_CONNECTION);
  });

  it('a failed reload after a job keeps the trophy and its list, with Retry also when all is shown', async () => {
    server.list = range(1, 80);
    server.earningIndex = null;
    const client = newClient();
    const leave = await open(client);
    await click(client, /^Show 30 more$/);
    expect(view(client).button(/^Show \d+ more$/)).toBeUndefined();
    server.down = true;
    // the end of a job reloads every query (useImportJobs)
    await client.invalidateQueries();
    await settled(client);
    const failed = view(client);
    expect(failed.header).toBe(true);
    expect(failed.listed).toEqual(range(1, 80));
    expect(failed.text).toContain(NO_CONNECTION);
    server.down = false;
    server.list = range(1, 81);
    await click(client, /^Retry$/);
    const v = view(client);
    leave();
    expect(v.listed).toEqual(range(1, 81));
    expect(v.text).not.toContain(NO_CONNECTION);
  });
});
