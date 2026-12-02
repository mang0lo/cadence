import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { ImportErrorCode, ImportJob, ImportStatus } from '@cadence/shared';
import {
  currentJob,
  finishedSince,
  jobErrorText,
  jobPhaseLabel,
  jobSourceLabel,
  jobStepLabel,
  loadJobs,
  pastTrophyStep,
  stepKey,
  trophiesStoredSince,
  uploadFailure,
  uploadQueue,
  waitingJobs,
  wantsFullList,
  type JobsIo,
} from '@/features/platform/importJobs';
import { messages as platformMessages } from '@/features/platform/messages';
import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/errors';
import type { TFunction } from '@/lib/i18n';

let seq = 0;
function job(status: ImportStatus, over: Partial<ImportJob> = {}): ImportJob {
  seq++;
  return {
    id: over.id ?? `job-${seq}`,
    kind: 'import',
    status,
    phase: status === 'running' ? 'parse' : null,
    progress: 0,
    message: null,
    sourceName: 'export.zip',
    sizeBytes: null,
    stats: {} as ImportJob['stats'],
    error: null,
    createdAt: 1_700_000_000 + seq,
    startedAt: null,
    finishedAt: status === 'done' ? 1_700_000_100 + seq : null,
    etaS: null,
    step: null,
    ...over,
  };
}

/** t() that shows the key and its variables, enough to see which message is used. */
const t: TFunction = (key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key);

describe('current import job', () => {
  it('is the running job, not the newest queued one', () => {
    // the list is newest first: a derive queued by a settings change sits above the running import
    const queued = job('queued');
    const running = job('running');
    const old = job('done');
    expect(currentJob([queued, running, old])).toBe(running);
    expect(waitingJobs([queued, running, old])).toBe(1);
  });

  it('is the oldest queued job when none runs (the server runs them first in, first out)', () => {
    const newer = job('queued');
    const older = job('queued');
    expect(currentJob([newer, older, job('done')])).toBe(older);
    expect(waitingJobs([newer, older])).toBe(1);
  });

  it('is null when nothing is queued or running', () => {
    expect(currentJob([job('done'), job('failed'), job('cancelled')])).toBeNull();
    expect(waitingJobs([job('done')])).toBe(0);
    expect(currentJob([])).toBeNull();
  });
});

describe('finished jobs', () => {
  it('reports a job that was active before and is over now', () => {
    const a = job('running', { id: 'a' });
    const done = { ...a, status: 'done' as const };
    expect(finishedSince([a], [done])).toEqual([done]);
  });

  it('reports a job that started and finished between two fetches', () => {
    const old = job('done', { id: 'old' });
    const quick = job('done', { id: 'quick' });
    expect(finishedSince([old], [quick, old]).map((j) => j.id)).toEqual(['quick']);
  });

  it('reports nothing on the first load or when nothing changed', () => {
    const list = [job('done'), job('failed')];
    expect(finishedSince(undefined, list)).toEqual([]);
    expect(finishedSince(list, list)).toEqual([]);
    const running = job('running');
    expect(finishedSince([running], [running])).toEqual([]);
  });

  it('does not report a job that is still queued or running', () => {
    expect(finishedSince([], [job('queued'), job('running')])).toEqual([]);
  });
});

function fakeIo(list: ImportJob[], byId: Record<string, ImportJob> = {}) {
  return {
    list: vi.fn(async (limit?: number) => (limit ? list.slice(0, limit) : list)),
    get: vi.fn(async (id: string) => {
      const j = byId[id] ?? list.find((x) => x.id === id);
      if (!j) throw new Error('404');
      return j;
    }),
  } satisfies JobsIo;
}

