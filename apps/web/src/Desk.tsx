import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, History, KeyRound,
  Search, SlidersHorizontal, Trash2, X,
} from 'lucide-react';
import {HISTORY_KEY, SETTINGS_KEY, readHistory, readPreferences, type HistoryItem} from './history';
import {isTerminal, useLiveRun, type LiveRun} from './live';
import type {Institution} from './search-architecture';
import {VaultDrawer} from './VaultDrawer';
import {Reading} from './Reading';
import {Research} from './Research';
import {usePublicDemo, sampleQuestions} from './public-demo';
import './desk.css';

const showcase = import.meta.env.MODE === 'showcase';
const useResearch: (onSettled:(run:LiveRun)=>void, school:Institution) => ReturnType<typeof useLiveRun> = showcase ? usePublicDemo : useLiveRun;

const schools = {uoft: 'University of Toronto', waterloo: 'University of Waterloo'};
const demo = 'Did the DEMO101 A2 deadline change?';
const examples = {
  uoft: [
    'What are the prerequisites for CSC207H1?',
    'What does the Computer Science Specialist require?',
    'When and where is the Labour Day Carillon Recital?',
    "What is the Soldiers’ Tower carillon?",
    demo,
  ],
  waterloo: [
    'What are the prerequisites for CS 246 at Waterloo?',
    'When is Waterloo Fall reading week?',
    'What public events are happening at Waterloo this week?',
    'What do students say about CS 246, and what does the official calendar confirm?',
  ],
};

function Panorama({school}: {school: Institution}) {
  return <div className="landscape" aria-hidden="true">
    {(showcase ? ['uoft'] as const : ['uoft', 'waterloo'] as const).map(id =>
      <img key={id} className={school === id ? 'shown' : ''} src={'/' + id + '.webp'}
        alt="" fetchPriority={school === id ? 'high' : 'low'}/>
    )}
    <svg viewBox="0 0 170 84" className="swifts" fill="currentColor">
      <path d="M4 34q15-7 25 2 9-14 27-13-16 4-26 20Q19 33 4 34Z"/>
      <path d="M84 6q15-1 20 9 9-6 21-2-14 0-22 7-5-10-19-14Z"/>
      <path d="M111 62q11-7 21-3 6-11 18-12-11 4-17 17-11-6-22-2Z"/>
    </svg>
  </div>;
}

function Question({value, onChange, onAsk, followUp = false}: {
  value: string; onChange: (text: string) => void; onAsk: (text: string) => void; followUp?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    const measure = () => {
      node.style.height = 'auto';
      node.style.height = node.scrollHeight + 'px';
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [value]);
  return (
    <form className="ask" onSubmit={e => {e.preventDefault(); onAsk(value);}} role="search">
      <Search className="glass" aria-hidden="true"/>
      <textarea ref={area} aria-label={followUp ? 'Ask a follow-up' : 'Ask a question'} rows={1} maxLength={2000}
        placeholder={showcase ? 'Ask about DEMO101 A2…' : followUp ? 'Ask a follow-up…' : 'Courses, deadlines, events…'}
        value={value} onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault(); onAsk(value);
          }
        }}/>
      <button className="send" type="submit" aria-label="Send question" disabled={!value.trim()}><ArrowRight/></button>
    </form>
  );
}

