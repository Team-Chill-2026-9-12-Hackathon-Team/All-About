import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunSnapshotSchema } from '@allabout/contracts';
import { quoteExists } from '@allabout/evidence';
import { demo101Scope, demo101Sources, demo101Snapshot } from '../apps/server/src/demo101-fixtures.ts';
import { loadRootEnvironment } from '../apps/server/src/config.ts';

if (process.argv.includes('--live')) {
  loadRootEnvironment();
  const missing = ['STEEL_API_KEY', 'OPENAI_API_KEY', 'OPENAI_MODEL']
    .filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    console.error(JSON.stringify({passed: false, missingLiveConfiguration: missing}, null, 2));
    process.exit(1);
  }
}

const root = fileURLToPath(new URL('../', import.meta.url));
const webRoot = fileURLToPath(new URL('../apps/web/', import.meta.url));
const serverPort = 31991;
const webPort = 51991;
const serverUrl = `http://127.0.0.1:${serverPort}/api/health`;
const webUrl = `http://127.0.0.1:${webPort}/api/health`;
const children = [];

function start(args, cwd, env) {
  const child = spawn(process.execPath, args, {cwd, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  const service = {child, closed: once(child, 'close'), output: ''};
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => { service.output = (service.output + chunk).slice(-8192); });
  }
  children.push(service);
  return service;
}

async function waitFor(url, label, service) {
  let detail = 'timed out';
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const {exitCode, signalCode} = service.child;
    if (exitCode !== null || signalCode !== null) {
      const code = service.output.match(/\b(EADDRINUSE|EACCES|EPERM|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b/)?.[0];
      return {name: label, passed: false, detail: `Service exited (${code ?? exitCode ?? signalCode})`};
    }
    try {
      const response = await fetch(url, {signal: AbortSignal.timeout(1_000)});
      if (response.ok && (await response.json()).ok === true) return {name: label, passed: true};
      detail = `Unexpected health response (HTTP ${response.status})`;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return {name: label, passed: false, detail};
}

async function checkDemo(checks) {
  const signal = AbortSignal.timeout(10_000);
  async function request(path, init = {}) {
    const response = await fetch(new URL(path, webUrl), {...init, signal});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  }
  const ids = demo101Sources.map(source => source.id);
  const created = await request('/api/runs', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      query: 'Did the DEMO101 A2 deadline change?',
      scope: demo101Scope, mode: 'LOCAL_FIXTURE', sourceIds: ids,
    }),
  });
  const {runId} = await created.json();
  const path = '/api/runs/' + encodeURIComponent(runId);
  let snapshot;
  do {
    snapshot = RunSnapshotSchema.parse(await (await request(path)).json());
    if (['partial', 'completed', 'failed', 'cancelled', 'needs_input'].includes(snapshot.status)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (!signal.aborted);
  const {answer, collectionAttempts} = snapshot;
  const receipt = collectionAttempts?.[0];
  checks.push({
    name: 'DEMO101 local collection and cleanup',
    passed: snapshot.status === 'partial' && snapshot.mode === 'LOCAL_FIXTURE'
      && snapshot.cleanup === 'not_created' && snapshot.viewerUrl === null
      && collectionAttempts?.length === 1 && receipt.mode === 'LOCAL_FIXTURE'
      && receipt.outcome === 'captured' && receipt.cleanup === 'not_created'
      && receipt.sourceIds.length === ids.length && ids.every(id => receipt.sourceIds.includes(id)),
  });
  if (!answer) return;
  const documents = new Map(await Promise.all(ids.map(async id => {
    const text = await (await request('/api/demo101/' + encodeURIComponent(id))).text();
    return [id, text];
  })));
  const matches = answer.evidence.filter(item => {
    const source = answer.sources.find(page => page.id === item.snapshotId);
    if (!source) return false;
    const original = demo101Snapshot(source.sourceId, runId, source.fetchedAt);
    return original?.id === source.id && quoteExists(item.quote, original.text)
      && documents.get(source.sourceId)?.includes(original.text);
  });
  checks.push({
    name: 'Five quotes match all three original documents',
    passed: matches.length === 5 && matches.length === answer.evidence.length
      && new Set(matches.map(item => item.snapshotId)).size === 3,
  });
  const date = answer.keyDates[0];
  checks.push({
    name: 'Instructor extension and unknown late penalty',
    passed: answer.keyDates.length === 1 && date.status === 'confirmed'
      && date.value.iso === '2026-09-20T17:00:00-04:00'
      && date.evidenceIds.some(id => matches.some(item => item.id === id && item.authority === 'instructor'))
      && answer.conflicts.some(conflict => conflict.resolution === 'explicit_update')
      && answer.unknowns.some(item => /late penalty/i.test(item)),
  });
  const ics = await (await request(path + '/calendar.ics')).text();
  checks.push({
    name: 'Calendar exports only the revised deadline in UTC',
    passed: ics.match(/^BEGIN:VEVENT$/gm)?.length === 1
      && ics.match(/^DTSTART.*$/gm)?.length === 1 && /^DTSTART:20260920T210000Z$/m.test(ics),
  });
  const stream = await (await request(path + '/events')).text();
  const events = stream.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
  checks.push({
    name: 'Proxy replays the completed event stream',
    passed: events.length === snapshot.lastSeq && events.every((event, i) => event.runId === runId && event.seq === i + 1)
      && events.some(event => event.type === 'answer_ready')
      && events.at(-1)?.type === 'run_status' && events.at(-1).payload.status === snapshot.status,
  });
}

const checks = [];
try {
  const backend = start(['--import', 'tsx', 'apps/server/src/index.ts'], root, {HOST: '127.0.0.1', PORT: String(serverPort)});
  checks.push(await waitFor(serverUrl, 'isolated backend health', backend));
  if (checks[0].passed) {
    const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
    const vite = join(dirname(requireFromWeb.resolve('vite/package.json')), 'bin/vite.js');
    const frontend = start([vite], webRoot, {
      ALLABOUT_WEB_PORT: String(webPort), ALLABOUT_BACKEND_URL: `http://127.0.0.1:${serverPort}`,
    });
    checks.push(await waitFor(webUrl, 'isolated frontend API proxy', frontend));
  }
  if (checks.every(check => check.passed)) {
    try {
      await checkDemo(checks);
    } catch (error) {
      checks.push({name: 'DEMO101 through frontend proxy', passed: false, detail: error.name});
    }
  }
  const passed = checks.every((check) => check.passed);
  console.log(JSON.stringify({passed, checks}, null, 2));
  if (!passed) process.exitCode = 1;
} finally {
  for (const {child} of children) child.kill('SIGTERM');
  await Promise.all(children.map(({closed}) => closed));
}