describe('loading the job list', () => {
  it('loads the whole list the first time and when asked to', async () => {
    const list = [job('done')];
    const io = fakeIo(list);
    expect(await loadJobs(undefined, io, false)).toEqual({ jobs: list, full: true });
    expect(await loadJobs(list, io, true)).toEqual({ jobs: list, full: true });
    expect(io.list).toHaveBeenCalledWith();
  });

  it('polls only the running job while it runs', async () => {
    const queued = job('queued');
    const running = job('running', { id: 'r', progress: 0.2 });
    const prev = [queued, running];
    const io = fakeIo([], { r: { ...running, progress: 0.4 } });
    const res = await loadJobs(prev, io, false);
    expect(res.full).toBe(false);
    expect(res.jobs[0]).toBe(queued);
    expect(res.jobs[1]!.progress).toBe(0.4);
    expect(io.list).not.toHaveBeenCalled();
  });

  it('loads the whole list when the running job ended or is gone', async () => {
    const running = job('running', { id: 'r' });
    const after = [{ ...running, status: 'done' as const }];
    const io = fakeIo(after);
    expect(await loadJobs([running], io, false)).toEqual({ jobs: after, full: true });
    const gone = fakeIo([]);
    expect(await loadJobs([running], gone, false)).toEqual({ jobs: [], full: true });
  });

  it('only checks the newest job while nothing runs, and keeps the same list when nothing is new', async () => {
    const prev = [job('done', { id: 'n' }), job('done')];
    const io = fakeIo(prev);
    const res = await loadJobs(prev, io, false);
    expect(res).toEqual({ jobs: prev, full: false });
    expect(res.jobs).toBe(prev);
    expect(io.list).toHaveBeenCalledWith(1);
  });

  it('asks for the whole list only when invalidated, or now and then while a job runs', () => {
    const idle = [job('done'), job('failed')];
    const busy = [job('queued'), job('running')];
    // idle: the newest job is enough, however long ago the whole list was loaded
    expect(wantsFullList(idle, false, 60_000, 15_000)).toBe(false);
    expect(wantsFullList(idle, true, 0, 15_000)).toBe(true);
    // running: only that job, but the whole list at least every 15 s (jobs queued meanwhile)
    expect(wantsFullList(busy, false, 5_000, 15_000)).toBe(false);
    expect(wantsFullList(busy, false, 16_000, 15_000)).toBe(true);
    expect(wantsFullList(undefined, false, 60_000, 15_000)).toBe(false);
  });

  it('loads the whole list when the server started a job by itself', async () => {
    const prev = [job('done', { id: 'n' })];
    const server = [job('running', { id: 'coros' }), ...prev];
    const io = fakeIo(server);
    expect(await loadJobs(prev, io, false)).toEqual({ jobs: server, full: true });
  });
});

describe('failed uploads', () => {
  const tooLarge = new Error('Upload exceeds the size limit');
  const wrongType = new Error('Upload the export.zip (or export.xml) from the Health app, or FIT files (.fit / .zip)');

  it('shows what the server said about a single file', () => {
    expect(uploadFailure(t, 1, [{ name: 'export.zip', error: tooLarge }])).toBe(tooLarge);
    expect(uploadFailure(t, 1, [])).toBeNull();
    expect(uploadFailure(t, 5, [])).toBeNull();
  });

  it('names the files that failed among several, with the reason when only one did', () => {
    // five FIT files dropped, one refused: the user learns which one is missing and why
    expect((uploadFailure(t, 5, [{ name: 'c.gpx', error: wrongType }]) as Error).message).toBe(
      `platform.import.uploadsFailed({"count":1,"names":"c.gpx"}) ${wrongType.message}`,
    );
    const two = [
      { name: 'a.fit', error: tooLarge },
      { name: 'b.fit', error: new Error('network') },
    ];
    expect((uploadFailure(t, 5, two) as Error).message).toBe('platform.import.uploadsFailed({"count":2,"names":"a.fit, b.fit"})');
  });

  it('gives the reason in the user language (by its code), with what the server said as the detail', () => {
    const refused = new ApiError(413, 'too_large', 'Upload exceeds the size limit');
    const error = uploadFailure(t, 3, [{ name: 'big.zip', error: refused }]);
    expect(describeError(error, t)).toEqual({
      message: 'platform.import.uploadsFailed({"count":1,"names":"big.zip"}) common.errors.too_large',
      detail: 'Upload exceeds the size limit',
    });
  });

  it('takes files dropped during an upload into the running series instead of ignoring them', () => {
    const q = uploadQueue<string>();
    expect(q.add([])).toBe(false);
    expect(q.add(['a.fit', 'b.fit'])).toBe(true);
    expect(q.next()).toBe('a.fit');
    // dropped while a.fit uploads: the running series uploads it after b.fit
    expect(q.add(['c.fit'])).toBe(false);
    expect(q.waiting).toBe(2);
    expect(q.next()).toBe('b.fit');
    expect(q.next()).toBe('c.fit');
    expect(q.next()).toBeUndefined();
    // the series is over: the next drop starts a new one
    expect(q.add(['d.fit'])).toBe(true);
    expect(q.next()).toBe('d.fit');
    expect(q.next()).toBeUndefined();
  });
});

