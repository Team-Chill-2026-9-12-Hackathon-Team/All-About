import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { demo101Scope, demo101Sources } from '../src/demo101-fixtures.js';
import { createRunRuntime } from '../src/runtime.js';
import { collectPages, type QueryPlan } from '@allabout/browser';

const mocks = vi.hoisted(() => ({
  create: vi.fn(), release: vi.fn(), retrieve: vi.fn(),
  connect: vi.fn(), save: vi.fn(),
}));

vi.mock('steel-sdk', () => ({
  default: class {
    sessions = { create: mocks.create, release: mocks.release, retrieve: mocks.retrieve };
  },
}));
vi.mock('playwright', () => ({ chromium: { connectOverCDP: mocks.connect } }));
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
  readFile: async () => '',
  mkdir: async () => undefined,
  writeFile: mocks.save,
}));

const scope = { school: null, campus: null, term: null, course: 'DEMO101', section: null, entity: null };
const plan: QueryPlan = {
  runId: 'test-session',
  input: { query: 'When is it due?', scope, mode: 'LIVE_FIXTURE' },
  targets: ['a', 'b'].map((id) => ({
    id, label: id, kind: 'official' as const, scope, contentMode: 'fixture' as const,
    entryUrl: 'https://example.org/' + id, allowedHosts: ['example.org'], access: 'authorized' as const,
  })),
  requestedFields: ['deadline'],
  budget: { maxPages: 2, maxSteps: 6, timeoutMs: 60000 },
};
const session = { id: 's1', profileId: 'p1', debugUrl: 'https://example.org/view' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('STEEL_API_KEY', 'unit-test-only');
  mocks.create.mockResolvedValue(session);
  mocks.save.mockResolvedValue(undefined);
  mocks.connect.mockRejectedValue(new Error('secret-marker'));
  mocks.release.mockResolvedValue(undefined);
  mocks.retrieve.mockResolvedValue({ status: 'released' });
});

afterEach(() => { vi.unstubAllEnvs(); });

async function run(controller = new AbortController()) {
  const events: unknown[] = [];
  const batch = await collectPages(plan, (event) => events.push(event), controller.signal);
  expect(JSON.stringify({ events, batch })).not.toContain('secret-marker');
  expect(batch.pages).toEqual([]);
  expect(batch.failures.map((f) => [f.sourceId, f.code])).toEqual(
    ['a', 'b'].map((id) => [id, controller.signal.aborted ? 'CANCELLED' : 'NAVIGATION_FAILED']),
  );
  return batch.cleanup;
}

it('never allocates another session when profile persistence fails', async () => {
  mocks.save.mockRejectedValue(new Error('disk full'));
  expect(await run()).toBe('released');
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledTimes(1);
  expect(mocks.release.mock.calls[0]?.[0]).toBe('s1');
});

it('returns per-source failures and a receipt after CDP setup fails', async () => {
  expect(await run()).toBe('released');
  expect(mocks.connect).toHaveBeenCalledTimes(1);
  expect(mocks.retrieve.mock.calls[0]?.[0]).toBe('s1');
});

it('checks the remote status even when the release response is lost', async () => {
  mocks.release.mockRejectedValue(new Error('timeout'));
  expect(await run()).toBe('released');
  expect(mocks.release).toHaveBeenCalledTimes(1);
  expect(mocks.retrieve).toHaveBeenCalledTimes(1);
});

it('reports unconfirmed cleanup after two attempts', async () => {
  mocks.release.mockRejectedValue(new Error('timeout'));
  mocks.retrieve.mockRejectedValue(new Error('unreachable'));
  expect(await run()).toBe('release_failed');
  expect(mocks.release).toHaveBeenCalledTimes(2);
  expect(mocks.retrieve).toHaveBeenCalledTimes(2);
});

it('retries once if the first status is still live', async () => {
  mocks.retrieve.mockResolvedValueOnce({ status: 'live' });
  expect(await run()).toBe('released');
  expect(mocks.release).toHaveBeenCalledTimes(2);
});

it('skips creation if cancelled before setup', async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await run(controller)).toBe('not_created');
  expect(mocks.create).not.toHaveBeenCalled();
});

it('retains the ID and skips writes if cancelled during allocation', async () => {
  const controller = new AbortController();
  mocks.create.mockImplementation(async () => {
    controller.abort();
    return session;
  });
  expect(await run(controller)).toBe('released');
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledTimes(1);
});

it('closes the browser if the second page cannot be opened', async () => {
  const close = vi.fn().mockResolvedValue(undefined);
  mocks.connect.mockResolvedValue({
    contexts: () => [{ pages: () => [{}], newPage: async () => { throw new Error('secret-marker'); } }],
    close,
  });
  expect(await run()).toBe('released');
  expect(close).toHaveBeenCalledTimes(1);
  expect(mocks.release).toHaveBeenCalledTimes(1);
});

it.each([
  ['released', 'closed', 'released', 'no_pages'],
  ['release_failed', 'cleanup_failed', 'failed', 'no_pages'],
  ['not_created', 'unavailable', 'unavailable', 'not_configured'],
] as const)('keeps the live receipt (%s) through HTTP fallback and event replay',
  async (cleanup, viewerState, reason, outcome) => {
    if (cleanup === 'not_created') vi.stubEnv('STEEL_API_KEY', undefined);
    if (cleanup === 'release_failed') mocks.retrieve.mockRejectedValue(new Error('unreachable'));
    const app = buildApp({}, createRunRuntime({sources: [...demo101Sources]}));
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/runs',
        payload: {query: 'Did the DEMO101 A2 deadline change?', scope: demo101Scope, mode: 'LIVE_FIXTURE'},
      });
      expect(response.statusCode).toBe(202);
      const {runId, eventsUrl} = response.json();
      await vi.waitFor(async () => {
        const result = await app.inject({url: '/api/runs/' + runId});
        expect(result.json()).toMatchObject({
          status: 'partial', mode: 'LOCAL_FIXTURE', cleanup, viewerState, viewerUrl: null,
          collectionAttempts: [
            {mode: 'LIVE_FIXTURE', outcome, cleanup},
            {mode: 'LOCAL_FIXTURE', outcome: 'captured', cleanup: 'not_created'},
          ],
          answer: {keyDates: [{value: {iso: '2026-09-20T17:00:00-04:00'}}]},
        });
        expect(result.body).not.toContain('secret-marker');
      });
      const stream = await app.inject({url: eventsUrl});
      expect(stream.body).not.toContain('viewer_ready');
      expect(stream.body).not.toContain('secret-marker');
      expect(stream.body).toContain(JSON.stringify({reason}));
      expect(mocks.create).toHaveBeenCalledTimes(cleanup === 'not_created' ? 0 : 1);
    } finally {
      await app.close();
    }
  });
