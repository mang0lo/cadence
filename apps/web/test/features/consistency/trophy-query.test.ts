/**
 * The query of the trophy page (trophyQuery in apps/web/src/features/consistency/api.ts) with the app's QueryClient
 * defaults, real staleness (Date.now moves on) and a stubbed server; no DOM. Coming back to a trophy shows the pages
 * already loaded without loading every one of them again (each page replays the whole history on the server), and
 * every change of the data still loads them again: the end of a job (useImportJobs), a new name, sport or hidden flag
 * of an activity (patchOutdates), a settings change the server computes with (isStaleAfter), login and "Delete all
 * data" (every query).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InfiniteQueryObserver, QueryClient, QueryObserver, type QueryObserverOptions } from '@tanstack/react-query';
import type { ImportJob, ImportStatus, TrophyDetail } from '@cadence/shared';

// useImportJobs is a hook: its query options are taken from useQuery to run them in a plain observer
const hooked = vi.hoisted(() => ({ options: undefined as unknown }));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...actual,
    useQuery: (options: unknown) => {
      hooked.options = options;
      return { data: undefined, error: null };
    },
  };
});

import { patchOutdates } from '@/features/activities/lib/invalidation';
import { trophyQuery } from '@/features/consistency/api';
import { useImportJobs } from '@/features/platform/useImportJobs';
import { queryClient as appClient } from '@/lib/api';
import { isStaleAfter } from '@/lib/settings';

const KEY = 'weekly_streak.4';
const TOTAL = 523; // weeks of a 10-year weekly streak

const server = { requests: [] as number[], jobs: [] as ImportJob[] };
const realNow = Date.now.bind(Date);
let later = 0;

function page(offset: number, limit: number): TrophyDetail {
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
    items: Array.from({ length: Math.max(0, Math.min(limit, TOTAL - offset)) }, (_, i) => ({
      day: '2016-11-28',
      endDay: '2016-12-04',
      value: null,
      total: offset + i + 1,
      earning: offset + i === 3,
      activities: [],
      challenge: null,
    })),
    total: TOTAL,
    limit,
    offset,
  };
}

const job = (status: ImportStatus): ImportJob => ({
  id: 'job-1',
  kind: 'import',
  status,
  phase: status === 'running' ? 'derive' : null,
  progress: status === 'done' ? 1 : 0.5,
  message: null,
  sourceName: 'export.zip',
  sizeBytes: null,
  stats: {} as ImportJob['stats'],
  error: null,
  createdAt: 1_764_000_000,
  startedAt: 1_764_000_001,
  finishedAt: status === 'done' ? 1_764_000_100 : null,
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  server.requests = [];
  server.jobs = [];
  later = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + later);
  vi.stubGlobal('fetch', async (input: string) => {
    const u = new URL(input, 'http://localhost');
    if (u.pathname === `/api/consistency/trophies/${KEY}`) {
      const offset = Number(u.searchParams.get('offset'));
      server.requests.push(offset);
      return json(page(offset, Number(u.searchParams.get('limit'))));
    }
    if (u.pathname === '/api/import/jobs') return json(server.jobs);
    if (u.pathname === '/api/import/jobs/job-1') return json(server.jobs[0]);
    throw new Error(`unexpected request ${u.pathname}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const newClient = () => new QueryClient({ defaultOptions: appClient.getDefaultOptions() });

async function settled(o: { getCurrentResult: () => { fetchStatus: string; status: string } }) {
  for (let i = 0; i < 500; i++) {
    const r = o.getCurrentResult();
    if (r.fetchStatus === 'idle' && r.status !== 'pending') return;
    await new Promise((res) => setTimeout(res, 5));
  }
  throw new Error('query did not settle');
}

/** The trophy page, open (subscribed) until `leave` is called. */
async function open(client: QueryClient) {
  const o = new InfiniteQueryObserver(client, trophyQuery(KEY));
  const leave = o.subscribe(() => undefined);
  // the cached pages are there at once
  const shownAtOnce = o.getCurrentResult().data?.pages.length ?? 0;
  await new Promise((res) => setTimeout(res, 0));
  await settled(o);
  return { o, leave, shownAtOnce };
}

/** Opens the trophy page, shows `pages` pages ("Show more") and leaves it, e.g. for an activity of the list. */
async function openAndExpand(client: QueryClient, pages: number) {
  const { o, leave } = await open(client);
  for (let p = 1; p < pages; p++) {
    await o.fetchNextPage();
    await settled(o);
  }
  expect(o.getCurrentResult().data!.pages.length).toBe(pages);
  leave();
  server.requests = [];
}

describe('coming back to a trophy page', () => {
  it('shows the pages already loaded and loads none of them again, also after more than a minute', async () => {
    const client = newClient();
    await openAndExpand(client, 5);
    later = 61_000;
    const { leave, shownAtOnce } = await open(client);
    leave();
    expect(shownAtOnce).toBe(5);
    expect(server.requests).toEqual([]);
  });

  it('loads every page shown again after a change of the data', async () => {
    const changes: [string, (client: QueryClient) => Promise<void>][] = [
      ['new name', (c) => c.invalidateQueries({ predicate: (q) => patchOutdates({ name: 'Long run' }, 57)(q.queryKey) })],
      ['new sport', (c) => c.invalidateQueries({ predicate: (q) => patchOutdates({ sport: 'ride' }, 57)(q.queryKey) })],
      ['hidden activity', (c) => c.invalidateQueries({ predicate: (q) => patchOutdates({ hidden: true }, 57)(q.queryKey) })],
      ['first day of the week', (c) => c.invalidateQueries({ predicate: (q) => isStaleAfter('data', q.queryKey) })],
      ['login or "Delete all data"', (c) => c.invalidateQueries()],
    ];
    for (const [change, invalidate] of changes) {
      const client = newClient();
      await openAndExpand(client, 3);
      await invalidate(client);
      const { leave, shownAtOnce } = await open(client);
      leave();
      expect(shownAtOnce, change).toBe(3);
      expect(server.requests, change).toEqual([0, 50, 100]);
    }
  });

  it('loads every page shown again when a job ends (import, sync, rebuild), while the page is open', async () => {
    const client = newClient();
    server.jobs = [job('running')];
    useImportJobs();
    const jobs = new QueryObserver(client, hooked.options as QueryObserverOptions<ImportJob[]>);
    const stopJobs = jobs.subscribe(() => undefined);
    await settled(jobs);

    const { o, leave } = await open(client);
    for (let p = 1; p < 4; p++) await o.fetchNextPage();
    await settled(o);
    server.requests = [];

    // the job list is polled: the job is over
    server.jobs = [job('done')];
    await jobs.refetch();
    await new Promise((res) => setTimeout(res, 0));
    await settled(o);
    leave();
    stopJobs();
    expect(server.requests).toEqual([0, 50, 100, 150]);
  });
});