describe('job labels', () => {
  it('translates the phase, or the status while queued', () => {
    expect(jobPhaseLabel(t, job('running', { phase: 'derive' }))).toBe('platform.import.phases.derive');
    expect(jobPhaseLabel(t, job('queued'))).toBe('platform.import.status.queued');
    expect(jobPhaseLabel(t, job('running', { phase: null }))).toBe('platform.import.status.running');
  });

  it('translates the derive step by its id instead of showing the English label', () => {
    const j = job('running', { phase: 'derive', stepId: 'core.workouts', step: 'Workout streams, splits & best efforts' });
    expect(jobStepLabel(t, 'de', j)).toBe('platform.import.steps.workouts');
    expect(stepKey('core.workouts')).toBe('workouts');
    // the id is what counts: a label the server rewords keeps its translation
    expect(jobStepLabel(t, 'de', { ...j, step: 'Streams, splits and best efforts' })).toBe('platform.import.steps.workouts');
    // unknown steps only in English, with the server's label
    const unknown = job('running', { phase: 'derive', stepId: 'core.something-new', step: 'Something new' });
    expect(jobStepLabel(t, 'de', unknown)).toBeNull();
    expect(jobStepLabel(t, 'en', unknown)).toBe('Something new');
    expect(jobStepLabel(t, 'en', job('running', { phase: 'parse', step: null, stepId: null }))).toBeNull();
    expect(jobStepLabel(t, 'de', { ...j, status: 'done' })).toBeNull();
  });

  it("translates a failed job's error by its code, else shows the server's text", () => {
    expect(jobErrorText(t, 'Interrupted: the server stopped', 'interrupted')).toBe('platform.import.errors.interrupted');
    expect(jobErrorText(t, 'Source file is gone', 'source_gone')).toBe('platform.import.errors.sourceGone');
    expect(jobErrorText(t, 'Import worker exited unexpectedly (code 1)', 'worker_crashed')).toBe('platform.import.errors.crashed');
    // the code decides, not the wording
    expect(jobErrorText(t, 'Der Import-Thread ist abgestürzt', 'worker_crashed')).toBe('platform.import.errors.crashed');
    // any other error: the server's text is all there is
    expect(jobErrorText(t, 'Interrupted by nothing we know', 'failed')).toBe('Interrupted by nothing we know');
    // a file Cadence cannot read: the server's English details stay in the tooltip of the history cell
    const unreadable = 'Not a readable zip file: End of central directory record signature not found';
    expect(jobErrorText(t, unreadable, 'invalid_input')).toBe('platform.import.errors.invalidInput');
    expect(jobErrorText(t, 'Not resumed: local imports are disabled on this server', 'not_resumed')).toBe(
      'platform.import.errors.notResumed',
    );
    // without a code (a caller that passes only the text): the server's known wording
    expect(jobErrorText(t, 'Interrupted: the server stopped')).toBe('platform.import.errors.interrupted');
    expect(jobErrorText(t, 'File not found: /Users/me/Downloads/export.zip')).toBe('platform.import.errors.sourceGone');
    expect(jobErrorText(t, 'Not resumed: local imports are disabled on this server')).toBe('platform.import.errors.notResumed');
    // a code this version does not know yet
    expect(jobErrorText(t, 'Something new', 'toString' as ImportErrorCode)).toBe('Something new');
    expect(jobErrorText(t, 'Something else')).toBe('Something else');
  });

  it('has an English and a German message for every error code of the server but the catch-all', () => {
    // the codes of the shared contract (ImportErrorCode): a code added there needs a message in both languages
    const core = fs.readFileSync(fileURLToPath(new URL('../../../../../packages/shared/src/core.ts', import.meta.url)), 'utf8');
    const union = /export type ImportErrorCode =([^;]+);/.exec(core)?.[1] ?? '';
    const codes = [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1] as ImportErrorCode);
    expect(codes).toEqual(expect.arrayContaining(['interrupted', 'not_resumed', 'source_gone', 'worker_crashed', 'invalid_input']));
    for (const lang of ['en', 'de'] as const) {
      // this language only, without the English fallback of the app's t()
      const only: TFunction = (key) => {
        let cur: unknown = platformMessages[lang];
        for (const p of key.split('.').slice(1)) cur = (cur as Record<string, unknown> | undefined)?.[p];
        return typeof cur === 'string' ? cur : `missing ${key}`;
      };
      for (const code of codes.filter((c) => c !== 'failed')) {
        const text = jobErrorText(only, 'The server says', code);
        expect(text, `${lang} ${code}`).not.toBe('The server says');
        expect(text, `${lang} ${code}`).not.toMatch(/^missing /);
      }
    }
  });

  it('names COROS batches and rebuilds in the language of the interface', () => {
    expect(jobSourceLabel(t, job('done', { sourceName: 'COROS (3 activities)' }))).toBe(
      'platform.import.corosBatch({"count":3})',
    );
    expect(jobSourceLabel(t, job('done', { sourceName: 'COROS (1 activity)' }))).toBe(
      'platform.import.corosBatch({"count":1})',
    );
    expect(jobSourceLabel(t, job('done', { kind: 'rederive', sourceName: null }))).toBe('platform.import.rederive');
    expect(jobSourceLabel(t, job('done', { sourceName: 'export.zip' }))).toBe('export.zip');
  });

  it('knows every derive step of the server', () => {
    // the server reports the id of the running step (job.stepId): a step added there needs a translation
    const steps = serverSteps();
    expect(steps.length).toBeGreaterThan(10);
    for (const s of steps) expect(stepKey(s.id), `${s.id} (${s.label})`).not.toBeNull();
    // ids, not English labels, are what the translations hang on
    for (const s of steps) expect(stepKey(s.label), s.label).toBeNull();
  });
});

