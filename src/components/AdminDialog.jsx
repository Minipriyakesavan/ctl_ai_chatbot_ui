import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { ManageConnectors } from './Connectors';
import { Dialog } from './ui';

const TABS = { Approvals: 'assistants', People: 'users', Usage: 'usage', Feedback: 'feedback', Connectors: 'connectors', Activity: 'audit' };
const n = (v) => (v || 0).toLocaleString();
const when = (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–');

function Table({ head, rows, empty }) {
  if (!rows.length) return <p className="note">{empty}</p>;
  return (
    <div className="table"><table>
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

function Approval({ item, reload, notify }) {
  const [file, setFile] = useState(null);
  const decide = (approve) => api(`/admin/assistants/${item.id}`, 'POST', { approve, version: item.version })
    .then(() => { notify(approve ? 'Approved. Everyone can use it now.' : 'Refused. Only its owner can use it.'); reload(); })
    .catch((e) => { notify(e.message); reload(); });
  const read = (f, start = 0) => api(`/admin/assistants/${item.id}/files/${f.id}?start=${start}`)
    .then((d) => setFile((old) => ({ ...f, text: (start ? old.text : '') + d.text, next: d.next }))).catch((e) => notify(e.message));
  return (
    <section className="approval">
      <h3>{item.name} <small>by {item.by}</small></h3>
      <p>{item.description}</p>
      <pre className="plain">{item.instructions || 'No instructions'}</pre>
      <p className="note">Can use: {item.tools.map((t) => t.replace('_', ' ')).join(', ') || 'no tools'}. Everyone will be able to read what is in these files through its answers:</p>
      <div className="chips">{item.files.map((f) => <button type="button" className="chip" key={f.id} onClick={() => read(f)}>{f.name}</button>)}{!item.files.length && <span className="note">No files</span>}</div>
      {file && <pre className="plain">{file.text}</pre>}
      {file?.next && <p className="error">This file is longer than what is shown. <button type="button" className="btn" onClick={() => read(file, file.next)}>Show more</button></p>}
      <div className="row end"><button type="button" className="btn" onClick={() => decide(false)}>Refuse</button><button type="button" className="btn primary" onClick={() => decide(true)}>Approve</button></div>
    </section>
  );
}

function Limit({ user, notify }) {
  const [value, setValue] = useState(user.limit ?? '');
  const save = () => {
    if (String(value) === String(user.limit ?? '')) return;
    api(`/admin/users/${encodeURIComponent(user.lid)}/limit`, 'PUT', { limit: value === '' ? null : Number(value) }).then(() => notify('Limit saved.')).catch((e) => notify(e.message));
  };
  return <input type="number" min="0" className="limit" aria-label={`Daily token limit for ${user.lid}`} placeholder="Default" value={value} onChange={(e) => setValue(e.target.value)} onBlur={save} />;
}

export default function AdminDialog({ onClose, notify, initialTab = 'Approvals' }) {
  const [tab, setTab] = useState(initialTab);
  const [data, setData] = useState({});
  const path = TABS[tab];
  const load = useCallback(() => path !== 'connectors' && api(`/admin/${path}`).then((d) => setData((all) => ({ ...all, [path]: d }))).catch((e) => notify(e.message)), [path, notify]);
  useEffect(() => { load(); }, [load]);
  const d = data[path];
  return (
    <Dialog title="Administration" onClose={onClose} className="wide">
      <div className="settings">
        <div className="tabs" role="group" aria-label="Administration sections">{Object.keys(TABS).map((t) => <button type="button" key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}</div>
        <div className="tab-body">
          {!d && tab !== 'Connectors' && <p className="note">Loading…</p>}
          {d && tab === 'Approvals' && (d.assistants.length ? d.assistants.map((a) => <Approval key={a.id + a.version} item={a} reload={load} notify={notify} />) : <p className="note">Nothing is waiting for approval.</p>)}
          {d && tab === 'People' && (
            <>
              <p className="note">Daily limit is in tokens. Empty uses the company default, 0 means no limit. Chat text is never shown here.</p>
              <Table empty="No one has used CTL AI yet." head={['Person', 'Chats', 'Last used', 'Today', 'All time', 'Daily limit']} rows={d.users.map((u) => [u.name || u.lid, n(u.chats), when(u.last), n(u.today), n(u.total), <Limit key={u.lid} user={u} notify={notify} />])} />
            </>
          )}
          {d && tab === 'Usage' && (
            <>
              <h3>Models, last 30 days</h3>
              <Table empty="No model use recorded yet." head={['Model', 'Tokens']} rows={d.models.map((m) => [m.name, n(m.tokens)])} />
              <h3>By day</h3>
              <Table empty="No use recorded yet." head={['Date', 'Tokens']} rows={[...d.daily].reverse().map((x) => [x.date, n(x.tokens)])} />
            </>
          )}
          {d && tab === 'Feedback' && <Table empty="No feedback yet." head={['Rating', 'Comment', 'Model', 'Person', 'When']} rows={d.feedback.map((f) => [f.rating === 'up' ? 'Good' : 'Bad', f.comment || '–', f.model, f.by, when(f.at)])} />}
          {tab === 'Connectors' && <ManageConnectors notify={notify} />}
          {d && tab === 'Activity' && <Table empty="No admin activity yet." head={['When', 'Who', 'Action', 'Target', 'Details']} rows={d.audit.map((a) => [when(a.at), a.by, a.action, a.target, Object.entries(a.details).map(([k, v]) => `${k}: ${v}`).join(', ')])} />}
        </div>
      </div>
    </Dialog>
  );
}
