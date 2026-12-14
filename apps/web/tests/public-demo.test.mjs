import test from 'node:test';
import assert from 'node:assert/strict';
import {readingModel} from '../src/reading-model.ts';
import {publicDemo, sampleQuestions} from '../src/public-demo.ts';

const run = q => publicDemo(q, 'public-demo-test', Date.now());

test('the public deadline example checks quotes in all three bundled documents without an API', async () => {
  const r = await run(sampleQuestions[0]);
  assert.equal(r.answer.evidence.length, 5);
  assert.equal(Object.keys(r.demoFiles.documents).length, 3);
  for (const e of r.answer.evidence) assert.ok(r.demoFiles.documents[e.snapshotId].includes(e.quote));
  assert.equal(r.collectionAttempts[0].cleanup, 'not_created');
  assert.equal(r.answer.conflicts[0].resolution, 'explicit_update');
  assert.deepEqual(decodeURIComponent(r.demoFiles.calendar).match(/DTSTART:.*$/gm), ['DTSTART:20260920T210000Z']);
});

test('the other prompts separate unsupported penalties, submissions and opinions', async () => {
  const [format, late, student] = await Promise.all(sampleQuestions.slice(1).map(run));
  assert.equal(format.answer.requirements[0].text, 'Submit one PDF.');
  assert.match(late.answer.unknowns[0], /late penalty/);
  assert.equal(late.answer.communityNotes.length, 0);
  assert.match(readingModel(late.answer).initialId, /:demo101-syllabus$/);
  assert.equal(student.answer.communityNotes.length, 1);
  for (const r of [format, late, student]) assert.equal(r.demoFiles.calendar, null);
});

test('unrelated queries never receive the sample deadline', async () => {
  for (const q of ['When is CSC207 due?', 'A3 deadline?', 'DEMO101 final exam date?', 'When is reading week?', 'What is the weather?']) {
    assert.equal(await run(q), null);
  }
});
