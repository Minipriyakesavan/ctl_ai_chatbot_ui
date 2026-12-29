import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { api } from '../services/api';
import { IconButton } from './ui';

/** The plan, progress and result of a deep research, shown as an answer in the chat. */
export default function Research({ id, onDone }) {
  const [job, setJob] = useState(null);
  const [plan, setPlan] = useState([]);
  const [error, setError] = useState('');
  const load = useCallback(() => api(`/research/${id}`).then((j) => { setJob(j); setError(''); return j; }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load().then((j) => j && setPlan(j.plan)); }, [load]);
  const working = job?.status === 'queued' || job?.status === 'running';
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [working, load]);
  useEffect(() => { if (job?.status === 'done') onDone?.(); }, [job?.status, onDone]);

  if (!job) return <p className="note" role="status">{error || 'Loading…'}</p>;
  if (job.status === 'done') return null;
  const act = (path, body) => api(`/research/${id}/${path}`, 'POST', body || {}).then((j) => { setJob(j); setError(''); }).catch((e) => setError(e.message));
  return (
    <section className="research" aria-label="Deep research">
      {job.status === 'planned' ? (
        <>
          <h3>Research plan</h3>
          <p className="note">Change anything you like. The research takes several minutes, and you can close this page.</p>
          <ol>
            {plan.map((part, i) => (
              <li key={i}>
                <textarea rows={1} aria-label={`Part ${i + 1}`} maxLength={300} value={part} onChange={(e) => setPlan(plan.map((p, j) => (j === i ? e.target.value : p)))} />
                <IconButton label={`Remove part ${i + 1}`} disabled={plan.length === 1} onClick={() => setPlan(plan.filter((_, j) => j !== i))}><X size={16} /></IconButton>
              </li>
            ))}
          </ol>
          <div className="row">
            {plan.length < 6 && <button type="button" className="btn" onClick={() => setPlan([...plan, ''])}><Plus size={16} /> Add part</button>}
            <span className="grow" />
            <button type="button" className="btn" onClick={() => act('cancel')}>Cancel</button>
            <button type="button" className="btn primary" disabled={!plan.some((p) => p.trim())} onClick={() => act('start', { plan })}>Start</button>
          </div>
        </>
      ) : (
        <>
          <h3>{{ queued: 'Waiting to start', running: job.done < job.plan.length ? 'Researching' : 'Writing the report', cancelled: 'Research cancelled', failed: 'The research could not finish' }[job.status]}</h3>
          {job.error && <p className="error">{job.error}</p>}
          {working && (
            <>
              <p className="note progress" role="status"><span className="spinner" />{job.status === 'queued' ? 'Starting…'
                : job.done < job.plan.length ? `Searching the web. ${job.done} of ${job.plan.length} parts done.`
                  : 'All parts done. Writing the report…'} This takes a few minutes; you can close this page.</p>
              <progress aria-label="Research progress" max={job.plan.length + 1} value={job.status === 'queued' ? 0 : job.done + 0.5} />
            </>
          )}
          <ol>{job.plan.map((part, i) => <li key={i} className={i < job.done ? '' : 'note'}>{part} {i < job.done && <Check size={16} aria-label="Done" />}
            {job.status === 'running' && i >= job.done && i < job.done + 3 && <span className="spinner small" aria-label="Searching" />}</li>)}</ol>
          {working && (
            <div className="row between"><small role="status">Sources so far: {job.sources}</small><button type="button" className="btn" onClick={() => act('cancel')}>Cancel</button></div>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
