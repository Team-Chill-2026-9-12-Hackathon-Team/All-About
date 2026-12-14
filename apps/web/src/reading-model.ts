import type {AnswerBundle, DateValue, PublicSource} from './live.ts';

export function sourceHref(source: PublicSource, mode: AnswerBundle['mode']) {
  if (mode === 'LOCAL_FIXTURE') return '/api/demo101/' + encodeURIComponent(source.sourceId);
  try {
    const url = new URL(source.url);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch { /* A quote is still readable without a valid link. */ }
  return undefined;
}

export function displayDate(value: DateValue) {
  if (value.precision === 'unknown') return value.raw;
  // Preserve the source's wall clock, independent of the reader's time zone.
  const timed = value.precision === 'instant';
  const date = new Date(timed ? value.iso.slice(0, 19) + 'Z' : value.date + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return timed ? value.iso : value.date;
  const day = date.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
  if (!timed) return day;
  const time = date.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'UTC'});
  return day + ' at ' + time + ' ' + value.timezone;
}

export function readingModel(answer: AnswerBundle) {
  const update = answer.conflicts.find(c => c.field === 'deadline' && c.resolution === 'explicit_update');
  const current = answer.keyDates.find(d => d.status === 'confirmed' && d.claimId === update?.selectedClaimId);
  const previous = answer.claims.find(c => c.status === 'superseded' && c.dateValue && update?.claimIds.includes(c.id));
  const change = current && previous?.dateValue ? {current, previous, before: previous.dateValue} : null;
  const seen = new Set<string>();
  const facts = answer.claims.filter(c => {
    if (c.status !== 'supported' || c.field === 'community_note' || c.id === change?.current.claimId) return false;
    if (answer.communityNotes.some(note => note.claimIds.includes(c.id))) return false;
    const key = c.text.replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Keep the more specific instruction when both documents say the same
  // thing and one also names the submission destination.
  const distinct = facts.filter(fact => {
    if (fact.field !== 'submission_format') return true;
    const stem = fact.text.trim().replace(/\.$/, '');
    return !facts.some(other => other.field === fact.field && other !== fact &&
      other.text.trim().startsWith(stem + ' through '));
  });
  const initialId = change?.current.evidenceIds[0] ?? distinct[0]?.evidenceIds[0]
    ?? answer.communityNotes[0]?.evidenceIds[0] ?? answer.summary[0]?.evidenceIds[0] ?? answer.sources[0]?.id;
  return {change, facts: distinct, initialId};
}
