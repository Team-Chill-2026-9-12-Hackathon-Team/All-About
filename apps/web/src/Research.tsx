import {useEffect, useState} from 'react';
import {ArrowRight, RotateCcw, Square} from 'lucide-react';
import {isTerminal, type LiveController, type LiveRun} from './live';
import {Verification} from './Reading';

function Viewer({url}: {url: string}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const t = window.setTimeout(() => setState(s => s === 'loading' ? 'error' : s), 10000);
    return () => window.clearTimeout(t);
  }, [attempt]);
  let target: URL;
  try { target = new URL(url); } catch { return null; }
  if (target.protocol !== 'https:' || !(target.hostname === 'steel.dev' || target.hostname.endsWith('.steel.dev'))) return null;
  const interactive = target.searchParams.get('interactive') === 'true';
  return (
    <div className="viewer" data-testid="steel-live-frame">
      {interactive && <a href={url} target="_blank" rel="noreferrer">Open sign-in window</a>}
      <iframe key={attempt} title="Steel live browser" src={url} tabIndex={interactive ? 0 : -1}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock" referrerPolicy="no-referrer"
        style={{pointerEvents: interactive ? 'auto' : 'none'}} onLoad={() => setState('ready')} onError={() => setState('error')}/>
      {state === 'error' && <button onClick={() => {setState('loading'); setAttempt(a => a + 1);}}>Reload viewer</button>}
    </div>
  );
}

export function Research({run, live, retry, sample}: {
  run: LiveRun; live: LiveController; retry: () => void; sample: () => void;
}) {
  const [detail, setDetail] = useState('');
  const active = !isTerminal(run.status);
  const unavailable = /api key|openai|steel_api_key|configured/i.test(run.error?.message ?? '');
  const status = run.status === 'cancelling' ? 'Stopping…'
    : run.status === 'synthesizing' ? 'Checking the evidence…'
    : run.status === 'browsing' ? 'Reading the sources…' : 'Finding sources…';
  const preview = run.capturedPages.filter(p => p.screenshotRef).at(-1);
  return (
    <section className="research reveal">
      <h1>{run.question}</h1>
      {run.clarification ?
        <form className="clarification" onSubmit={e => { e.preventDefault(); if (detail.trim()) void live.clarify(detail); }}>
          <label htmlFor="detail">{run.clarification.question}</label>
          <div className="ask"><input id="detail" autoFocus value={detail} onChange={e=>setDetail(e.target.value)} placeholder="Add details…"/>
            <button className="send" aria-label="Continue" disabled={!detail.trim()}><ArrowRight/></button></div>
        </form>
        : active ?
          <div className="working" role="status"><i/>{status}</div> :
          <p role="status">{run.status === 'cancelled' ? 'Search stopped.' : unavailable
            ? 'Live search isn’t connected. You can still explore the sample course.' :
            run.error?.message ?? 'No answer was available for this question.'}</p>}
      {active ? <button className="text-action" disabled={run.status === 'cancelling' || run.id === 'detecting'} onClick={() => void live.cancel()}>
        <Square size={13}/>Stop search
      </button> :
        <div className="retry-actions"><button className="text-action" onClick={retry}><RotateCcw size={16}/> Try again</button>
          {unavailable && <button className="text-action" onClick={sample}>Try the demo <ArrowRight size={16}/></button>}</div>}
      {active && run.viewerUrl && !run.viewerClosed ? <Viewer key={run.viewerUrl} url={run.viewerUrl}/> :
        active && preview && <img className="preview" src={preview.screenshotRef} alt={preview.title}/>}
      {(run.activities.length > 0 || !!run.collectionAttempts?.length) && <Verification run={run}/>}
    </section>
  );
}
