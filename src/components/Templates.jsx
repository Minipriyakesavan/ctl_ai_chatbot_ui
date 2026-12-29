import React, { useState } from 'react';
import { FileText, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { Dialog, Menu, MenuItem } from './ui';

const KEY = 'userTemplates';
const DEFAULTS = [
  { id: 'default-1', title: 'Excel assistant', description: 'Create a project spreadsheet', prompt: 'Create an Excel file for engineering project management with a schedule, resources and a soil analysis sheet. Use realistic sample data.' },
  { id: 'default-2', title: 'PDF writer', description: 'Turn notes into a clean PDF', prompt: 'Create a PDF proposal with a title, short sections and a data table about: ' },
  { id: 'default-3', title: 'Presentation builder', description: 'Slides for a client or review', prompt: 'Create a PowerPoint presentation for CTL Engineering with 10 slides: overview, problem, solution, scope, timeline, team and next steps. The topic is: ' },
  { id: 'default-4', title: 'Proposal writer', description: 'Draft a project proposal', prompt: 'Write a project proposal for CTL Engineering with an executive summary, problem, solution, scope of work, pricing table and why CTL. The client and project are: ' },
];

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) && saved.length ? saved : DEFAULTS;
  } catch { return DEFAULTS; }
}

export default function Templates({ onUse }) {
  const [templates, setTemplates] = useState(load);
  const [editing, setEditing] = useState(null);
  const save = (list) => { localStorage.setItem(KEY, JSON.stringify(list)); setTemplates(list.length ? list : DEFAULTS); };
  const submit = (e) => {
    e.preventDefault();
    const item = { ...editing, id: editing.id || `tpl-${Date.now()}` };
    save(editing.id ? templates.map((t) => (t.id === item.id ? item : t)) : [...templates, item]);
    setEditing(null);
  };
  const field = (name) => ({ value: editing[name] || '', onChange: (e) => setEditing({ ...editing, [name]: e.target.value }) });
  return (
    <div className="templates">
      {templates.map((t) => (
        <div className="template" key={t.id}>
          <button type="button" onClick={() => onUse(t.prompt)}><FileText size={16} /><strong>{t.title}</strong><span>{t.description}</span></button>
          <Menu label={`Options for ${t.title}`} icon={<MoreHorizontal size={16} />} align="right">
            {(close) => (
              <>
                <MenuItem icon={<Pencil size={16} />} onClick={() => { close(); setEditing(t); }}>Edit</MenuItem>
                <MenuItem icon={<Trash2 size={16} />} onClick={() => { close(); save(templates.filter((x) => x.id !== t.id)); }}>Delete</MenuItem>
              </>
            )}
          </Menu>
        </div>
      ))}
      <button type="button" className="template add" onClick={() => setEditing({})}><Plus size={16} />New template</button>
      {editing && (
        <Dialog title={editing.id ? 'Edit template' : 'New template'} onClose={() => setEditing(null)} keepOpen>
          <form onSubmit={submit}>
            <label>Name<input required maxLength={60} {...field('title')} /></label>
            <label>Short description<input maxLength={100} {...field('description')} /></label>
            <label>Prompt<textarea required rows={7} {...field('prompt')} /></label>
            <div className="row end"><button type="submit" className="btn primary">Save</button></div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
