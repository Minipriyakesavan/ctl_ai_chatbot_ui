import React, { useState } from 'react';
import { Archive, Blocks, BookOpen, Bot, CalendarClock, Download, Folder, FolderOpen, Keyboard, MoreHorizontal, PanelLeft, Pencil, Pin, PinOff, Search, Settings, Share2, ShieldCheck, SquarePen, Trash2 } from 'lucide-react';
import { api, exportUrl } from '../services/api';
import { SpaceIcon } from './Spaces';
import { Confirm, IconButton, Menu, MenuItem } from './ui';

const SHOWN_PROJECTS = 8;

const DAY = 24 * 60 * 60 * 1000;

export function groupChats(chats) {
  const today = new Date().setHours(0, 0, 0, 0);
  const groups = [['Pinned', []], ['Today', []], ['Yesterday', []], ['Last 7 days', []], ['Last 30 days', []], ['Older', []]];
  chats.filter((c) => !c.archived).forEach((c) => {
    const at = c.pinned ? 0 : c.timestamp >= today ? 1 : c.timestamp >= today - DAY ? 2
      : c.timestamp >= today - 7 * DAY ? 3 : c.timestamp >= today - 30 * DAY ? 4 : 5;
    groups[at][1].push(c);
  });
  return groups.filter(([, list]) => list.length);
}

function ChatRow({ chat, active, projects, onOpen, onChange, onDelete, onShare, onError }) {
  const [name, setName] = useState(null);
  const update = (body) => api(`/sessions/${chat.sessionId}`, 'PATCH', body).then(onChange).catch((e) => onError(e.message));
  if (name !== null) {
    const save = () => { if (name.trim() && name.trim() !== chat.title) update({ title: name.trim() }); setName(null); };
    return (
      <input
        className="rename"
        aria-label="Chat name"
        autoFocus
        maxLength={120}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setName(null); }}
      />
    );
  }
  return (
    <div className={`chat-row ${active ? 'active' : ''}`}>
      <button type="button" className="chat-link" aria-current={active ? 'page' : undefined} title={chat.title} onClick={() => onOpen(chat.sessionId)}>{chat.title}</button>
      <Menu label={`Options for ${chat.title}`} icon={<MoreHorizontal size={16} />} align="right">
        {(close) => {
          const item = (action) => () => { close(); action(); };
          return (
            <>
              <MenuItem icon={chat.pinned ? <PinOff size={16} /> : <Pin size={16} />} onClick={item(() => update({ pinned: !chat.pinned }))}>{chat.pinned ? 'Unpin' : 'Pin'}</MenuItem>
              <MenuItem icon={<Pencil size={16} />} onClick={item(() => setName(chat.title))}>Rename</MenuItem>
              <MenuItem icon={<Share2 size={16} />} onClick={item(() => onShare(chat))}>Share</MenuItem>
              {projects.filter((p) => p.id !== chat.spaceId).slice(0, 8).map((p) => <MenuItem key={p.id} icon={<Folder size={16} />} onClick={item(() => update({ space_id: p.id }))}>Move to {p.name}</MenuItem>)}
              {projects.some((p) => p.id === chat.spaceId) && <MenuItem icon={<Folder size={16} />} onClick={item(() => update({ space_id: null }))}>Remove from project</MenuItem>}
              <MenuItem icon={<Download size={16} />} onClick={item(() => window.location.assign(exportUrl(chat.sessionId, 'pdf')))}>Download PDF</MenuItem>
              <MenuItem icon={<Download size={16} />} onClick={item(() => window.location.assign(exportUrl(chat.sessionId, 'md')))}>Download Markdown</MenuItem>
              <MenuItem icon={<Archive size={16} />} onClick={item(() => update({ archived: true, pinned: false }))}>Archive</MenuItem>
              <MenuItem icon={<Trash2 size={16} />} onClick={item(() => onDelete(chat))}>Delete</MenuItem>
            </>
          );
        }}
      </Menu>
    </div>
  );
}

