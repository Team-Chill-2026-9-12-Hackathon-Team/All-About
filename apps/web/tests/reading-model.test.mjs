import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readingModel, displayDate, sourceHref} from '../src/reading-model.ts';

const {answer} = JSON.parse(readFileSync(new URL('../../../outputs/demo-replay-snapshot.json', import.meta.url), 'utf8'));

test('the first page is the instructor notice and both dates point to their own source', () => {
  const {change, initialId, facts} = readingModel(answer);
  assert.equal(initialId, 'evidence-3');
  assert.equal(change.previous.evidenceIds[0], 'evidence-1');
  assert.equal(change.current.evidenceIds[0], initialId);
  assert.deepEqual(facts.map(f => f.text), ['Submit one PDF through the fictional course portal.']);
});

test('uses the campus time rather than converting to a viewer’s local zone', () => {
  const {change} = readingModel(answer);
  assert.equal(displayDate(change.before), 'Sep 18, 2026 at 5:00 PM EDT');
  assert.equal(displayDate(change.current.value), 'Sep 20, 2026 at 5:00 PM EDT');
  assert.equal(displayDate({precision:'date',date:'2026-10-01',timezone:null}), 'Oct 1, 2026');
});

test('a disputed or unconfirmed deadline never renders as a confirmed change', () => {
  const disputed = structuredClone(answer);
  disputed.conflicts[0].resolution = 'unresolved';
  assert.equal(readingModel(disputed).change, null);
  disputed.conflicts[0].resolution = 'explicit_update';
  disputed.keyDates[0].status = 'needs_confirmation';
  assert.equal(readingModel(disputed).change, null);
});

test('source navigation preserves local documents and rejects non-web destinations', () => {
  const source = answer.sources[0];
  assert.equal(sourceHref(source,'LOCAL_FIXTURE'), '/api/demo101/' + source.sourceId);
  assert.equal(sourceHref(source,'LIVE_FIXTURE'), source.url);
  assert.equal(sourceHref({...source,url:'file:///example.txt'}, 'LIVE_WEB'), undefined);
});

test('keeps distinct submission instructions and collapses identical wording', () => {
  const sample = structuredClone(answer);
  sample.claims[1].text = 'Submit one PDF.';
  assert.equal(readingModel(sample).facts.length, 1);
  sample.claims[1].text = 'Submit a separate ZIP archive.';
  assert.equal(readingModel(sample).facts.length, 2);
});