function Desk() {
  const [school, setSchool] = useState<Institution>('uoft');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState(readHistory);
  const [prefs, setPrefs] = useState(readPreferences);
  const [panel, setPanel] = useState<'settings' | 'school' | 'examples' | 'history' | 'vault' | null>(null);
  const [search, setSearch] = useState('');
  const [deleted, setDeleted] = useState<HistoryItem | null>(null);
  const [storageError, setStorageError] = useState(false);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const latestSearch = useRef<HTMLInputElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const openDemo = useRef(new URLSearchParams(window.location.search).get('demo') === 'deadline');
  const submitting = useRef(false);

  function persist(run: LiveRun) {
    setHistory(rows => {
      const saved = rows.find(row => row.id === run.id);
      const item = {id:run.id, question:run.question, createdAt:run.createdAt, mode:run.mode,
        status:run.status, school:saved?.school ?? school};
      return [item, ...rows.filter(r => r.id !== item.id)].slice(0,40);
    });
  }
  const live = useResearch(persist, school);
  const {run} = live;
  const active = !!run && !isTerminal(run.status);
  const canFollowUp = run?.mode === 'LIVE_WEB';
  const filtered = history.filter(h => h.question.toLowerCase().includes(search.toLowerCase()));

  useEffect(() => {
    if (!openDemo.current) return;
    openDemo.current = false;
    void live.start(demo, {localDemo:true});
  }, [live.start]);
  useEffect(() => {
    if (run && run.id !== 'detecting' && !isTerminal(run.status)) persist(run);
  }, [run?.id, run?.status]);
  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(prefs));
      setStorageError(false);
    } catch {setStorageError(true);}
  }, [history, prefs]);
  useEffect(() => {
    if (!deleted) return;
    const timer = window.setTimeout(() => setDeleted(null), 6500);
    return () => clearTimeout(timer);
  }, [deleted]);
  useEffect(() => {
    if (panel === 'history') {
      historyDialog.current?.showModal();
      latestSearch.current?.focus();
    }
    else historyDialog.current?.close();
    if (!panel) return;
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPanel(null);
        if (panel === 'vault' || panel === 'settings') settingsButton.current?.focus();
      }
    }
    function close(e: PointerEvent) {
      if (panel === 'history' || panel === 'vault') return;
      if (!(e.target as Element).closest('[data-popover]')) setPanel(null);
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', close);
    };
  }, [panel]);

  function demoUrl(enabled: boolean) {
    const url = new URL(window.location.href);
    if (enabled) url.searchParams.set('demo', 'deadline');
    else url.searchParams.delete('demo');
    window.history.replaceState(null, '', url);
  }

  async function start(question: string, localDemo = false, parentRunId?: string) {
    if (!question.trim() || active || submitting.current) return;
    submitting.current = true;
    setPanel(null);
    if (!showcase) setInput('');
    demoUrl(localDemo);
    window.scrollTo(0,0);
    try {await live.start(question, {localDemo, parentRunId});}
    finally {submitting.current = false;}
  }

  async function home(nextSchool = school) {
    if (active && !(await live.cancel())) return;
    live.reset();
    demoUrl(false);
    setSchool(nextSchool);
    setInput('');
    setPanel(null);
    window.scrollTo(0,0);
  }

  async function restore(item: HistoryItem) {
    if (active && !(await live.cancel())) return;
    setPanel(null);
    setInput('');
    if (item.school) setSchool(item.school);
    else if (item.mode.endsWith('FIXTURE')) setSchool('uoft');
    demoUrl(false);
    window.scrollTo(0,0);
    await live.restore(item);
  }

  function remove(item: HistoryItem) {
    if (run?.id === item.id && active) return;
    setHistory(rows => rows.filter(row => row.id !== item.id));
    setDeleted(item);
  }

  const undo = deleted && <div className="undo" role="status">
    Question removed
    <button onClick={() => {setHistory(rows => [deleted,...rows.filter(r => r.id !== deleted.id)].slice(0,40));setDeleted(null);}}>Undo</button>
  </div>;

  return (
    <div className={'app motion-' + prefs.motion + (run ? ' article-view' : ' home-view')}>
      <header className="mast">
        <button className="brand" onClick={() => void home()} aria-label="AllAbout Campus home">
          <img src="/mark.svg" width="42" height="35" alt=""/>
          <span>AllAbout <i>Campus</i></span>
        </button>
        <nav aria-label="Desk">
          {showcase ? <a className="code-link" href="https://github.com/Team-Chill-2026-9-12-Hackathon-Team/All-About/tree/steel-demo-reliability" target="_blank" rel="noreferrer">GitHub</a> : <div className="anchor" data-popover="">
            <button className="school" aria-label="Choose university" aria-expanded={panel === 'school'}
              onClick={() => setPanel(panel === 'school' ? null : 'school')}>
              <span>{schools[school]}</span><b>{school === 'uoft' ? 'U of T' : 'Waterloo'}</b><ChevronDown size={16}/>
            </button>
            {panel === 'school' && <div className="popover schools">
              {(['uoft','waterloo'] as const).map(item => <button key={item} aria-pressed={item === school}
                onClick={() => {
                  if (item !== school && run) void home(item);
                  else {setSchool(item); setPanel(null);}
                }}>
                {schools[item]} {item === school && <Check size={17}/>}
              </button>)}
            </div>}
          </div>}
          <button className="history-link" aria-label="History" onClick={() => {setPanel('history');setSearch('');}}>
            <History size={19}/><span>History</span>
          </button>
          <div className="anchor" data-popover="">
            <button className="icon-button" aria-label="Settings" ref={settingsButton} aria-expanded={panel === 'settings'}
              onClick={() => setPanel(panel === 'settings' ? null : 'settings')}><SlidersHorizontal size={19}/></button>
            {panel === 'settings' && <div className="popover settings">
              {!showcase && <button onClick={() => setPanel('vault')}><KeyRound size={17}/>Keychain</button>}
              <label>Motion
                <select aria-label="Motion" value={prefs.motion}
                  onChange={e => setPrefs({...prefs,motion:e.target.value as typeof prefs.motion})}>
                  <option value="slide">Slide</option><option value="page">Page turn</option><option value="none">Off</option>
                </select>
              </label>
            </div>}
          </div>
        </nav>
      </header>

      {!run ? <main className="home">
        <Panorama school={school}/>
        <div className="intro reveal">
          <h1>Ask about <em>campus<svg aria-hidden="true" viewBox="0 0 315 21" preserveAspectRatio="none">
            <path d="M3 16 Q130 -5 309 10 Q272 9 248 13"/>
          </svg></em>.</h1>
          <Question value={input} onChange={setInput} onAsk={q => void start(q)}/>
          {live.transportError && <p role="alert">{live.transportError}</p>}
          <div className="shortcuts">
            {school === 'uoft' && <button onClick={() => void start(demo,true)}>Try the demo <ArrowUpRight size={16}/></button>}
            <div className="anchor" data-popover="">
              <button aria-expanded={panel === 'examples'} onClick={() => setPanel(panel === 'examples' ? null : 'examples')}>
                Browse questions <ChevronDown size={16}/>
              </button>
              {panel === 'examples' && <div className="popover examples">
                {(showcase ? sampleQuestions : examples[school]).map(q => <button key={q} onClick={() => void start(q, showcase && q === demo)}>{q}<ArrowUpRight size={16}/></button>)}
              </div>}
            </div>
          </div>
        </div>
      </main> : (
        <main className="desk" key={run.createdAt}>
          <button className="back" onClick={() => void home()}><ArrowLeft size={17}/>New question</button>
          {run.viewerState === 'cleanup_failed' && <p role="alert">Steel could not confirm release. Check the session in Steel.</p>}
          {live.transportError && live.transportError !== run.error?.message && <p role="alert">{live.transportError}</p>}
          {run.answer ? <>
            <Reading run={run} answer={run.answer}/>
            {!showcase && <div className="follow-up"><Question value={input} onChange={setInput} followUp={canFollowUp}
              onAsk={q => void start(q, false, canFollowUp ? run.id : undefined)}/></div>}
          </> : <Research run={run} live={live}
            retry={() => void start(run.question,run.mode === 'LOCAL_FIXTURE')}
            sample={() => { if (school === 'uoft') void start(demo,true); else window.location.assign('/?demo=deadline'); }}/>}
        </main>
      )}

      <dialog ref={historyDialog} className="history-drawer" aria-labelledby="history-heading"
        onCancel={()=>setPanel(null)} onClick={e=>{if(e.target === e.currentTarget)setPanel(null);}}>
        <div className="history-inner">
          <div className="drawer-heading"><h2 id="history-heading">History</h2>
            <button className="icon-button" aria-label="Close history" onClick={()=>setPanel(null)}><X/></button>
          </div>
          <label className="history-search"><Search size={18}/><input type="search" ref={latestSearch} aria-label="Search history"
            value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find a question…"/></label>
          {storageError && <p>History storage is unavailable.</p>}
          {!filtered.length && <p>{search ? 'No matching questions.' : 'Your past questions will appear here.'}</p>}
          <div className="history-list">
            {filtered.map(item => <div className="history-item" key={item.id}>
              <button className="history-open" onClick={()=>void restore(item)}>{item.question}
                <time>{new Date(item.createdAt).toLocaleString('en-CA',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
              </button>
              <button className="icon-button" aria-label={'Delete inquiry: '+item.question}
                disabled={active && run?.id===item.id} onClick={()=>remove(item)}><Trash2 size={16}/></button>
            </div>)}
          </div>
          {undo}
        </div>
      </dialog>
      {!showcase && panel === 'vault' && <VaultDrawer open onClose={() => {setPanel(null);settingsButton.current?.focus();}}/>}
      {panel !== 'history' && undo}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Desk/></React.StrictMode>);
