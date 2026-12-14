import {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, MoveRight} from 'lucide-react';
import {SOURCE_META, type AnswerBundle, type LiveRun} from './live';
import {displayDate, readingModel, sourceHref} from './reading-model';

const shortTitle = (title: string) => title.replace(/ — fictional demo$/i, '').replace(/^DEMO101 /, '').replace(/^./, c => c.toUpperCase());
const fullMode = {
  LIVE_WEB: 'Live research', LIVE_FIXTURE: 'Fictional course · live sources',
  LOCAL_FIXTURE: 'Local demo · fictional course', REPLAY: 'Archived answer',
};

export function Verification({run}: {run: LiveRun}) {
  const scope = run.answer?.scope;
  return (
    <details className="verification">
      <summary>How was this verified? <ChevronDown size={16}/></summary>
      <div>
        <p>{[scope?.school, scope?.campus, scope?.course, scope?.term].filter(Boolean).join(' · ')}</p>
        {run.collectionAttempts?.map((attempt, index) => (
          <section key={index}>
            <strong>{attempt.mode} · {attempt.outcome.replaceAll('_', ' ')}</strong>
            {' · '}{Math.max(0, Date.parse(attempt.finishedAt) - Date.parse(attempt.startedAt))} ms
            <p>{attempt.cleanup === 'not_created' ? 'No browser session created' :
              attempt.cleanup === 'released' ? 'Steel session released' : 'Session release unconfirmed'}</p>
            {attempt.sourceIds.map(id => <p key={id}>{SOURCE_META[id]?.label ?? id}</p>)}
            {attempt.failures.map((failure, i) => <p key={i}>{SOURCE_META[failure.sourceId]?.label ?? failure.sourceId} · {failure.code.replaceAll('_', ' ')}</p>)}
          </section>
        ))}
        {run.answer?.coverage.filter(c => c.status !== 'checked').map(c =>
          <p key={c.sourceId}>{SOURCE_META[c.sourceId]?.label ?? c.sourceId} · {c.reason ?? c.status}</p>)}
        {run.activities.length > 0 && <details><summary>Activity log <ChevronDown size={15}/></summary>
          <ol>{run.activities.map(item => <li key={item.seq}>{item.title}{item.detail && <span>{item.detail}</span>}</li>)}</ol>
        </details>}
      </div>
    </details>
  );
}

function PrintedDate({value}: {value: AnswerBundle['keyDates'][number]['value']}) {
  const [date, time] = displayDate(value).split(' at ');
  return <>{date}{time && <span> {time}</span>}</>;
}

function Document({answer, selected, onSelect, documents}: {
  documents?: Record<string,string>;
  answer: AnswerBundle; selected: string | undefined; onSelect: (id: string) => void;
}) {
  const page = useRef<HTMLElement>(null);
  const selectedQuote = answer.evidence.find(q => q.id === selected);
  const index = Math.max(0, answer.sources.findIndex(s => s.id === (selectedQuote?.snapshotId ?? selected)));
  const source = answer.sources[index];
  const bundled = documents?.[source?.id];
  const [file, setFile] = useState<{id:string; url:string}>();
  useEffect(() => {
    if (!bundled) return;
    const url = URL.createObjectURL(new Blob([source.title + '\n\n' + bundled], {type:'text/plain;charset=utf-8'}));
    setFile({id:source.id,url});
    return () => URL.revokeObjectURL(url);
  }, [bundled, source?.id, source?.title]);
  const link = documents ? (file?.id === source?.id ? file?.url : undefined) : source && sourceHref(source, answer.mode);
  const quotes = answer.evidence.filter(q => q.snapshotId === source?.id);
  const [original, setOriginal] = useState<{id: string; text: string}>();
  const local = answer.mode === 'LOCAL_FIXTURE';
  useEffect(() => {
    if (documents || !local || !link || !source) return;
    const controller = new AbortController();
    fetch(link, {signal: controller.signal}).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/plain')) return;
      const text = (await response.text()).split(/\r?\n\r?\n/).slice(1).join('\n\n');
      if (!controller.signal.aborted && text) setOriginal({id: source.id, text});
    }).catch(() => { /* Fall back to captured excerpts. */ });
    return () => controller.abort();
  }, [source?.id, link, local, documents]);
  useEffect(() => {
    const container = page.current;
    const mark = container?.querySelector('mark');
    if (container && mark) {
      const y = mark.getBoundingClientRect().top - container.getBoundingClientRect().top;
      if (y < 0 || y + mark.offsetHeight > container.clientHeight) {
        container.scrollTop += y - container.clientHeight / 3;
      }
    }
  }, [selected, original]);
  if (!source) return null;
  const text = bundled ?? (source.id === original?.id ? original?.text : undefined);
  const quote = selectedQuote?.quote ?? quotes[0]?.quote;
  const offset = text && quote ? text.indexOf(quote) : -1;
  const turn = (by: number) => onSelect(answer.sources[(index + by + answer.sources.length) % answer.sources.length].id);
  const date = source.updatedAt ?? source.publishedAt;
  return (
    <>
      <div className="source-nav">
        <label>Sources <span>{index + 1} / {answer.sources.length}</span><ChevronDown size={15}/>
          <select aria-label="Choose source" value={source.id} onChange={e => onSelect(e.target.value)}>
            {answer.sources.map(s => <option key={s.id} value={s.id}>{shortTitle(s.title)}</option>)}
          </select>
        </label>
        {answer.sources.length > 1 && <div>
          <button aria-label="Previous source" onClick={() => turn(-1)}><ChevronLeft/></button>
          <button aria-label="Next source" onClick={() => turn(1)}><ChevronRight/></button>
        </div>}
      </div>
      <article ref={page} className="paper" key={source.id}>
        <header>
          <h2>{shortTitle(source.title)}</h2>
          {date && <time dateTime={date}>{new Date(date).toLocaleDateString('en-US', {timeZone: 'America/Toronto', month:'long', day:'numeric', year:'numeric'})}</time>}
        </header>
        <div className="extracts" key={selected}>
          {text && quote && offset >= 0 ?
            <p>{text.slice(0, offset)}<mark>{quote}</mark>{text.slice(offset + quote.length)}</p> :
            quotes.map(q => <blockquote key={q.id}>{q.quote === quote ? <mark>{q.quote}</mark> : q.quote}</blockquote>)}
          {!quotes.length && <p>{text || 'No excerpt was cited from this page.'}</p>}
        </div>
        {link && <a href={link} target="_blank" rel="noreferrer">{local ? 'Open demo document' : 'Open original page'} <ArrowUpRight size={16}/></a>}
      </article>
    </>
  );
}