export default function Sidebar({ chats, projects, currentId, activeProject, name, onOpen, onProject, onNew, onSearch, onSpaces, onSettings, onPlugins, onTasks, onShare, onAdmin, onShortcuts, onGuide, onHide, onChange, onError }) {
  const [deleting, setDeleting] = useState(null);
  // Chats of a project are listed in the project, as in ChatGPT, and not in the history.
  const inProject = new Set(projects.map((p) => p.id));
  const recent = chats.filter((c) => !inProject.has(c.spaceId));
  const remove = async () => {
    try {
      await api(`/sessions/${deleting.sessionId}`, 'DELETE');
      if (deleting.sessionId === currentId) onNew();
      onChange();
    } catch (e) { onError(e.message); }
  };
  return (
    <aside className="sidebar" aria-label="Chats">
      <div className="sidebar-top">
        <strong className="brand"><span className="logo"><Bot size={22} /></span>CTL AI</strong>
        <IconButton label="Hide sidebar" onClick={onHide}><PanelLeft size={20} /></IconButton>
      </div>
      <button type="button" className="nav-item new" onClick={onNew}><SquarePen size={18} />New chat</button>
      <button type="button" className="nav-item" onClick={onSearch}><Search size={18} />Search chats</button>
      <button type="button" className="nav-item" onClick={onSpaces}><FolderOpen size={18} />Projects and assistants</button>
      <button type="button" className="nav-item" onClick={onPlugins}><Blocks size={18} />Plugins</button>
      <nav className="chat-list">
        {projects.length > 0 && <section aria-label="Projects">
          <h2>Projects</h2>
          {projects.slice(0, SHOWN_PROJECTS).map((p) => (
            <button key={p.id} type="button" className={`chat-row project-link ${p.id === activeProject ? 'active' : ''}`} aria-current={p.id === activeProject ? 'page' : undefined} title={p.name} onClick={() => onProject(p)}>
              <SpaceIcon space={p} /><span className="ellipsis">{p.name}</span>
            </button>
          ))}
          {projects.length > SHOWN_PROJECTS && <button type="button" className="chat-row project-link more-projects" onClick={onSpaces}><span className="ellipsis">See all {projects.length} projects</span></button>}
        </section>}
        {groupChats(recent).map(([label, list]) => (
          <section key={label}>
            <h2>{label}</h2>
            {list.map((c) => (
              <ChatRow key={c.sessionId} chat={c} projects={projects} active={c.sessionId === currentId} onOpen={onOpen} onChange={onChange} onDelete={setDeleting} onShare={onShare} onError={onError} />
            ))}
          </section>
        ))}
        {!recent.length && <p className="note pad">Your chats will appear here.</p>}
      </nav>
      <Menu label="Your account" className="nav-item account" up icon={<><span className="avatar">{(name || '?').slice(0, 2).toUpperCase()}</span><span className="ellipsis">{name}</span></>}>
        {(close) => {
          const item = (action) => () => { close(); action(); };
          return (
            <>
              <MenuItem icon={<Settings size={18} />} onClick={item(onSettings)}>Settings</MenuItem>
              <MenuItem icon={<CalendarClock size={18} />} onClick={item(onTasks)}>Scheduled tasks</MenuItem>
              {onAdmin && <MenuItem icon={<ShieldCheck size={18} />} onClick={item(onAdmin)}>Administration</MenuItem>}
              <MenuItem icon={<Keyboard size={18} />} onClick={item(onShortcuts)}>Keyboard shortcuts</MenuItem>
              <MenuItem icon={<BookOpen size={18} />} onClick={item(onGuide)}>User guide</MenuItem>
            </>
          );
        }}
      </Menu>
      {deleting && <Confirm title="Delete chat?" text={`“${deleting.title}” will be permanently deleted.`} action="Delete" onConfirm={remove} onClose={() => setDeleting(null)} />}
    </aside>
  );
}