const serverSrc = fileURLToPath(new URL('../../../../server/src', import.meta.url));

/** The derive steps of the server (id and English label), from its sources. */
function serverSteps(): { id: string; label: string }[] {
  const steps: { id: string; label: string }[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.ts')) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(/id: '([a-z]+\.[a-z-]+)',\s*label: '([^']+)'/g)) steps.push({ id: m[1]!, label: m[2]! });
      }
    }
  };
  walk(serverSrc);
  return steps;
}

describe('trophies stored by a running job', () => {
  const at = (stepId: string | null, over: Partial<ImportJob> = {}) =>
    job('running', { id: 'r', phase: 'derive', stepId, ...over });

  it('reports a job once its derive runs a step after the trophy step, also when no poll saw the trophy step', () => {
    expect(trophiesStoredSince([at('consistency.achievements')], [at('maps.geometry')]).map((j) => j.id)).toEqual(['r']);
    expect(trophiesStoredSince([at('activities.analysis')], [at('health.sleep')]).map((j) => j.id)).toEqual(['r']);
    // a job started and already that far between two polls (a quick COROS batch)
    expect(trophiesStoredSince([job('done')], [at('maps.routes')]).map((j) => j.id)).toEqual(['r']);
    expect(trophiesStoredSince([at(null, { phase: 'parse' })], [at('maps.segments')]).map((j) => j.id)).toEqual(['r']);
  });

  it('reports it only once, and nothing before the trophy step is done, on the first load or for a finished job', () => {
    expect(trophiesStoredSince([at('maps.geometry')], [at('health.record-sources')])).toEqual([]);
    for (const step of ['core.workouts', 'connect.coros', 'consistency.achievements'])
      expect(trophiesStoredSince([at('core.workouts')], [at(step)]), step).toEqual([]);
    expect(trophiesStoredSince([at('core.workouts')], [at(null, { phase: 'finalize' })])).toEqual([]);
    expect(trophiesStoredSince(undefined, [at('maps.geometry')])).toEqual([]);
    // the job's end reloads everything (finishedSince)
    expect(trophiesStoredSince([at('core.workouts')], [job('done', { id: 'r', stepId: 'maps.geometry' })])).toEqual([]);
    expect(trophiesStoredSince([at('core.workouts')], [at('maps.geometry', { status: 'cancelled' })])).toEqual([]);
    expect(pastTrophyStep(at('maps.geometry', { phase: 'finalize' }))).toBe(false);
    // a step this version does not know: the job's end shows the trophies
    expect(pastTrophyStep(at('maps.something-new'))).toBe(false);
  });

  it('knows which derive steps of the server run after the trophy step', () => {
    // the server runs the core steps, then each feature's steps in the order of its feature list; a step's id starts
    // with the name of its feature
    const index = fs.readFileSync(path.join(serverSrc, 'features/index.ts'), 'utf8');
    const features = /export const features: Feature\[\] = \[([^\]]+)\]/.exec(index)?.[1]?.split(',').map((f) => f.trim());
    expect(features).toContain('consistency');
    const rank = (id: string) => (id.startsWith('core.') ? -1 : features!.indexOf(id.split('.')[0]!));
    const steps = serverSteps();
    // the trophy step is its feature's only step
    expect(steps.filter((s) => s.id.startsWith('consistency.')).map((s) => s.id)).toEqual(['consistency.achievements']);
    expect(steps.filter((s) => rank(s.id) > rank('consistency.achievements')).length).toBeGreaterThan(3);
    for (const s of steps)
      expect(pastTrophyStep(at(s.id)), s.id).toBe(rank(s.id) > rank('consistency.achievements'));
  });
});