export function Reading({run, answer}: {run: LiveRun; answer: AnswerBundle}) {
  const {change, facts, initialId} = readingModel(answer);
  const [selected, setSelected] = useState(initialId);
  const paper = useRef<HTMLElement>(null);
  const goToQuote = (id: string) => {
    setSelected(id);
    if (window.matchMedia('(max-width: 850px)').matches) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!paper.current?.closest('.motion-none');
      paper.current?.scrollIntoView({block: 'start', behavior: reduced ? 'auto' : 'smooth'});
    }
  };
  const cite = (id: string | undefined) => {
    const n = answer.evidence.findIndex(q => q.id === id);
    if (n < 0 || !id) return null;
    const source = answer.sources.find(s => s.id === answer.evidence[n].snapshotId);
    if (!source) return null;
    return <button className="citation" aria-label={'View citation ' + (n + 1)} aria-pressed={selected === id}
      onClick={() => goToQuote(id)}>{shortTitle(source.title)}<ArrowUpRight size={14}/></button>;
  };
  const courseUrl = run.activities.find(a => a.title === 'Opening your enrolled course' && a.url?.startsWith('https://'))?.url;
  const confirmed = answer.keyDates.filter(d => d.status === 'confirmed');
  return (
    <div className="reading reveal">
      <article className="response">
        {answer.mode !== 'LIVE_WEB' && <p className="origin">{run.demoFiles ? 'DEMO101 · Fictional course' : fullMode[answer.mode]}</p>}
        <h1>{run.question}</h1>
        {change && (
          <div className="change">
            <div>
              <s><PrintedDate value={change.before}/></s>
              {cite(change.previous.evidenceIds[0])}
            </div>
            <MoveRight aria-hidden="true"/>
            <div>
              <strong><PrintedDate value={change.current.value}/></strong>
              {cite(change.current.evidenceIds[0])}
            </div>
          </div>
        )}
        <section className="prose">
          {!change && !facts.length && answer.summary.map((block, i) =>
            <p key={i}>{block.text} {cite(block.evidenceIds[0])}</p>)}
          {facts.map(fact => <p key={fact.id}>{fact.text} {cite(fact.evidenceIds[0])}</p>)}
          {answer.communityNotes.map((note,i) => <p key={i} className="opinion">A student wrote “{note.text}” {cite(note.evidenceIds[0])}</p>)}
          {answer.unknowns.map((gap,i) => <p key={i} className="unknown">{gap.startsWith('The checked sources did not provide late penalty')
            ? 'The course materials don’t specify a late penalty.' : gap}</p>)}
          {confirmed.length > 0 && <a className="calendar" href={run.demoFiles?.calendar ?? '/api/runs/' + encodeURIComponent(answer.runId) + '/calendar.ics'} download={run.demoFiles ? 'DEMO101-A2.ics' : true}>
            <CalendarPlus size={18}/> {confirmed.length === 1 ? 'Add to calendar' : 'Download confirmed dates'}
          </a>}
          {courseUrl && <a className="calendar" href={courseUrl} target="_blank" rel="noreferrer">Open Quercus <ArrowUpRight size={16}/></a>}
        </section>
        <Verification run={run}/>
      </article>
      {answer.sources.length > 0 && <aside className="source-reader" aria-label="Evidence workspace" ref={paper} aria-live="polite">
        <Document documents={run.demoFiles?.documents} answer={answer} selected={selected} onSelect={setSelected}/>
      </aside>}
    </div>
  );
}
