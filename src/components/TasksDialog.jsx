import React, { useCallback, useEffect, useState } from 'react';
import { Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { Confirm, Dialog, IconButton } from './ui';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function Editor({ task, model, onSaved, onClose, notify }) {
  const [form, setForm] = useState(task);
  const set = (change) => setForm((f) => ({ ...f, ...change }));
  const submit = (e) => {
    e.preventDefault();
    const { title, prompt, at, days } = form;
    const body = { title, prompt, at, days, zone: zone(), ...(form.id ? {} : model) };
    api(form.id ? `/tasks/${form.id}` : '/tasks', form.id ? 'PATCH' : 'POST', body).then(onSaved).catch((err) => notify(err.message));
  };
  return (
    <Dialog title={form.id ? 'Edit task' : 'New task'} onClose={onClose} keepOpen>
      <form onSubmit={submit}>
        <label>Name<input required maxLength={80} value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label>What should CTL AI do?<textarea required rows={4} maxLength={4000} placeholder="For example: Find new ODOT bid notices for geotechnical work and list them with dates." value={form.prompt} onChange={(e) => set({ prompt: e.target.value })} /></label>
        <label>Time<input required type="time" value={form.at} onChange={(e) => set({ at: e.target.value })} /><small>{zone()}</small></label>
        <fieldset>
          <legend>Days</legend>
          <div className="chips">{DAYS.map((d, i) => <button type="button" key={d} className="chip" aria-pressed={form.days.includes(i)} onClick={() => set({ days: form.days.includes(i) ? form.days.filter((x) => x !== i) : [...form.days, i].sort() })}>{d}</button>)}</div>
        </fieldset>
        <div className="row end"><button type="submit" className="btn primary" disabled={!form.days.length}>Save</button></div>
      </form>
    </Dialog>
  );
}

export default function TasksDialog({ model, onOpen, onClose, notify }) {
  const [tasks, setTasks] = useState(null);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const load = useCallback(() => api('/tasks').then((d) => setTasks(d.tasks)).catch((e) => notify(e.message)), [notify]);
  useEffect(() => { load(); }, [load]);
  const change = (t, body, method = 'PATCH') => api(`/tasks/${t.id}`, method, body).then(load).catch((e) => notify(e.message));
  return (
    <Dialog title="Scheduled tasks" onClose={onClose}>
      <div className="row between tasks-top">
        <p className="note">CTL AI does the work at the time you choose and saves the result in a chat.</p>
        <button type="button" className="btn" onClick={() => setEditing({ title: '', prompt: '', at: '09:00', days: [0] })}><Plus size={16} /> New</button>
      </div>
      <ul className="list">
        {(tasks || []).map((t) => (
          <li key={t.id}>
            <span className="grow">
              {t.session_id ? <button type="button" className="link" onClick={() => { onOpen(t.session_id); onClose(); }}>{t.title}</button> : t.title}
              <small className="block">{t.days.length === 7 ? 'Every day' : t.days.map((d) => DAYS[d]).join(', ')} at {t.at} · {t.paused ? 'Paused' : `Next: ${new Date(t.next).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}</small>
              {t.note && <small className="block error">{t.note}</small>}
            </span>
            <IconButton label={t.paused ? `Resume ${t.title}` : `Pause ${t.title}`} onClick={() => change(t, { paused: !t.paused })}>{t.paused ? <Play size={16} /> : <Pause size={16} />}</IconButton>
            <IconButton label={`Edit ${t.title}`} onClick={() => setEditing(t)}><Pencil size={16} /></IconButton>
            <IconButton label={`Delete ${t.title}`} onClick={() => setDeleting(t)}><Trash2 size={16} /></IconButton>
          </li>
        ))}
      </ul>
      {tasks && !tasks.length && <p className="note">You have no scheduled tasks.</p>}
      {editing && <Editor task={editing} model={model} notify={notify} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {deleting && <Confirm title={`Delete “${deleting.title}”?`} text="It will not run again. Past results stay in your chats." action="Delete" onConfirm={() => change(deleting, undefined, 'DELETE')} onClose={() => setDeleting(null)} />}
    </Dialog>
  );
}
