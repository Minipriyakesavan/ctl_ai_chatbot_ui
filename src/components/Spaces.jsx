import React, { useRef, useState } from 'react';
import { Bot, Folder, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { api, uploadFile } from '../services/api';
import { Confirm, Dialog, IconButton, Switch } from './ui';

const COLOURS = ['red', 'orange', 'green', 'blue', 'purple', 'grey'];
const STATUS = { private: 'Only you', pending: 'Waiting for approval', shared: 'Shared with CTL' };
const NEW = { name: '', description: '', instructions: '', colour: 'blue', starters: [], files: [], tools: ['web_search', 'create_file', 'create_image', 'analyze_data'], status: 'private' };

export function SpaceIcon({ space, size = 18 }) {
  const Icon = space.kind === 'project' ? Folder : Bot;
  return <Icon size={size} className={`c-${space.colour}`} aria-hidden="true" />;
}

function Editor({ space, onSaved, onClose, notify }) {
  const [form, setForm] = useState(space);
  const [share, setShare] = useState(space.status !== 'private');
  const [busy, setBusy] = useState('');
  const picker = useRef(null);
  const project = form.kind === 'project';
  const set = (change) => setForm((f) => ({ ...f, ...change }));
  const field = (name) => ({ value: form[name], onChange: (e) => set({ [name]: e.target.value }) });

  const add = async (list) => {
    setBusy('Uploading…');
    for (const file of Array.from(list)) {
      try {
        const saved = await uploadFile(file, () => {}); // eslint-disable-line no-await-in-loop
        setForm((f) => ({ ...f, files: [...f.files, saved] }));
      } catch (e) { notify(e.message); }
    }
    setBusy('');
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy('Saving…');
    const { name, description, instructions, colour } = form;
    const body = { name, description, instructions, colour, files: form.files.map((f) => f.id), starters: form.starters.filter((s) => s.trim()) };
    if (!project) body.tools = form.tools;
    try {
      let saved = await (form.id ? api(`/spaces/${form.id}`, 'PATCH', body) : api('/spaces', 'POST', { ...body, kind: form.kind }));
      set({ id: saved.id }); // so saving again never makes a second one
      if (!project && share !== (saved.status !== 'private')) saved = await api(`/spaces/${saved.id}`, 'PATCH', { share });
      if (saved.status === 'pending') notify('Saved. An administrator needs to approve this before others can use it.');
      onSaved();
    } catch (err) { notify(err.message); setBusy(''); }
  };
  const tool = (name, on) => set({ tools: on ? [...form.tools, name] : form.tools.filter((t) => t !== name) });

  return (
    <Dialog title={`${form.id ? 'Edit' : 'New'} ${form.kind}`} onClose={onClose} keepOpen>
      <form onSubmit={submit}>
        <label>Name<input required maxLength={60} {...field('name')} /></label>
        <label>Short description<input maxLength={200} {...field('description')} /></label>
        <label>Instructions<textarea rows={5} maxLength={8000} placeholder={project ? 'For example: This is the Oak Street bridge. Use the 2026 survey.' : 'For example: You help write field reports. Always ask for the boring number.'} {...field('instructions')} /></label>
        <fieldset>
          <legend>Colour</legend>
          <div className="row">{COLOURS.map((c) => <button key={c} type="button" className={`swatch c-${c}`} aria-label={c} aria-pressed={form.colour === c} onClick={() => set({ colour: c })} />)}</div>
        </fieldset>
        <fieldset>
          <legend>Files it can read</legend>
          <ul className="list">
            {form.files.map((f) => <li key={f.id}><span className="ellipsis">{f.name}</span><IconButton label={`Remove ${f.name}`} onClick={() => set({ files: form.files.filter((x) => x.id !== f.id) })}><X size={16} /></IconButton></li>)}
          </ul>
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => picker.current.click()}><Upload size={16} /> Add files</button>
          <input ref={picker} type="file" hidden multiple onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </fieldset>
        {!project && (
          <>
            <label>Starter questions (one per line, up to 4)
              <textarea rows={3} value={form.starters.join('\n')} onChange={(e) => set({ starters: e.target.value.split('\n').slice(0, 4) })} />
            </label>
            <Switch label="Can search the web" checked={form.tools.includes('web_search')} onChange={(on) => tool('web_search', on)} />
            <Switch label="Can create files" checked={form.tools.includes('create_file')} onChange={(on) => tool('create_file', on)} />
            <Switch label="Can create pictures" checked={form.tools.includes('create_image')} onChange={(on) => tool('create_image', on)} />
            <Switch label="Can analyse data" checked={form.tools.includes('analyze_data')} onChange={(on) => tool('analyze_data', on)} />
            <Switch label="Share with everyone at CTL" hint={space.status === 'shared' ? 'After you save a change, others cannot use it until an administrator approves it again.' : 'An administrator approves it first. Its answers can include anything in the files above.'} checked={share} onChange={setShare} />
          </>
        )}
        <div className="row end"><button type="submit" className="btn primary" disabled={Boolean(busy)}>{busy || 'Save'}</button></div>
      </form>
    </Dialog>
  );
}

export default function SpacesDialog({ spaces, onOpen, onChange, onClose, notify }) {
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const remove = () => api(`/spaces/${deleting.id}`, 'DELETE').then(onChange).catch((e) => notify(e.message));
  const section = (kind, title, hint) => (
    <section className="guide">
      <div className="row between"><h3>{title}</h3><button type="button" className="btn" onClick={() => setEditing({ ...NEW, kind })}><Plus size={16} /> New</button></div>
      <p className="note">{hint}</p>
      <ul className="list">
        {spaces.filter((s) => s.kind === kind).map((s) => (
          <li key={s.id}>
            <SpaceIcon space={s} />
            <button type="button" className="link grow" onClick={() => { onOpen(s); onClose(); }}>
              {s.name}<small>{s.description || (kind === 'assistant' && !s.mine ? `By ${s.by}` : '')}</small>
            </button>
            {s.mine && kind === 'assistant' && <small>{STATUS[s.status]}</small>}
            {s.mine && <IconButton label={`Edit ${s.name}`} onClick={() => setEditing(s)}><Pencil size={16} /></IconButton>}
            {s.mine && <IconButton label={`Delete ${s.name}`} onClick={() => setDeleting(s)}><Trash2 size={16} /></IconButton>}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <Dialog title="Projects and assistants" onClose={onClose}>
      {section('project', 'Projects', 'Keep chats, files and instructions for one job together. Only you can see them.')}
      {section('assistant', 'Assistants', 'A ready-made helper with its own instructions and files.')}
      {editing && <Editor space={editing} notify={notify} onClose={() => { setEditing(null); onChange(); }} onSaved={() => { setEditing(null); onChange(); }} />}
      {deleting && <Confirm title={`Delete “${deleting.name}”?`} text="Its instructions and files are permanently deleted. Your chats stay." action="Delete" onConfirm={remove} onClose={() => setDeleting(null)} />}
    </Dialog>
  );
}
