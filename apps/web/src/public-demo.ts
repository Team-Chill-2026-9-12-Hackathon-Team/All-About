import {useState} from 'react';
import {BrowserBatchSchema, type QueryPlan} from '@allabout/contracts';
import {buildAnswer} from '@allabout/evidence';
import {validateAnswerBundle} from '../../server/src/answer-validator.ts';
import {answerToIcs} from '../../server/src/calendar.ts';
import {demo101Scope, demo101Snapshot, demo101Sources} from '../../server/src/demo101-fixtures.ts';
import type {LiveController, LiveRun} from './live.ts';

export const sampleQuestions = [
  'Did the DEMO101 A2 deadline change?',
  'What file format should I submit for A2?',
  'Does the syllabus specify a late penalty?',
  'What did a student remember about last year?',
];

// These are the only materials available in the browser-only edition.
function fieldsFor(question: string) {
  const q = question.toLowerCase().replace(/demo\s*101\b/g, '');
  if (/\b[a-z]{2,}\s*\d{3}|\b(?:a|assignment\s*)\s*(?!2\b)\d+|\b(?:exam|quiz|midterm|final|tuition|registration|event|reading week|winter|summer|a1|a3)\b/.test(q)) return [];
  if (!/\b(a2|assignment|deadline|extension|late|penalty|file|pdf|submit|format|due|student\w*|discussion|last year)\b|demo\s*101|截止|延期|迟交|扣分|文件|格式|同学|去年/i.test(question)) return [];
  const fields = [];
  if (/\b(deadline|due|when|extension|extend\w*|date|change\w*)\b|截止|延期/.test(q)) fields.push('deadline');
  if (/\b(format|file|pdf|submit|upload|requirements?)\b|格式|文件/.test(q)) fields.push('submission_format');
  if (/\b(late|penalt\w*|deduct\w*)\b|迟交|扣分/.test(q)) fields.push('late_penalty');
  if (/\b(student\w*|last year|discussion|friday)\b|同学|去年/.test(q)) fields.push('community_note');
  if (fields.includes('deadline')) return ['deadline','submission_format','late_penalty'];
  return fields;
}

export async function publicDemo(question: string, id: string, createdAt: number): Promise<LiveRun | null> {
  const requestedFields = fieldsFor(question);
  if (!requestedFields.length) return null;
  const startedAt = new Date().toISOString();
  const plan: QueryPlan = {
    runId:id, input:{query:question, scope:demo101Scope, mode:'LOCAL_FIXTURE'},
    targets:demo101Sources.map(s => ({...s, allowedHosts:[...s.allowedHosts]})),
    requestedFields, budget:{maxPages:3, maxSteps:3, timeoutMs:10000},
  };
  const batch = BrowserBatchSchema.parse({
    pages:demo101Sources.map(s => demo101Snapshot(s.id, id, startedAt)!),
    failures:[], cleanup:'not_created',
  });
  const result = await buildAnswer(plan, batch, new AbortController().signal);
  const answer = validateAnswerBundle(plan, batch, result);
  // Only discuss the student recollection when comparing dates or asking about peers.
  if (!requestedFields.some(f => f === 'deadline' || f === 'community_note')) answer.communityNotes = [];
  const ics = answerToIcs(answer);
  return {
    id, question, createdAt, mode:'LOCAL_FIXTURE', executionKind:'local_fixture',
    viewerState:'unavailable', viewerUrl:null, viewerClosed:true, viewerReason:null,
    status:answer.unknowns.length ? 'partial' : 'completed', currentUrl:null, lastPage:null,
    capturedPages:[], activities:[], error:null, clarification:null, lastSeq:0,
    collectionAttempts:[{mode:'LOCAL_FIXTURE', startedAt, finishedAt:new Date().toISOString(),
      outcome:'captured', cleanup:'not_created', sourceIds:batch.pages.map(s => s.sourceId), failures:[]}],
    answer, demoFiles:{
      documents:Object.fromEntries(batch.pages.map(s => [s.id, s.text])),
      calendar:ics ? 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics) : null,
    },
  };
}

export function usePublicDemo(onSettled: (run:LiveRun) => void): LiveController {
  const [run,setRun] = useState<LiveRun|null>(null);
  const [transportError,setError] = useState<string|null>(null);
  async function open(question:string,id:string,createdAt:number,save:boolean) {
    try {
      const next = await publicDemo(question.trim(),id,createdAt);
      if (!next) {
        setError('This demo covers DEMO101 A2 only. Try its deadline, file format or late policy.');
        return;
      }
      setError(null);
      setRun(next);
      if (save) onSettled(next);
    } catch {
      setError('The sample documents could not be verified. Please reload the demo.');
    }
  }
  return {run, transportError, executionUnavailable:false,
    start:question => open(question,crypto.randomUUID(),Date.now(),true),
    restore:item => open(item.question,item.id,item.createdAt,false),
    reset:() => {setRun(null);setError(null);},
    cancel:async () => true, clarify:async () => {},
  };
}
